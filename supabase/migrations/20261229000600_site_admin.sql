-- Site admin controls for the roster, schedule, and results.

create function public.admin_upsert_season(p_year integer, p_name text default null) returns public.seasons
language plpgsql security definer set search_path = '' as $$
declare
  v_season public.seasons;
begin
  perform private.require_site_admin();
  insert into public.seasons as s (year, name) values (p_year, coalesce(nullif(btrim(p_name), ''), p_year::text))
  on conflict (year) do update set name = coalesce(nullif(btrim(p_name), ''), s.name)
  returning * into v_season;
  return v_season;
end;
$$;

-- Creates (p_race_id null) or replaces a race. Manual edits lock the schedule against provider sync by default.
create function public.admin_upsert_race(
  p_season_id uuid,
  p_name text,
  p_sequence integer,
  p_race_date date,
  p_race_id uuid default null,
  p_starts_at timestamptz default null,
  p_track text default null,
  p_kind text default 'points',
  p_round_number integer default null,
  p_is_playoff boolean default false,
  p_status text default 'scheduled',
  p_schedule_locked boolean default true
) returns public.races
language plpgsql security definer set search_path = '' as $$
declare
  v_race public.races;
begin
  perform private.require_site_admin();
  if p_race_id is null then
    insert into public.races (season_id, name, sequence, race_date, starts_at, track, kind, round_number, is_playoff, status, schedule_locked)
    values (p_season_id, private.clean_name(p_name, 120), p_sequence, p_race_date, p_starts_at, p_track, p_kind, p_round_number, p_is_playoff, p_status, p_schedule_locked)
    returning * into v_race;
  else
    update public.races r set name = private.clean_name(p_name, 120), sequence = p_sequence, race_date = p_race_date,
      starts_at = p_starts_at, track = p_track, kind = p_kind, round_number = p_round_number, is_playoff = p_is_playoff,
      status = p_status, schedule_locked = p_schedule_locked
    where r.id = p_race_id and r.season_id = p_season_id
    returning * into v_race;
    if not found then
      raise exception 'Race not found' using errcode = 'P0002';
    end if;
  end if;
  perform public.sync_league_races(p_season_id);
  return v_race;
end;
$$;

-- Sets the order of every race in a season.
create function public.admin_reorder_races(p_season_id uuid, p_race_ids uuid[]) returns setof public.races
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_site_admin();
  if p_race_ids is null or (select array_agg(o order by o) from unnest(p_race_ids) o) is distinct from
     (select array_agg(r.id order by r.id) from public.races r where r.season_id = p_season_id) then
    raise exception 'List every race in the season once' using errcode = '22023';
  end if;
  update public.races r set sequence = o.ord, schedule_locked = true
  from unnest(p_race_ids) with ordinality o(id, ord)
  where r.id = o.id and r.sequence <> o.ord;
  perform public.sync_league_races(p_season_id);
  return query select r.* from public.races r where r.season_id = p_season_id order by r.sequence;
end;
$$;

create function public.admin_upsert_driver(
  p_full_name text,
  p_driver_id uuid default null,
  p_short_name text default null,
  p_car_number text default null,
  p_team text default null,
  p_is_active boolean default true
) returns public.drivers
language plpgsql security definer set search_path = '' as $$
declare
  v_driver public.drivers;
begin
  perform private.require_site_admin();
  if p_driver_id is null then
    insert into public.drivers (full_name, short_name, car_number, team, is_active)
    values (private.clean_name(p_full_name, 80), p_short_name, p_car_number, p_team, p_is_active)
    returning * into v_driver;
  else
    update public.drivers d set full_name = private.clean_name(p_full_name, 80), short_name = p_short_name,
      car_number = p_car_number, team = p_team, is_active = p_is_active
    where d.id = p_driver_id returning * into v_driver;
    if not found then
      raise exception 'Driver not found' using errcode = 'P0002';
    end if;
  end if;
  return v_driver;
end;
$$;

-- Adds or removes one driver from a race's roster.
create function public.admin_set_race_entry(p_race_id uuid, p_driver_id uuid, p_is_eligible boolean) returns public.race_entries
language plpgsql security definer set search_path = '' as $$
declare
  v_entry public.race_entries;
begin
  perform private.require_site_admin();
  if not exists (select 1 from public.races r where r.id = p_race_id) then
    raise exception 'Race not found' using errcode = 'P0002';
  end if;
  -- Keep the default roster when this is the race's first entry.
  if not exists (select 1 from public.race_entries e where e.race_id = p_race_id) then
    insert into public.race_entries (race_id, driver_id, car_number)
    select p_race_id, d.id, d.car_number from public.drivers d where d.is_active;
  end if;
  insert into public.race_entries as e (race_id, driver_id, is_eligible, source)
  values (p_race_id, p_driver_id, coalesce(p_is_eligible, false), 'admin')
  on conflict (race_id, driver_id) do update set is_eligible = excluded.is_eligible, source = 'admin'
  returning * into v_entry;
  return v_entry;
end;
$$;

-- Replaces a race's results. p_results is [{"driver_id", "finish_position", "did_race", "status", "car_number"}, ...].
create function private.replace_race_results(p_race_id uuid, p_results jsonb, p_source text) returns public.races
language plpgsql set search_path = '' as $$
declare
  v_race public.races;
begin
  select * into v_race from public.races r where r.id = p_race_id for no key update;
  if not found then
    raise exception 'Race not found' using errcode = 'P0002';
  end if;
  if p_results is null or jsonb_typeof(p_results) <> 'array' or jsonb_array_length(p_results) = 0 then
    raise exception 'Provide at least one result' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_to_recordset(p_results) x(driver_id uuid) where x.driver_id is null)
     or (select count(*) <> count(distinct x.driver_id) from jsonb_to_recordset(p_results) x(driver_id uuid)) then
    raise exception 'Each driver can appear once' using errcode = '22023';
  end if;
  if (select count(x.finish_position) <> count(distinct x.finish_position) from jsonb_to_recordset(p_results) x(finish_position integer)) then
    raise exception 'Each finishing position can appear once' using errcode = '22023';
  end if;
  if not exists (select 1 from jsonb_to_recordset(p_results) x(finish_position integer, did_race boolean)
                 where x.finish_position = 1 and coalesce(x.did_race, true)) then
    raise exception 'Results need a winner' using errcode = '22023';
  end if;

  -- Leave identical results alone so repeated syncs do not create a new version.
  if (
    select count(*) <> jsonb_array_length(p_results) from public.race_results rr where rr.race_id = p_race_id
  ) or exists (
    select x.driver_id, x.finish_position, coalesce(x.did_race, true), x.status, x.car_number, p_source
    from jsonb_to_recordset(p_results) x(driver_id uuid, finish_position integer, did_race boolean, status text, car_number text)
    except
    select rr.driver_id, rr.finish_position, rr.did_race, rr.status, rr.car_number, rr.source
    from public.race_results rr where rr.race_id = p_race_id
  ) then
    delete from public.race_results rr where rr.race_id = p_race_id;
    insert into public.race_results (race_id, driver_id, finish_position, did_race, status, car_number, source)
    select p_race_id, x.driver_id, x.finish_position, coalesce(x.did_race, true), x.status, x.car_number, p_source
    from jsonb_to_recordset(p_results) x(driver_id uuid, finish_position integer, did_race boolean, status text, car_number text);
  end if;

  update public.races r set status = 'completed', results_finalized_at = coalesce(r.results_finalized_at, private.game_now())
  where r.id = p_race_id returning * into v_race;
  return v_race;
end;
$$;

-- Records provider results and scores every league. Does nothing when an admin locked the results.
create function public.record_race_results(p_race_id uuid, p_results jsonb, p_source text default 'provider', p_now timestamptz default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_race public.races;
begin
  perform private.use_clock(p_now);
  select * into v_race from public.races r where r.id = p_race_id for no key update;
  if not found then
    raise exception 'Race not found' using errcode = 'P0002';
  end if;
  if v_race.results_locked and p_source = 'provider' then
    return jsonb_build_object('race_id', p_race_id, 'skipped', true, 'scored', 0, 'errors', '[]'::jsonb);
  end if;
  perform private.replace_race_results(p_race_id, p_results, p_source);
  return public.score_race(p_race_id) || jsonb_build_object('skipped', false);
end;
$$;

-- Enters results by hand for every league and locks them against provider sync.
create function public.admin_set_race_results(p_race_id uuid, p_results jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_site_admin();
  perform private.replace_race_results(p_race_id, p_results, 'manual');
  update public.races r set results_locked = true where r.id = p_race_id;
  return public.score_race(p_race_id);
end;
$$;

create function public.admin_unlock_race_results(p_race_id uuid) returns public.races
language plpgsql security definer set search_path = '' as $$
declare
  v_race public.races;
begin
  perform private.require_site_admin();
  update public.races r set results_locked = false where r.id = p_race_id returning * into v_race;
  if not found then
    raise exception 'Race not found' using errcode = 'P0002';
  end if;
  return v_race;
end;
$$;

-- Lists league seasons so the site admin can change their status.
create function public.admin_list_league_seasons()
returns table (league_season_id uuid, league_id uuid, league_name text, season_id uuid, year integer, status text)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_site_admin();
  return query
    select ls.id, l.id, l.name, s.id, s.year, ls.status
    from public.league_seasons ls
    join public.leagues l on l.id = ls.league_id
    join public.seasons s on s.id = ls.season_id
    order by s.year desc, l.name;
end;
$$;

create function public.admin_set_league_season_status(p_league_season_id uuid, p_status text) returns public.league_seasons
language plpgsql security definer set search_path = '' as $$
declare
  v_ls public.league_seasons;
begin
  perform private.require_site_admin();
  v_ls := private.lock_league_season(p_league_season_id);
  perform private.log_action(v_ls.league_id, 'league_season.status_changed', 'league_season', v_ls.id,
    jsonb_build_object('from', v_ls.status, 'to', p_status));
  update public.league_seasons ls set status = p_status where ls.id = p_league_season_id returning * into v_ls;
  return v_ls;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

do $$
declare
  f regprocedure;
begin
  for f in
    select p.oid::regprocedure from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname in (
      'get_game_time', 'submit_pick', 'get_available_drivers', 'get_pick_order',
      'update_league_rules', 'set_league_race_enabled', 'set_segments', 'set_initial_pick_order',
      'randomize_initial_pick_order', 'set_pick_order', 'open_draft', 'set_draft_timing',
      'commissioner_set_pick', 'set_driver_returned', 'add_point_adjustment', 'remove_point_adjustment',
      'set_season_member', 'reset_league_race', 'rescore_league_race',
      'admin_upsert_season', 'admin_upsert_race', 'admin_reorder_races', 'admin_list_league_seasons', 'admin_upsert_driver', 'admin_set_race_entry',
      'admin_set_race_results', 'admin_unlock_race_results', 'admin_set_league_season_status'
    )
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;

  for f in
    select p.oid::regprocedure from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname in (
      'engine_tick', 'score_race', 'score_league_race', 'sync_league_races', 'engine_set_clock', 'record_race_results'
    )
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;
