-- Game engine: clock, drafting, turns, locking, scoring, and rescoring.

-- ---------------------------------------------------------------------------
-- Clock
-- ---------------------------------------------------------------------------

create table private.engine_clock (
  id boolean primary key default true check (id),
  simulated_now timestamptz
);
insert into private.engine_clock default values;

-- Order of precedence: a per-transaction override, the stored simulated clock, the real clock.
create function private.game_now() returns timestamptz
language sql volatile set search_path = '' as $$
  select coalesce(
    nullif(current_setting('dbc.now', true), '')::timestamptz,
    (select c.simulated_now from private.engine_clock c where c.id),
    clock_timestamp()
  );
$$;

create function private.use_clock(p_now timestamptz) returns void
language plpgsql set search_path = '' as $$
begin
  if p_now is not null then
    perform set_config('dbc.now', p_now::text, true);
  end if;
end;
$$;

create function public.get_game_time() returns timestamptz
language sql volatile security definer set search_path = '' as $$
  select private.game_now();
$$;

-- ---------------------------------------------------------------------------
-- Schema additions
-- ---------------------------------------------------------------------------

alter table public.league_races
  -- True when a commissioner set this race's order by hand.
  add column order_is_manual boolean not null default false;

-- Any change to a race's results marks them as a new version.
create function private.bump_results_version() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.races r set results_version = r.results_version + 1
  where r.id in (select distinct c.race_id from changed c);
  return null;
end;
$$;

create trigger race_results_insert_version after insert on public.race_results
  referencing new table as changed for each statement execute function private.bump_results_version();
create trigger race_results_update_version after update on public.race_results
  referencing new table as changed for each statement execute function private.bump_results_version();
create trigger race_results_delete_version after delete on public.race_results
  referencing old table as changed for each statement execute function private.bump_results_version();

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

-- Lock the league without blocking foreign key checks from the engine, which locks the league season first.
create or replace function private.require_commissioner(p_league_id uuid) returns public.members
language plpgsql set search_path = '' as $$
declare
  v_member public.members := private.require_member(p_league_id);
begin
  if v_member.role <> 'commissioner' then
    raise exception 'Commissioner access required' using errcode = '42501';
  end if;
  perform 1 from public.leagues l where l.id = p_league_id for no key update;
  v_member := private.require_member(p_league_id);
  if v_member.role <> 'commissioner' then
    raise exception 'Commissioner access required' using errcode = '42501';
  end if;
  return v_member;
end;
$$;

create function private.lock_league_season(p_league_season_id uuid) returns public.league_seasons
language plpgsql set search_path = '' as $$
declare
  v_ls public.league_seasons;
begin
  select * into v_ls from public.league_seasons ls where ls.id = p_league_season_id for no key update;
  if not found then
    raise exception 'League season not found' using errcode = 'P0002';
  end if;
  return v_ls;
end;
$$;

create function private.lock_time(p_lr public.league_races) returns timestamptz
language sql stable set search_path = '' as $$
  select coalesce(p_lr.locks_at_override, (select r.starts_at from public.races r where r.id = p_lr.race_id));
$$;

create function private.season_players(p_league_season_id uuid) returns setof uuid
language sql stable set search_path = '' as $$
  select lsm.member_id
  from public.league_season_members lsm
  join public.members m on m.id = lsm.member_id
  where lsm.league_season_id = p_league_season_id and m.status = 'active';
$$;

-- Drivers a league race may pick from. A race without entries uses every active driver.
create function private.eligible_drivers(p_race_id uuid) returns setof uuid
language sql stable set search_path = '' as $$
  select e.driver_id from public.race_entries e where e.race_id = p_race_id and e.is_eligible
  union all
  select d.id from public.drivers d
  where d.is_active and not exists (select 1 from public.race_entries e where e.race_id = p_race_id);
$$;

create function private.segment_for_race(p_league_season_id uuid, p_race_id uuid) returns uuid
language sql stable set search_path = '' as $$
  select s.id
  from public.segments s
  join public.races target on target.id = p_race_id
  left join public.races start on start.id = s.start_race_id
  where s.league_season_id = p_league_season_id
    and (s.position = 1 or start.sequence <= target.sequence)
  order by s.position desc
  limit 1;
$$;

-- Adds league races for races that appeared after the league season was created.
create function private.sync_league_races(p_league_season_id uuid) returns integer
language plpgsql set search_path = '' as $$
declare
  v_ls public.league_seasons;
  v_count integer;
begin
  select * into v_ls from public.league_seasons ls where ls.id = p_league_season_id;

  -- Add the default playoff segment when playoff races appear after the league season was created.
  if (select count(*) from public.segments s where s.league_season_id = v_ls.id) = 1
     and exists (select 1 from public.races r where r.season_id = v_ls.season_id and r.is_playoff)
     and not exists (
       select 1 from public.audit_log a
       where a.league_id = v_ls.league_id and a.action = 'segments.updated' and a.target_id = v_ls.id
     ) then
    insert into public.segments (league_id, league_season_id, name, position, start_race_id)
    select v_ls.league_id, v_ls.id, 'Playoffs', 2, r.id
    from public.races r
    where r.season_id = v_ls.season_id and r.is_playoff
    order by r.sequence limit 1;
  end if;

  insert into public.league_races (league_id, league_season_id, season_id, race_id, segment_id, is_enabled)
  select v_ls.league_id, v_ls.id, v_ls.season_id, r.id, private.segment_for_race(v_ls.id, r.id), r.kind = 'points'
  from public.races r
  where r.season_id = v_ls.season_id
    and not exists (select 1 from public.league_races lr where lr.league_season_id = v_ls.id and lr.race_id = r.id)
  on conflict (league_season_id, race_id) do nothing;
  get diagnostics v_count = row_count;

  -- Keep races without picks in the segment their schedule position belongs to.
  update public.league_races lr set segment_id = private.segment_for_race(v_ls.id, lr.race_id)
  where lr.league_season_id = v_ls.id
    and lr.segment_id is distinct from private.segment_for_race(v_ls.id, lr.race_id)
    and not exists (select 1 from public.picks p where p.league_race_id = lr.id);
  return v_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- Pick order
-- ---------------------------------------------------------------------------

-- The order a league race should use, derived from the previous scored race or the initial order.
create function private.derive_pick_order(p_league_race_id uuid) returns uuid[]
language plpgsql stable set search_path = '' as $$
declare
  v_lr public.league_races;
  v_seq integer;
  v_prev uuid;
  v_order uuid[];
begin
  select * into v_lr from public.league_races lr where lr.id = p_league_race_id;
  select r.sequence into v_seq from public.races r where r.id = v_lr.race_id;

  select lr.id into v_prev
  from public.league_races lr join public.races r on r.id = lr.race_id
  where lr.league_season_id = v_lr.league_season_id and lr.is_enabled and lr.status = 'scored' and r.sequence < v_seq
  order by r.sequence desc limit 1;

  if v_prev is null then
    select array_agg(lsm.member_id order by lsm.initial_pick_order nulls last, lsm.joined_at, m.display_name, lsm.member_id)
    into v_order
    from public.league_season_members lsm join public.members m on m.id = lsm.member_id
    where lsm.league_season_id = v_lr.league_season_id and m.status = 'active';
    return coalesce(v_order, '{}');
  end if;

  select array_agg(x.member_id order by x.grp, x.k1 desc, x.k2 desc, x.joined_at, x.member_id)
  into v_order
  from (
    select lsm.member_id, lsm.joined_at,
      case when s.member_id is null then 2 when s.outcome = 'finished' then 1 else 0 end as grp,
      case when s.outcome = 'finished' then s.finish_position else 0 end as k1,
      coalesce(t.turn_order, 0) as k2
    from public.league_season_members lsm
    join public.members m on m.id = lsm.member_id and m.status = 'active'
    left join public.scores s on s.league_race_id = v_prev and s.member_id = lsm.member_id
    left join public.draft_turns t on t.league_race_id = v_prev and t.member_id = lsm.member_id
    where lsm.league_season_id = v_lr.league_season_id
  ) x;
  return coalesce(v_order, '{}');
end;
$$;

create function private.write_pick_order(p_lr public.league_races, p_order uuid[]) returns void
language plpgsql set search_path = '' as $$
begin
  delete from public.draft_turns t where t.league_race_id = p_lr.id;
  insert into public.draft_turns (league_id, league_race_id, member_id, turn_order)
  select p_lr.league_id, p_lr.id, o.member_id, o.ord
  from unnest(p_order) with ordinality as o(member_id, ord);
end;
$$;

-- ---------------------------------------------------------------------------
-- Turns
-- ---------------------------------------------------------------------------

create function private.turn_expiry(p_lr public.league_races, p_start timestamptz) returns timestamptz
language plpgsql stable set search_path = '' as $$
declare
  v_lock timestamptz := private.lock_time(p_lr);
  v_limit interval;
  v_left integer;
begin
  select make_interval(mins => ls.turn_limit_minutes) into v_limit
  from public.league_seasons ls where ls.id = p_lr.league_season_id;
  select count(*) into v_left from public.draft_turns t
  where t.league_race_id = p_lr.id and t.status in ('active', 'waiting');
  if v_lock is null then
    return p_start + v_limit;
  end if;
  return p_start + least(v_limit, greatest(v_lock - p_start, interval '0') / greatest(v_left, 1));
end;
$$;

create function private.start_next_turn(p_lr public.league_races, p_start timestamptz) returns void
language plpgsql set search_path = '' as $$
declare
  v_turn uuid;
begin
  if exists (select 1 from public.draft_turns t where t.league_race_id = p_lr.id and t.status = 'active') then
    return;
  end if;
  select t.id into v_turn from public.draft_turns t
  where t.league_race_id = p_lr.id and t.status = 'waiting'
  order by t.turn_order limit 1;
  if v_turn is null then
    return;
  end if;
  update public.draft_turns t
  set status = 'active', started_at = p_start, expires_at = private.turn_expiry(p_lr, p_start)
  where t.id = v_turn;
end;
$$;

create function private.lock_league_race(p_lr public.league_races, p_at timestamptz) returns void
language plpgsql set search_path = '' as $$
begin
  update public.draft_turns t set
    status = case when exists (select 1 from public.picks p where p.league_race_id = t.league_race_id and p.member_id = t.member_id)
      then 'picked' else 'missed' end,
    completed_at = coalesce(t.completed_at, p_at)
  where t.league_race_id = p_lr.id and t.status <> 'picked';
  update public.league_races lr set status = 'locked', locked_at = p_at where lr.id = p_lr.id;
end;
$$;

-- Brings one open draft up to date with the clock. Caller holds the league season lock.
create function private.advance_draft(p_league_race_id uuid) returns public.league_races
language plpgsql set search_path = '' as $$
declare
  v_lr public.league_races;
  v_now timestamptz := private.game_now();
  v_lock timestamptz;
  v_turn public.draft_turns;
  v_expiry timestamptz;
begin
  select * into v_lr from public.league_races lr where lr.id = p_league_race_id;
  if v_lr.status <> 'drafting' then
    return v_lr;
  end if;

  if exists (select 1 from public.races r where r.id = v_lr.race_id and r.status = 'cancelled') then
    update public.picks p set driver_returned = true, driver_returned_reason = 'race_cancelled'
    where p.league_race_id = v_lr.id and not p.driver_returned;
    update public.league_races lr set status = 'cancelled' where lr.id = v_lr.id returning * into v_lr;
    return v_lr;
  end if;

  -- Drop players who left without picking and add players who joined.
  delete from public.draft_turns t
  where t.league_race_id = v_lr.id
    and t.member_id not in (select private.season_players(v_lr.league_season_id))
    and not exists (select 1 from public.picks p where p.league_race_id = v_lr.id and p.member_id = t.member_id);

  insert into public.draft_turns (league_id, league_race_id, member_id, turn_order)
  select v_lr.league_id, v_lr.id, lsm.member_id,
    coalesce((select max(t.turn_order) from public.draft_turns t where t.league_race_id = v_lr.id), 0)
      + row_number() over (order by lsm.joined_at, lsm.member_id)
  from public.league_season_members lsm
  join public.members m on m.id = lsm.member_id and m.status = 'active'
  where lsm.league_season_id = v_lr.league_season_id
    and not exists (select 1 from public.draft_turns t where t.league_race_id = v_lr.id and t.member_id = lsm.member_id);

  v_lock := private.lock_time(v_lr);
  if (v_lock is not null and v_now >= v_lock)
     or exists (select 1 from public.races r where r.id = v_lr.race_id and r.results_finalized_at is not null) then
    perform private.lock_league_race(v_lr, least(coalesce(v_lock, v_now), v_now));
    select * into v_lr from public.league_races lr where lr.id = p_league_race_id;
    return v_lr;
  end if;

  perform private.start_next_turn(v_lr, v_now);

  loop
    select * into v_turn from public.draft_turns t where t.league_race_id = v_lr.id and t.status = 'active';
    exit when not found;

    -- Follow changes to the lock time or turn limit.
    v_expiry := private.turn_expiry(v_lr, v_turn.started_at);
    if v_expiry is distinct from v_turn.expires_at then
      update public.draft_turns t set expires_at = v_expiry where t.id = v_turn.id;
      v_turn.expires_at := v_expiry;
    end if;

    exit when v_now < v_turn.expires_at;

    update public.draft_turns t set status = 'skipped', skipped_at = v_turn.expires_at where t.id = v_turn.id;
    perform private.start_next_turn(v_lr, v_turn.expires_at);
  end loop;

  return v_lr;
end;
$$;

create function private.open_draft(p_league_race_id uuid) returns public.league_races
language plpgsql set search_path = '' as $$
declare
  v_lr public.league_races;
  v_now timestamptz := private.game_now();
  v_order uuid[];
begin
  select * into v_lr from public.league_races lr where lr.id = p_league_race_id;

  if v_lr.order_is_manual and exists (select 1 from public.draft_turns t where t.league_race_id = v_lr.id) then
    select array_agg(x.member_id order by x.ord) into v_order from (
      select t.member_id, t.turn_order as ord from public.draft_turns t
      where t.league_race_id = v_lr.id and t.member_id in (select private.season_players(v_lr.league_season_id))
      union all
      select o.member_id, 100000 + o.ord
      from unnest(private.derive_pick_order(v_lr.id)) with ordinality o(member_id, ord)
      where not exists (select 1 from public.draft_turns t where t.league_race_id = v_lr.id and t.member_id = o.member_id)
    ) x;
  else
    v_order := private.derive_pick_order(v_lr.id);
  end if;

  if coalesce(array_length(v_order, 1), 0) = 0 then
    raise exception 'This league season has no players' using errcode = '22023';
  end if;

  perform private.write_pick_order(v_lr, v_order);
  update public.league_races lr set status = 'drafting', opened_at = v_now where lr.id = v_lr.id
  returning * into v_lr;
  perform private.start_next_turn(v_lr, v_now);
  return v_lr;
end;
$$;

-- The next league race that should be drafted, if the season is ready for it.
create function private.next_draftable_race(p_league_season_id uuid) returns uuid
language plpgsql stable set search_path = '' as $$
declare
  v_lr public.league_races;
begin
  select lr.* into v_lr
  from public.league_races lr join public.races r on r.id = lr.race_id
  where lr.league_season_id = p_league_season_id and lr.is_enabled and lr.status in ('scheduled', 'drafting', 'locked')
  order by r.sequence limit 1;
  if not found or v_lr.status <> 'scheduled' then
    return null;
  end if;
  return v_lr.id;
end;
$$;

create function private.try_open_next(p_league_season_id uuid) returns uuid
language plpgsql set search_path = '' as $$
declare
  v_now timestamptz := private.game_now();
  v_id uuid;
  v_lr public.league_races;
  v_lock timestamptz;
begin
  if not exists (select 1 from public.league_seasons ls where ls.id = p_league_season_id and ls.status = 'active') then
    return null;
  end if;

  -- Cancel races that were called off or passed before a draft opened.
  update public.picks p set driver_returned = true, driver_returned_reason = 'race_cancelled'
  from public.league_races lr join public.races r on r.id = lr.race_id
  where p.league_race_id = lr.id and lr.league_season_id = p_league_season_id
    and lr.status in ('scheduled', 'drafting', 'locked') and r.status = 'cancelled' and not p.driver_returned;

  update public.league_races lr set status = 'cancelled'
  from public.races r
  where lr.league_season_id = p_league_season_id and r.id = lr.race_id and lr.status in ('scheduled', 'drafting', 'locked')
    and (
      r.status = 'cancelled'
      or (lr.status = 'scheduled' and lr.is_enabled and (
        r.results_finalized_at is not null
        or coalesce(lr.locks_at_override, r.starts_at) <= v_now
        or (coalesce(lr.locks_at_override, r.starts_at) is null and r.race_date < (v_now at time zone 'UTC')::date - 1)
        or exists (
          select 1 from public.league_races o join public.races ro on ro.id = o.race_id
          where o.league_season_id = p_league_season_id and o.is_enabled
            and o.status in ('drafting', 'locked', 'scored') and ro.sequence > r.sequence
        )
      ))
    );

  v_id := private.next_draftable_race(p_league_season_id);
  if v_id is null then
    return null;
  end if;
  select * into v_lr from public.league_races lr where lr.id = v_id;
  v_lock := private.lock_time(v_lr);
  if v_lock is null or (v_lr.draft_opens_at is not null and v_lr.draft_opens_at > v_now) then
    return null;
  end if;
  if not exists (select 1 from private.season_players(p_league_season_id)) then
    return null;
  end if;

  -- The first race waits until the commissioner sets or randomizes the order.
  if not v_lr.order_is_manual
     and not exists (select 1 from public.league_races lr where lr.league_season_id = p_league_season_id and (lr.status = 'scored' or lr.opened_at is not null))
     and not exists (select 1 from public.league_season_members lsm where lsm.league_season_id = p_league_season_id and lsm.initial_pick_order is not null) then
    return null;
  end if;

  perform private.open_draft(v_id);
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Scoring
-- ---------------------------------------------------------------------------

-- Recomputes one league race's scores from its picks and the race results.
create function private.score_league_race(p_league_race_id uuid) returns void
language plpgsql set search_path = '' as $$
declare
  v_lr public.league_races;
  v_ls public.league_seasons;
  v_race public.races;
  v_now timestamptz := private.game_now();
  v_players integer;
begin
  select * into v_lr from public.league_races lr where lr.id = p_league_race_id;
  select * into v_ls from public.league_seasons ls where ls.id = v_lr.league_season_id;
  select * into v_race from public.races r where r.id = v_lr.race_id;

  if v_race.results_finalized_at is null then
    raise exception 'Results for this race are not final' using errcode = '22023';
  end if;
  if v_lr.status not in ('locked', 'scored') then
    raise exception 'Picks must be locked before scoring' using errcode = '22023';
  end if;

  -- Everyone with a turn or a pick counts toward the number of players.
  insert into public.draft_turns (league_id, league_race_id, member_id, turn_order, status, completed_at)
  select v_lr.league_id, v_lr.id, p.member_id,
    coalesce((select max(t.turn_order) from public.draft_turns t where t.league_race_id = v_lr.id), 0)
      + row_number() over (order by p.picked_at, p.member_id),
    'picked', v_now
  from public.picks p
  where p.league_race_id = v_lr.id
    and not exists (select 1 from public.draft_turns t where t.league_race_id = v_lr.id and t.member_id = p.member_id);

  select count(*) into v_players from public.draft_turns t where t.league_race_id = v_lr.id;

  delete from public.scores s
  where s.league_race_id = v_lr.id
    and not exists (select 1 from public.draft_turns t where t.league_race_id = v_lr.id and t.member_id = s.member_id);

  insert into public.scores as s (league_race_id, member_id, league_id, league_season_id, driver_id, finish_position, outcome, base_points, bonus_points, scored_at)
  select v_lr.id, x.member_id, v_lr.league_id, v_lr.league_season_id, x.driver_id, x.finish_position, x.outcome,
    case when x.outcome = 'finished'
      then greatest(v_players - (row_number() over (partition by x.outcome order by x.finish_position, x.turn_order))::integer, 0)
      else 0 end,
    case when x.outcome = 'finished' and x.finish_position = 1 then v_ls.winner_bonus else 0 end,
    v_now
  from (
    select t.member_id, t.turn_order, p.driver_id,
      case when rr.did_race then rr.finish_position end as finish_position,
      case when p.id is null then 'no_pick'
           when rr.did_race and rr.finish_position is not null then 'finished'
           else 'did_not_race' end as outcome
    from public.draft_turns t
    left join public.picks p on p.league_race_id = t.league_race_id and p.member_id = t.member_id
    left join public.race_results rr on rr.race_id = v_lr.race_id and rr.driver_id = p.driver_id
    where t.league_race_id = v_lr.id
  ) x
  on conflict (league_race_id, member_id) do update set
    driver_id = excluded.driver_id, finish_position = excluded.finish_position, outcome = excluded.outcome,
    base_points = excluded.base_points, bonus_points = excluded.bonus_points, scored_at = excluded.scored_at
  where (s.driver_id, s.finish_position, s.outcome, s.base_points, s.bonus_points)
    is distinct from (excluded.driver_id, excluded.finish_position, excluded.outcome, excluded.base_points, excluded.bonus_points);

  -- Give back drivers who did not race, and undo that if corrected results say otherwise.
  update public.picks p set driver_returned = true, driver_returned_reason = 'did_not_race'
  from public.scores e
  where e.league_race_id = v_lr.id and p.league_race_id = v_lr.id and p.member_id = e.member_id
    and v_ls.return_driver_if_not_raced and e.outcome = 'did_not_race' and not p.driver_returned
    and p.driver_returned_reason is distinct from 'commissioner_kept';

  update public.picks p set driver_returned = false, driver_returned_reason = null
  from public.scores e
  where e.league_race_id = v_lr.id and p.league_race_id = v_lr.id and p.member_id = e.member_id
    and p.driver_returned and p.driver_returned_reason = 'did_not_race'
    and (e.outcome <> 'did_not_race' or not v_ls.return_driver_if_not_raced)
    and not exists (
      select 1 from public.picks o
      where o.segment_id = p.segment_id and o.member_id = p.member_id and o.driver_id = p.driver_id
        and o.id <> p.id and not o.driver_returned
    );

  update public.league_races lr set
    status = 'scored', scored_at = coalesce(lr.scored_at, v_now), scored_results_version = v_race.results_version
  where lr.id = v_lr.id;
end;
$$;

-- Applies a corrected order to the following draft if that draft has not really started.
create function private.refresh_next_order(p_league_race_id uuid) returns void
language plpgsql set search_path = '' as $$
declare
  v_lr public.league_races;
  v_next public.league_races;
  v_seq integer;
begin
  select * into v_lr from public.league_races lr where lr.id = p_league_race_id;
  select r.sequence into v_seq from public.races r where r.id = v_lr.race_id;
  select lr.* into v_next
  from public.league_races lr join public.races r on r.id = lr.race_id
  where lr.league_season_id = v_lr.league_season_id and lr.is_enabled and lr.status <> 'cancelled' and r.sequence > v_seq
  order by r.sequence limit 1;
  if not found or v_next.status <> 'drafting' or v_next.order_is_manual then
    return;
  end if;
  if exists (select 1 from public.picks p where p.league_race_id = v_next.id)
     or exists (select 1 from public.draft_turns t where t.league_race_id = v_next.id and t.status not in ('waiting', 'active')) then
    return;
  end if;
  if (select array_agg(t.member_id order by t.turn_order) from public.draft_turns t where t.league_race_id = v_next.id)
     is not distinct from private.derive_pick_order(v_next.id) then
    return;
  end if;
  perform private.write_pick_order(v_next, private.derive_pick_order(v_next.id));
  perform private.start_next_turn(v_next, private.game_now());
end;
$$;

create function private.rescore_and_continue(p_league_race_id uuid) returns void
language plpgsql set search_path = '' as $$
declare
  v_ls_id uuid;
begin
  perform private.score_league_race(p_league_race_id);
  perform private.refresh_next_order(p_league_race_id);
  select lr.league_season_id into v_ls_id from public.league_races lr where lr.id = p_league_race_id;
  perform private.try_open_next(v_ls_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Automation entry points (service_role)
-- ---------------------------------------------------------------------------

-- Runs every minute: opens drafts, expires turns, locks picks, and catches up on scoring.
create function public.engine_tick(p_now timestamptz default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_ls_id uuid;
  v_lr public.league_races;
  v_opened integer := 0;
  v_locked integer := 0;
  v_scored integer := 0;
  v_l integer;
  v_s integer;
  v_o integer;
  v_errors jsonb := '[]'::jsonb;
begin
  perform private.use_clock(p_now);

  for v_ls_id in
    select ls.id from public.league_seasons ls join public.leagues l on l.id = ls.league_id
    where ls.status = 'active' and l.archived_at is null order by ls.id
  loop
    begin
      v_l := 0;
      v_s := 0;
      v_o := 0;
      perform private.lock_league_season(v_ls_id);
      perform private.sync_league_races(v_ls_id);

      for v_lr in select lr.* from public.league_races lr where lr.league_season_id = v_ls_id and lr.status = 'drafting' loop
        if (private.advance_draft(v_lr.id)).status = 'locked' then
          v_l := v_l + 1;
        end if;
      end loop;

      for v_lr in
        select lr.* from public.league_races lr join public.races r on r.id = lr.race_id
        where lr.league_season_id = v_ls_id and lr.is_enabled and r.results_finalized_at is not null
          and (lr.status = 'locked' or (lr.status = 'scored' and lr.scored_results_version is distinct from r.results_version))
        order by r.sequence
      loop
        perform private.score_league_race(v_lr.id);
        perform private.refresh_next_order(v_lr.id);
        v_s := v_s + 1;
      end loop;

      if private.try_open_next(v_ls_id) is not null then
        v_o := 1;
      end if;
      v_locked := v_locked + v_l;
      v_scored := v_scored + v_s;
      v_opened := v_opened + v_o;
    exception when others then
      v_errors := v_errors || jsonb_build_object('league_season_id', v_ls_id, 'error', sqlerrm);
    end;
  end loop;

  return jsonb_build_object('now', private.game_now(), 'opened', v_opened, 'locked', v_locked, 'scored', v_scored, 'errors', v_errors);
end;
$$;

-- Scores or rescores every league playing a race. Safe to call repeatedly.
create function public.score_race(p_race_id uuid, p_now timestamptz default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_lr public.league_races;
  v_scored integer := 0;
  v_errors jsonb := '[]'::jsonb;
begin
  perform private.use_clock(p_now);
  if not exists (select 1 from public.races r where r.id = p_race_id and r.results_finalized_at is not null) then
    raise exception 'Results for this race are not final' using errcode = '22023';
  end if;

  for v_lr in
    select lr.* from public.league_races lr join public.league_seasons ls on ls.id = lr.league_season_id
    where lr.race_id = p_race_id and lr.is_enabled and ls.status = 'active' and lr.status in ('drafting', 'locked', 'scored')
    order by lr.league_season_id
  loop
    begin
      perform private.lock_league_season(v_lr.league_season_id);
      select * into v_lr from public.league_races lr where lr.id = v_lr.id;
      continue when v_lr.status not in ('drafting', 'locked', 'scored');
      if v_lr.status = 'drafting' then
        perform private.lock_league_race(v_lr, least(private.game_now(), coalesce(private.lock_time(v_lr), private.game_now())));
      end if;
      perform private.rescore_and_continue(v_lr.id);
      v_scored := v_scored + 1;
    exception when others then
      v_errors := v_errors || jsonb_build_object('league_season_id', v_lr.league_season_id, 'error', sqlerrm);
    end;
  end loop;

  return jsonb_build_object('race_id', p_race_id, 'scored', v_scored, 'errors', v_errors);
end;
$$;

-- Scores one league race in any league season status. Used by imports.
create function public.score_league_race(p_league_race_id uuid, p_open_next boolean default false, p_now timestamptz default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_ls_id uuid;
begin
  perform private.use_clock(p_now);
  select lr.league_season_id into v_ls_id from public.league_races lr where lr.id = p_league_race_id;
  perform private.lock_league_season(v_ls_id);
  if p_open_next then
    perform private.rescore_and_continue(p_league_race_id);
  else
    perform private.score_league_race(p_league_race_id);
  end if;
end;
$$;

-- Adds league races for newly synced races across a season.
create function public.sync_league_races(p_season_id uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_ls_id uuid;
  v_total integer := 0;
begin
  for v_ls_id in
    select ls.id from public.league_seasons ls where ls.season_id = p_season_id and ls.status <> 'completed' order by ls.id
  loop
    perform private.lock_league_season(v_ls_id);
    v_total := v_total + private.sync_league_races(v_ls_id);
  end loop;
  return v_total;
end;
$$;

-- Sets or clears (null) a stored simulated clock seen by every caller.
create function public.engine_set_clock(p_now timestamptz) returns timestamptz
language plpgsql security definer set search_path = '' as $$
begin
  update private.engine_clock set simulated_now = p_now where id;
  return private.game_now();
end;
$$;

-- ---------------------------------------------------------------------------
-- Player actions
-- ---------------------------------------------------------------------------

create function private.check_pick(p_lr public.league_races, p_member_id uuid, p_driver_id uuid) returns void
language plpgsql stable set search_path = '' as $$
begin
  if not exists (select 1 from private.eligible_drivers(p_lr.race_id) d where d = p_driver_id)
     and not (p_lr.status in ('locked', 'scored') and exists (
       select 1 from public.race_results rr where rr.race_id = p_lr.race_id and rr.driver_id = p_driver_id)) then
    raise exception 'That driver is not eligible for this race' using errcode = '22023';
  end if;
  if exists (select 1 from public.picks p where p.league_race_id = p_lr.id and p.driver_id = p_driver_id and p.member_id <> p_member_id) then
    raise exception 'Another player already picked that driver' using errcode = '23505';
  end if;
  if exists (
    select 1 from public.picks p
    where p.segment_id = p_lr.segment_id and p.member_id = p_member_id and p.driver_id = p_driver_id
      and p.league_race_id <> p_lr.id and not p.driver_returned
  ) then
    raise exception 'That driver was already used this segment' using errcode = '23505';
  end if;
end;
$$;

create function public.submit_pick(p_league_race_id uuid, p_driver_id uuid) returns public.picks
language plpgsql security definer set search_path = '' as $$
declare
  v_lr public.league_races;
  v_ls public.league_seasons;
  v_member public.members;
  v_turn public.draft_turns;
  v_pick public.picks;
  v_now timestamptz;
begin
  select * into v_lr from public.league_races lr where lr.id = p_league_race_id;
  v_member := private.require_member(v_lr.league_id);
  v_ls := private.lock_league_season(v_lr.league_season_id);
  if v_ls.status <> 'active' then
    raise exception 'This league season is not active' using errcode = '22023';
  end if;

  v_lr := private.advance_draft(p_league_race_id);
  v_now := private.game_now();
  if v_lr.status <> 'drafting' then
    raise exception 'Picks are not open for this race' using errcode = '22023';
  end if;

  select * into v_turn from public.draft_turns t where t.league_race_id = v_lr.id and t.member_id = v_member.id;
  if not found then
    raise exception 'You are not playing in this race' using errcode = '42501';
  end if;
  if exists (select 1 from public.picks p where p.league_race_id = v_lr.id and p.member_id = v_member.id) then
    raise exception 'You already picked for this race' using errcode = '23505';
  end if;
  if v_turn.status not in ('active', 'skipped') then
    raise exception 'It is not your turn yet' using errcode = '22023';
  end if;

  perform private.check_pick(v_lr, v_member.id, p_driver_id);

  insert into public.picks (league_id, league_season_id, league_race_id, segment_id, member_id, driver_id, picked_by, picked_at)
  values (v_lr.league_id, v_lr.league_season_id, v_lr.id, v_lr.segment_id, v_member.id, p_driver_id, auth.uid(), v_now)
  returning * into v_pick;

  update public.draft_turns t set status = 'picked', completed_at = v_now where t.id = v_turn.id;
  if v_turn.status = 'active' then
    perform private.start_next_turn(v_lr, v_now);
  end if;
  return v_pick;
end;
$$;

-- Drivers a member can pick for a league race. Defaults to the caller.
create function public.get_available_drivers(p_league_race_id uuid, p_member_id uuid default null)
returns setof public.drivers
language plpgsql stable security definer set search_path = '' as $$
declare
  v_lr public.league_races;
  v_member public.members;
  v_target uuid;
begin
  select * into v_lr from public.league_races lr where lr.id = p_league_race_id;
  v_member := private.require_member(v_lr.league_id);
  v_target := coalesce(p_member_id, v_member.id);
  if v_target <> v_member.id then
    if v_member.role <> 'commissioner' then
      raise exception 'Commissioner access required' using errcode = '42501';
    end if;
    if not exists (select 1 from public.members m where m.id = v_target and m.league_id = v_lr.league_id) then
      raise exception 'Member not found' using errcode = 'P0002';
    end if;
  end if;

  return query
    select d.* from public.drivers d
    where (d.id in (select private.eligible_drivers(v_lr.race_id))
        or (v_lr.status in ('locked', 'scored') and exists (
          select 1 from public.race_results rr where rr.race_id = v_lr.race_id and rr.driver_id = d.id)))
      and not exists (select 1 from public.picks p where p.league_race_id = v_lr.id and p.driver_id = d.id and p.member_id <> v_target)
      and not exists (
        select 1 from public.picks p
        where p.segment_id = v_lr.segment_id and p.member_id = v_target and p.driver_id = d.id
          and p.league_race_id <> v_lr.id and not p.driver_returned
      )
    order by d.full_name;
end;
$$;

-- The pick order a league race uses or will use.
create function public.get_pick_order(p_league_race_id uuid) returns uuid[]
language plpgsql stable security definer set search_path = '' as $$
declare
  v_lr public.league_races;
  v_order uuid[];
begin
  select * into v_lr from public.league_races lr where lr.id = p_league_race_id;
  perform private.require_member(v_lr.league_id);
  select array_agg(t.member_id order by t.turn_order) into v_order
  from public.draft_turns t where t.league_race_id = v_lr.id;
  if v_order is not null and (v_lr.status <> 'scheduled' or v_lr.order_is_manual) then
    return v_order;
  end if;
  return private.derive_pick_order(v_lr.id);
end;
$$;

-- One row per league race with the race details and effective lock time.
create view public.league_schedule with (security_invoker = true) as
select
  lr.id as league_race_id, lr.league_id, lr.league_season_id, lr.race_id, lr.segment_id,
  s.name as segment_name, r.name as race_name, r.track, r.sequence, r.round_number, r.kind,
  r.race_date, r.starts_at, r.status as race_status, r.results_finalized_at,
  lr.is_enabled, lr.status, lr.order_is_manual, lr.draft_opens_at, lr.locks_at_override,
  coalesce(lr.locks_at_override, r.starts_at) as locks_at,
  lr.opened_at, lr.locked_at, lr.scored_at
from public.league_races lr
join public.races r on r.id = lr.race_id
join public.segments s on s.id = lr.segment_id;

revoke all on public.league_schedule from anon, authenticated;
grant select on public.league_schedule to authenticated, service_role;
