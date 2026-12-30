-- Imports a rebuilt season into one league. Created as a temporary function by import_history.py.
create or replace function pg_temp.import_history(p_league_id uuid, p_data jsonb, p_options jsonb)
returns jsonb
language plpgsql as $$
declare
  v_provider constant text := 'legacy-dbc-picks';
  v_year integer := (p_data ->> 'year')::integer;
  v_season_id uuid;
  v_ls public.league_seasons;
  v_prev jsonb;
  v_item jsonb;
  v_race jsonb;
  v_pick jsonb;
  v_id uuid;
  v_count integer;
  v_race_id uuid;
  v_lr public.league_races;
  v_member uuid;
  v_driver uuid;
  v_regular uuid;
  v_playoffs uuid;
  v_playoff_start uuid;
  v_results jsonb;
  v_owned boolean;
  v_created_races integer := 0;
  v_kept_results jsonb := '[]'::jsonb;
  v_created_members jsonb := '[]'::jsonb;
  v_discrepancies jsonb := '[]'::jsonb;
  v_score public.scores;
  v_reason text;
  v_diff integer;
  v_first_week integer := (p_data ->> 'first_week')::integer;
  v_reconcile boolean := coalesce((p_options ->> 'reconcile')::boolean, true);
begin
  perform 1 from public.leagues l where l.id = p_league_id for no key update;
  if not found then
    raise exception 'League % not found', p_league_id;
  end if;
  -- One import at a time, since imports share the season's race data.
  perform pg_advisory_xact_lock(hashtext('dbc-history-import'));

  drop table if exists pg_temp.history_drivers, pg_temp.history_races, pg_temp.history_members;
  create temp table history_drivers (key text primary key, id uuid not null unique) on commit drop;
  create temp table history_races (key text primary key, id uuid not null unique) on commit drop;
  create temp table history_members (name text primary key, id uuid not null unique) on commit drop;

  -- Season ---------------------------------------------------------------
  insert into public.seasons (year, name) values (v_year, v_year::text) on conflict (year) do nothing;
  select s.id into v_season_id from public.seasons s where s.year = v_year;

  -- Drivers --------------------------------------------------------------
  for v_item in select * from jsonb_array_elements(p_data -> 'drivers') loop
    select d.driver_id into v_id from public.driver_provider_ids d
    where d.provider = v_provider and d.external_id = v_item ->> 'key';
    if v_id is null then
      select d.id into v_id from public.drivers d
      where regexp_replace(lower(d.full_name), '[^a-z0-9]', '', 'g')
            = regexp_replace(lower(v_item ->> 'full_name'), '[^a-z0-9]', '', 'g')
        and not exists (select 1 from pg_temp.history_drivers h where h.id = d.id)
        and not exists (select 1 from public.driver_provider_ids x where x.provider = v_provider and x.driver_id = d.id)
      order by d.is_active desc, d.created_at, d.id limit 1;
      if v_id is null then
        -- Historical drivers stay off the default roster for upcoming races.
        insert into public.drivers (full_name, short_name, is_active)
        values (v_item ->> 'full_name', v_item ->> 'short_name', false)
        returning id into v_id;
      else
        update public.drivers d set short_name = v_item ->> 'short_name'
        where d.id = v_id and d.short_name is null;
      end if;
      insert into public.driver_provider_ids (provider, external_id, driver_id)
      values (v_provider, v_item ->> 'key', v_id);
    end if;
    insert into pg_temp.history_drivers values (v_item ->> 'key', v_id);
  end loop;

  -- Races and results ----------------------------------------------------
  for v_race in select * from jsonb_array_elements(p_data -> 'races') loop
    select x.race_id, coalesce((x.metadata ->> 'created')::boolean, false) into v_race_id, v_owned
    from public.race_provider_ids x
    join public.races r on r.id = x.race_id
    where x.provider = v_provider and x.external_id = v_race ->> 'key' and r.season_id = v_season_id;
    if v_race_id is null then
      v_owned := false;
      select r.id into v_race_id from public.races r
      where r.season_id = v_season_id and r.race_date = (v_race ->> 'race_date')::date
        and r.kind = v_race ->> 'kind'
        and not exists (select 1 from pg_temp.history_races h where h.id = r.id)
        and not exists (select 1 from public.race_provider_ids x where x.provider = v_provider and x.race_id = r.id)
      order by r.sequence limit 1;
      if v_race_id is null then
        insert into public.races (season_id, name, track, sequence, round_number, kind, is_playoff, race_date,
                                  starts_at, status, schedule_locked, results_locked)
        values (v_season_id, v_race ->> 'name', v_race ->> 'track',
                coalesce((select max(r.sequence) from public.races r where r.season_id = v_season_id), 0) + 1,
                (v_race ->> 'round_number')::integer, v_race ->> 'kind', (v_race ->> 'is_playoff')::boolean,
                (v_race ->> 'race_date')::date, (v_race ->> 'starts_at')::timestamptz, 'completed', true, true)
        returning id into v_race_id;
        v_created_races := v_created_races + 1;
        v_owned := true;
      end if;
      insert into public.race_provider_ids (provider, external_id, race_id, metadata)
      values (v_provider, v_race ->> 'key', v_race_id,
              jsonb_build_object('legacy_week', (v_race ->> 'week')::integer, 'created', v_owned));
    end if;
    insert into pg_temp.history_races values (v_race ->> 'key', v_race_id);

    if v_owned and not exists (
      select 1 from public.race_provider_ids x where x.race_id = v_race_id and x.provider <> v_provider
    ) then
      update public.races r set name = v_race ->> 'name', track = v_race ->> 'track',
        round_number = (v_race ->> 'round_number')::integer, kind = v_race ->> 'kind',
        is_playoff = (v_race ->> 'is_playoff')::boolean, race_date = (v_race ->> 'race_date')::date,
        starts_at = (v_race ->> 'starts_at')::timestamptz, schedule_locked = true, results_locked = true
      where r.id = v_race_id;
    end if;

    if exists (select 1 from public.race_results rr where rr.race_id = v_race_id and rr.source <> 'import') then
      v_kept_results := v_kept_results || to_jsonb(v_race ->> 'name');
      update public.races r set status = 'completed',
        results_finalized_at = coalesce(r.results_finalized_at, (v_race ->> 'scored_at')::timestamptz)
      where r.id = v_race_id;
    else
      select jsonb_agg(jsonb_build_object('driver_id', h.id, 'finish_position', (e ->> 'position')::integer, 'did_race', true))
      into v_results
      from jsonb_array_elements(v_race -> 'results') e
      join pg_temp.history_drivers h on h.key = e ->> 'driver';
      perform private.use_clock((v_race ->> 'scored_at')::timestamptz);
      perform private.replace_race_results(v_race_id, v_results, 'import');
      update public.races r set results_locked = true where r.id = v_race_id and not r.results_locked;
    end if;

    insert into public.race_entries (race_id, driver_id, is_eligible, source)
    select v_race_id, h.id, true, 'import'
    from pg_temp.history_drivers h
    where h.key in (
      select e ->> 'driver' from jsonb_array_elements(v_race -> 'results') e
      union
      select e ->> 'driver' from jsonb_array_elements(v_race -> 'picks') e
    )
    on conflict (race_id, driver_id) do nothing;
  end loop;

  if v_created_races > 0 then
    update public.races r set sequence = o.seq
    from (
      select r2.id, row_number() over (order by r2.race_date, r2.starts_at nulls last, r2.sequence) as seq
      from public.races r2 where r2.season_id = v_season_id
    ) o
    where r.id = o.id and r.sequence <> o.seq;
    perform public.sync_league_races(v_season_id);
  end if;

  -- Members --------------------------------------------------------------
  select a.details into v_prev from public.audit_log a
  where a.league_id = p_league_id and a.action = 'history.imported' and (a.details ->> 'year')::integer = v_year
  order by a.id desc limit 1;

  for v_item in select * from jsonb_array_elements(p_data -> 'players') loop
    v_member := null;
    if p_options -> 'members' ? (v_item ->> 'name') then
      select m.id into v_member from public.members m
      where m.league_id = p_league_id and m.id = (p_options -> 'members' ->> (v_item ->> 'name'))::uuid;
      if v_member is null then
        raise exception 'Member given for % is not in this league', v_item ->> 'name';
      end if;
    else
      select m.id into v_member from public.members m
      where m.league_id = p_league_id and m.id = (v_prev -> 'members' ->> (v_item ->> 'name'))::uuid;
      if v_member is null then
        select count(*), min(m.id::text)::uuid into v_count, v_member from public.members m
        where m.league_id = p_league_id and m.status = 'active'
          and lower(btrim(m.display_name)) = lower(v_item ->> 'name')
          and not exists (select 1 from pg_temp.history_members h where h.id = m.id);
        if v_count > 1 then
          raise exception 'Several members are named %; choose one with --member', v_item ->> 'name';
        end if;
      end if;
      if v_member is null then
        -- Not enrolled in other seasons; the commissioner can add them there.
        insert into public.members (league_id, display_name) values (p_league_id, v_item ->> 'name')
        returning id into v_member;
        v_created_members := v_created_members || to_jsonb(v_item ->> 'name');
      end if;
    end if;
    if exists (select 1 from public.members m where m.id = v_member and m.status <> 'active') then
      raise exception 'The member for % has been removed from this league', v_item ->> 'name';
    end if;
    insert into pg_temp.history_members values (v_item ->> 'name', v_member);
  end loop;

  -- League season --------------------------------------------------------
  select * into v_ls from public.league_seasons ls
  where ls.league_id = p_league_id and ls.season_id = v_season_id for no key update;
  if found then
    if (v_prev is null or v_prev ->> 'league_season_id' is distinct from v_ls.id::text)
       and not coalesce((p_options ->> 'replace')::boolean, false)
       and (exists (select 1 from public.picks p where p.league_season_id = v_ls.id)
            or exists (select 1 from public.scores s where s.league_season_id = v_ls.id)
            or exists (select 1 from public.point_adjustments a where a.league_season_id = v_ls.id)) then
      raise exception 'This league already has % data that was not imported; pass --replace to overwrite it', v_year;
    end if;
    delete from public.point_adjustments a where a.league_season_id = v_ls.id;
    delete from public.league_races lr where lr.league_season_id = v_ls.id;
    delete from public.segments s where s.league_season_id = v_ls.id;
    delete from public.league_season_members lsm where lsm.league_season_id = v_ls.id;
  else
    v_ls := private.create_league_season(p_league_id, v_season_id);
    delete from public.league_races lr where lr.league_season_id = v_ls.id;
    delete from public.segments s where s.league_season_id = v_ls.id;
    delete from public.league_season_members lsm where lsm.league_season_id = v_ls.id;
  end if;

  update public.league_seasons ls set status = 'completed', winner_bonus = 1, return_driver_if_not_raced = true
  where ls.id = v_ls.id returning * into v_ls;

  insert into public.league_season_members (league_season_id, league_id, member_id)
  select v_ls.id, p_league_id, h.id from pg_temp.history_members h;

  insert into public.segments (league_id, league_season_id, name, position)
  values (p_league_id, v_ls.id, 'Regular season', 1) returning id into v_regular;
  select h.id into v_playoff_start
  from jsonb_array_elements(p_data -> 'races') e
  join pg_temp.history_races h on h.key = e ->> 'key'
  where (e ->> 'is_playoff')::boolean
  order by (e ->> 'sequence')::integer limit 1;
  if v_playoff_start is not null then
    insert into public.segments (league_id, league_season_id, name, position, start_race_id)
    values (p_league_id, v_ls.id, 'Playoffs', 2, v_playoff_start) returning id into v_playoffs;
  end if;

  insert into public.league_races (league_id, league_season_id, season_id, race_id, segment_id, is_enabled)
  select p_league_id, v_ls.id, v_season_id, r.id, private.segment_for_race(v_ls.id, r.id),
    exists (select 1 from pg_temp.history_races h where h.id = r.id)
  from public.races r where r.season_id = v_season_id;

  -- League races ---------------------------------------------------------
  for v_race in select e from jsonb_array_elements(p_data -> 'races') e order by (e ->> 'sequence')::integer loop
    select lr.* into v_lr from public.league_races lr
    join pg_temp.history_races h on h.id = lr.race_id
    where lr.league_season_id = v_ls.id and h.key = v_race ->> 'key';

    insert into public.draft_turns (league_id, league_race_id, member_id, turn_order, status, completed_at)
    select p_league_id, v_lr.id, h.id, o.ord,
      case when p.value is null then 'missed' else 'picked' end,
      coalesce((p.value ->> 'picked_at')::timestamptz, (v_race ->> 'starts_at')::timestamptz)
    from jsonb_array_elements_text(v_race -> 'order') with ordinality o(name, ord)
    join pg_temp.history_members h on h.name = o.name
    left join lateral (
      select e as value from jsonb_array_elements(v_race -> 'picks') e where e ->> 'player' = o.name
    ) p on true;

    for v_pick in select * from jsonb_array_elements(v_race -> 'picks') loop
      select h.id into v_member from pg_temp.history_members h where h.name = v_pick ->> 'player';
      select h.id into v_driver from pg_temp.history_drivers h where h.key = v_pick ->> 'driver';
      -- A repeated driver in one segment can only be stored if the earlier use was given back.
      update public.picks p set driver_returned = true, driver_returned_reason = 'commissioner: reused in ' || v_year
      where p.segment_id = v_lr.segment_id and p.member_id = v_member and p.driver_id = v_driver and not p.driver_returned;

      insert into public.picks (league_id, league_season_id, league_race_id, segment_id, member_id, driver_id,
                                driver_returned, driver_returned_reason, picked_at)
      values (p_league_id, v_ls.id, v_lr.id, v_lr.segment_id, v_member, v_driver,
        coalesce(v_pick ->> 'returned' = 'returned' and (v_pick ->> 'legacy_position')::integer <> 999, false),
        case
          when v_pick ->> 'returned' = 'kept' then 'commissioner_kept'
          when v_pick ->> 'returned' = 'returned' and (v_pick ->> 'legacy_position')::integer <> 999
            then 'commissioner: given back in ' || v_year
        end,
        (v_pick ->> 'picked_at')::timestamptz);
    end loop;

    update public.league_races lr set status = 'locked',
      locked_at = coalesce((v_race ->> 'starts_at')::timestamptz, (v_race ->> 'scored_at')::timestamptz),
      order_is_manual = not (v_race ->> 'order_known')::boolean
        or private.derive_pick_order(lr.id) is distinct from (
          select array_agg(t.member_id order by t.turn_order) from public.draft_turns t where t.league_race_id = lr.id)
    where lr.id = v_lr.id;

    perform public.score_league_race(v_lr.id, false, (v_race ->> 'scored_at')::timestamptz);

    select string_agg(n ->> 'message', ' ') into v_reason
    from jsonb_array_elements(p_data -> 'notes') n where n ->> 'week' = v_race ->> 'week';

    for v_pick in select * from jsonb_array_elements(v_race -> 'picks') loop
      select s.* into v_score from public.scores s
      join pg_temp.history_members h on h.id = s.member_id
      where s.league_race_id = v_lr.id and h.name = v_pick ->> 'player';
      v_diff := (v_pick ->> 'legacy_points')::integer - v_score.points;
      if v_diff <> 0 then
        v_discrepancies := v_discrepancies || jsonb_build_object(
          'week', (v_race ->> 'week')::integer, 'race', v_race ->> 'name', 'player', v_pick ->> 'player',
          'legacy_points', (v_pick ->> 'legacy_points')::integer, 'engine_points', v_score.points,
          'legacy_position', (v_pick ->> 'legacy_position')::integer, 'finish_position', v_score.finish_position);
        if v_reconcile then
          insert into public.point_adjustments (league_id, league_season_id, member_id, league_race_id, points, reason)
          values (p_league_id, v_ls.id, v_score.member_id, v_lr.id, v_diff,
            'Matches the ' || v_year || ' score. ' || coalesce(v_reason, 'The ' || v_year || ' results differ from the new scoring.'));
        end if;
      end if;
    end loop;
  end loop;

  insert into public.point_adjustments (league_id, league_season_id, member_id, points, reason)
  select p_league_id, v_ls.id, h.id, (e ->> 'carry_in')::integer,
    case when v_first_week > 1
      then 'Points from ' || v_year || ' weeks 1-' || (v_first_week - 1) || ', which have no race-by-race record'
      else 'Difference from the final ' || v_year || ' standings' end
  from jsonb_array_elements(p_data -> 'players') e
  join pg_temp.history_members h on h.name = e ->> 'name'
  where (e ->> 'carry_in')::integer <> 0;

  perform set_config('dbc.now', '', true);

  perform private.log_action(p_league_id, 'history.imported', 'league_season', v_ls.id, jsonb_build_object(
    'year', v_year,
    'league_season_id', v_ls.id,
    'races', jsonb_array_length(p_data -> 'races'),
    'first_recorded_week', v_first_week,
    'members', (select jsonb_object_agg(h.name, h.id) from pg_temp.history_members h),
    'unassigned_picks', p_data -> 'unassigned_picks',
    'discrepancies', v_discrepancies
  ));

  return jsonb_build_object(
    'league_season_id', v_ls.id,
    'season_id', v_season_id,
    'created_members', v_created_members,
    'kept_results', v_kept_results,
    'discrepancies', v_discrepancies,
    'standings', (
      select jsonb_agg(jsonb_build_object('player', h.name, 'total', s.total_points,
        'score_points', s.score_points, 'adjustment_points', s.adjustment_points) order by s.rank, h.name)
      from public.standings s join pg_temp.history_members h on h.id = s.member_id
      where s.league_season_id = v_ls.id)
  );
end;
$$;
