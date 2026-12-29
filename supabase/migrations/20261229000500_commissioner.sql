-- Commissioner actions. Each one is logged to audit_log.

create function private.commissioner_season(p_league_season_id uuid) returns public.league_seasons
language plpgsql set search_path = '' as $$
declare
  v_league_id uuid;
begin
  select ls.league_id into v_league_id from public.league_seasons ls where ls.id = p_league_season_id;
  perform private.require_commissioner(v_league_id);
  return private.lock_league_season(p_league_season_id);
end;
$$;

create function private.commissioner_race(p_league_race_id uuid) returns public.league_races
language plpgsql set search_path = '' as $$
declare
  v_lr public.league_races;
begin
  select * into v_lr from public.league_races lr where lr.id = p_league_race_id;
  perform private.require_commissioner(v_lr.league_id);
  perform private.lock_league_season(v_lr.league_season_id);
  return private.advance_draft(p_league_race_id);
end;
$$;

create function private.require_season_member(p_league_season_id uuid, p_member_id uuid) returns void
language plpgsql stable set search_path = '' as $$
begin
  if not exists (select 1 from public.league_season_members lsm where lsm.league_season_id = p_league_season_id and lsm.member_id = p_member_id) then
    raise exception 'That member is not in this league season' using errcode = '22023';
  end if;
end;
$$;

-- Null arguments keep their current value. Changing scoring rules rescores finished races.
create function public.update_league_rules(
  p_league_season_id uuid,
  p_winner_bonus integer default null,
  p_turn_limit_minutes integer default null,
  p_return_driver_if_not_raced boolean default null,
  p_extra_rules jsonb default null
) returns public.league_seasons
language plpgsql security definer set search_path = '' as $$
declare
  v_old public.league_seasons := private.commissioner_season(p_league_season_id);
  v_new public.league_seasons;
  v_id uuid;
begin
  update public.league_seasons ls set
    winner_bonus = coalesce(p_winner_bonus, ls.winner_bonus),
    turn_limit_minutes = coalesce(p_turn_limit_minutes, ls.turn_limit_minutes),
    return_driver_if_not_raced = coalesce(p_return_driver_if_not_raced, ls.return_driver_if_not_raced),
    extra_rules = coalesce(p_extra_rules, ls.extra_rules)
  where ls.id = p_league_season_id
  returning * into v_new;

  if (v_old.winner_bonus, v_old.return_driver_if_not_raced) is distinct from (v_new.winner_bonus, v_new.return_driver_if_not_raced) then
    for v_id in
      select lr.id from public.league_races lr join public.races r on r.id = lr.race_id
      where lr.league_season_id = p_league_season_id and lr.status = 'scored' and r.results_finalized_at is not null
      order by r.sequence
    loop
      perform private.score_league_race(v_id);
    end loop;
  end if;
  for v_id in select lr.id from public.league_races lr where lr.league_season_id = p_league_season_id and lr.status = 'drafting' loop
    perform private.advance_draft(v_id);
  end loop;

  perform private.log_action(v_new.league_id, 'rules.updated', 'league_season', v_new.id, jsonb_build_object(
    'from', jsonb_build_object('winner_bonus', v_old.winner_bonus, 'turn_limit_minutes', v_old.turn_limit_minutes,
      'return_driver_if_not_raced', v_old.return_driver_if_not_raced, 'extra_rules', v_old.extra_rules),
    'to', jsonb_build_object('winner_bonus', v_new.winner_bonus, 'turn_limit_minutes', v_new.turn_limit_minutes,
      'return_driver_if_not_raced', v_new.return_driver_if_not_raced, 'extra_rules', v_new.extra_rules)));
  return v_new;
end;
$$;

create function public.set_league_race_enabled(p_league_race_id uuid, p_enabled boolean) returns public.league_races
language plpgsql security definer set search_path = '' as $$
declare
  v_lr public.league_races := private.commissioner_race(p_league_race_id);
begin
  if p_enabled is null then
    raise exception 'Choose whether the race counts' using errcode = '22023';
  end if;
  if v_lr.status <> 'scheduled' then
    raise exception 'Only races that have not started drafting can be turned on or off' using errcode = '22023';
  end if;
  if p_enabled and exists (
    select 1 from public.league_races o
    join public.races ro on ro.id = o.race_id
    join public.races r on r.id = v_lr.race_id
    where o.league_season_id = v_lr.league_season_id and o.is_enabled
      and o.status in ('drafting', 'locked', 'scored') and ro.sequence > r.sequence
  ) then
    raise exception 'A later race has already started' using errcode = '22023';
  end if;
  update public.league_races lr set is_enabled = p_enabled where lr.id = v_lr.id returning * into v_lr;
  perform private.log_action(v_lr.league_id, 'league_race.enabled_changed', 'league_race', v_lr.id,
    jsonb_build_object('race_id', v_lr.race_id, 'is_enabled', p_enabled));
  perform private.try_open_next(v_lr.league_season_id);
  select * into v_lr from public.league_races lr where lr.id = p_league_race_id;
  return v_lr;
end;
$$;

-- Replaces the season's segments. p_segments is [{"name": "...", "start_race_id": null or uuid}, ...] in order.
create function public.set_segments(p_league_season_id uuid, p_segments jsonb) returns setof public.segments
language plpgsql security definer set search_path = '' as $$
declare
  v_ls public.league_seasons := private.commissioner_season(p_league_season_id);
  v_item jsonb;
  v_pos integer := 0;
  v_start uuid;
  v_seq integer;
  v_prev_seq integer := 0;
  v_old jsonb;
  v_old_ids uuid[];
begin
  if p_segments is null or jsonb_typeof(p_segments) <> 'array' or jsonb_array_length(p_segments) not between 1 and 20 then
    raise exception 'Provide 1 to 20 segments' using errcode = '22023';
  end if;

  select jsonb_agg(jsonb_build_object('name', s.name, 'start_race_id', s.start_race_id) order by s.position), array_agg(s.id)
  into v_old, v_old_ids from public.segments s where s.league_season_id = v_ls.id;

  if not exists (select 1 from public.races r where r.season_id = v_ls.season_id) then
    raise exception 'This season has no races yet' using errcode = '22023';
  end if;
  update public.segments s set position = s.position + 1000, start_race_id = coalesce(s.start_race_id,
    (select r.id from public.races r where r.season_id = v_ls.season_id order by r.sequence limit 1))
  where s.league_season_id = v_ls.id;

  for v_item in select e from jsonb_array_elements(p_segments) e loop
    v_pos := v_pos + 1;
    v_start := nullif(v_item ->> 'start_race_id', '')::uuid;
    if v_pos = 1 then
      v_start := null;
    else
      select r.sequence into v_seq from public.races r where r.id = v_start and r.season_id = v_ls.season_id;
      if v_seq is null or v_seq <= v_prev_seq then
        raise exception 'Each later segment must start at a later race in this season' using errcode = '22023';
      end if;
      v_prev_seq := v_seq;
    end if;
    insert into public.segments (league_id, league_season_id, name, position, start_race_id)
    values (v_ls.league_id, v_ls.id, private.clean_name(v_item ->> 'name', 60), v_pos, v_start);
  end loop;

  begin
    update public.league_races lr set segment_id = (
      select s.id from public.segments s
      join public.races target on target.id = lr.race_id
      left join public.races st on st.id = s.start_race_id
      where s.league_season_id = v_ls.id and s.position < 1000 and (s.position = 1 or st.sequence <= target.sequence)
      order by s.position desc limit 1
    ) where lr.league_season_id = v_ls.id;
  exception when unique_violation then
    raise exception 'Those segments would give a player the same driver twice in one segment' using errcode = '23505';
  end;

  delete from public.segments s where s.id = any(v_old_ids);
  perform private.log_action(v_ls.league_id, 'segments.updated', 'league_season', v_ls.id,
    jsonb_build_object('from', v_old, 'to', p_segments));
  return query select s.* from public.segments s where s.league_season_id = v_ls.id order by s.position;
end;
$$;

create function private.check_order(p_league_season_id uuid, p_order uuid[]) returns void
language plpgsql stable set search_path = '' as $$
declare
  v_players uuid[];
begin
  select coalesce(array_agg(p order by p), '{}') into v_players from private.season_players(p_league_season_id) p;
  if p_order is null or (select coalesce(array_agg(o order by o), '{}') from unnest(p_order) o) <> v_players then
    raise exception 'The order must list every player in the season once' using errcode = '22023';
  end if;
end;
$$;

create function private.apply_initial_order(p_ls public.league_seasons, p_order uuid[]) returns void
language plpgsql set search_path = '' as $$
declare
  v_lr public.league_races;
begin
  select * into v_lr from public.league_races lr
  where lr.league_season_id = p_ls.id and lr.status in ('drafting', 'locked', 'scored') limit 1;
  if found then
    v_lr := private.advance_draft(v_lr.id);
    if v_lr.status <> 'drafting'
       or exists (select 1 from public.picks p where p.league_race_id = v_lr.id)
       or exists (select 1 from public.draft_turns t where t.league_race_id = v_lr.id and t.status not in ('waiting', 'active')) then
      raise exception 'The first draft has already started. Use set_pick_order for one race.' using errcode = '22023';
    end if;
  end if;
  update public.league_season_members lsm set initial_pick_order = null where lsm.league_season_id = p_ls.id;
  update public.league_season_members lsm set initial_pick_order = o.ord
  from unnest(p_order) with ordinality o(member_id, ord)
  where lsm.league_season_id = p_ls.id and lsm.member_id = o.member_id;
  if v_lr.id is not null then
    perform private.write_pick_order(v_lr, p_order);
    update public.league_races lr set order_is_manual = false where lr.id = v_lr.id;
    perform private.start_next_turn(v_lr, private.game_now());
  end if;
  perform private.try_open_next(p_ls.id);
end;
$$;

-- Sets the order for the season's first race.
create function public.set_initial_pick_order(p_league_season_id uuid, p_member_ids uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_ls public.league_seasons := private.commissioner_season(p_league_season_id);
begin
  perform private.check_order(v_ls.id, p_member_ids);
  perform private.apply_initial_order(v_ls, p_member_ids);
  perform private.log_action(v_ls.league_id, 'pick_order.initial_set', 'league_season', v_ls.id,
    jsonb_build_object('order', to_jsonb(p_member_ids)));
end;
$$;

create function public.randomize_initial_pick_order(p_league_season_id uuid) returns uuid[]
language plpgsql security definer set search_path = '' as $$
declare
  v_ls public.league_seasons := private.commissioner_season(p_league_season_id);
  v_order uuid[];
begin
  select array_agg(p order by random()) into v_order from private.season_players(v_ls.id) p;
  if v_order is null then
    raise exception 'This league season has no players' using errcode = '22023';
  end if;
  perform private.apply_initial_order(v_ls, v_order);
  perform private.log_action(v_ls.league_id, 'pick_order.randomized', 'league_season', v_ls.id,
    jsonb_build_object('order', to_jsonb(v_order)));
  return v_order;
end;
$$;

-- Overrides the order for one race. During a draft, only waiting turns can be reordered.
create function public.set_pick_order(p_league_race_id uuid, p_member_ids uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_lr public.league_races := private.commissioner_race(p_league_race_id);
  v_old uuid[];
begin
  if v_lr.status = 'scheduled' then
    perform private.check_order(v_lr.league_season_id, p_member_ids);
    select array_agg(t.member_id order by t.turn_order) into v_old from public.draft_turns t where t.league_race_id = v_lr.id;
    v_old := coalesce(v_old, private.derive_pick_order(v_lr.id));
    perform private.write_pick_order(v_lr, p_member_ids);
  elsif v_lr.status = 'drafting' then
    select array_agg(t.member_id order by t.turn_order) into v_old from public.draft_turns t where t.league_race_id = v_lr.id;
    if p_member_ids is null
       or (select array_agg(o order by o) from unnest(p_member_ids) o) is distinct from (select array_agg(o order by o) from unnest(v_old) o) then
      raise exception 'The order must list every player in this draft once' using errcode = '22023';
    end if;
    if exists (
      select 1 from public.draft_turns t
      join unnest(p_member_ids) with ordinality o(member_id, ord) on o.member_id = t.member_id
      where t.league_race_id = v_lr.id and t.status <> 'waiting' and v_old[o.ord] <> t.member_id
    ) then
      raise exception 'Turns that already started cannot be moved' using errcode = '22023';
    end if;
    update public.draft_turns t set turn_order = o.ord
    from unnest(p_member_ids) with ordinality o(member_id, ord)
    where t.league_race_id = v_lr.id and t.member_id = o.member_id;
  else
    raise exception 'This draft is closed' using errcode = '22023';
  end if;
  update public.league_races lr set order_is_manual = true where lr.id = v_lr.id;
  perform private.log_action(v_lr.league_id, 'pick_order.set', 'league_race', v_lr.id,
    jsonb_build_object('from', to_jsonb(v_old), 'to', to_jsonb(p_member_ids)));
  if v_lr.status = 'scheduled' then
    perform private.try_open_next(v_lr.league_season_id);
  end if;
end;
$$;

-- Opens the next draft now.
create function public.open_draft(p_league_race_id uuid) returns public.league_races
language plpgsql security definer set search_path = '' as $$
declare
  v_lr public.league_races := private.commissioner_race(p_league_race_id);
  v_lock timestamptz := private.lock_time(v_lr);
begin
  if not exists (select 1 from public.league_seasons ls where ls.id = v_lr.league_season_id and ls.status = 'active') then
    raise exception 'This league season is not active' using errcode = '22023';
  end if;
  if private.next_draftable_race(v_lr.league_season_id) is distinct from v_lr.id then
    raise exception 'Only the next race can be opened, after the previous race is scored' using errcode = '22023';
  end if;
  if v_lock is null or v_lock <= private.game_now() then
    raise exception 'This race needs a lock time in the future' using errcode = '22023';
  end if;
  v_lr := private.open_draft(v_lr.id);
  perform private.log_action(v_lr.league_id, 'draft.opened', 'league_race', v_lr.id);
  return v_lr;
end;
$$;

-- Sets when a draft may open and overrides its lock time. Null clears either value.
create function public.set_draft_timing(p_league_race_id uuid, p_draft_opens_at timestamptz default null, p_locks_at_override timestamptz default null)
returns public.league_races
language plpgsql security definer set search_path = '' as $$
declare
  v_lr public.league_races := private.commissioner_race(p_league_race_id);
begin
  if v_lr.status not in ('scheduled', 'drafting') then
    raise exception 'This draft is closed' using errcode = '22023';
  end if;
  perform private.log_action(v_lr.league_id, 'draft.timing_changed', 'league_race', v_lr.id, jsonb_build_object(
    'from', jsonb_build_object('draft_opens_at', v_lr.draft_opens_at, 'locks_at_override', v_lr.locks_at_override),
    'to', jsonb_build_object('draft_opens_at', p_draft_opens_at, 'locks_at_override', p_locks_at_override)));
  update public.league_races lr set draft_opens_at = p_draft_opens_at, locks_at_override = p_locks_at_override
  where lr.id = v_lr.id;
  v_lr := private.advance_draft(v_lr.id);
  perform private.try_open_next(v_lr.league_season_id);
  select * into v_lr from public.league_races lr where lr.id = p_league_race_id;
  return v_lr;
end;
$$;

-- Enters or replaces a player's pick. A null driver clears the pick.
create function public.commissioner_set_pick(p_league_race_id uuid, p_member_id uuid, p_driver_id uuid default null)
returns public.picks
language plpgsql security definer set search_path = '' as $$
declare
  v_lr public.league_races := private.commissioner_race(p_league_race_id);
  v_now timestamptz := private.game_now();
  v_turn public.draft_turns;
  v_old uuid;
  v_pick public.picks;
begin
  if v_lr.status not in ('drafting', 'locked', 'scored') then
    raise exception 'Open the draft before entering picks' using errcode = '22023';
  end if;
  select * into v_turn from public.draft_turns t where t.league_race_id = v_lr.id and t.member_id = p_member_id;
  if not found then
    perform private.require_season_member(v_lr.league_season_id, p_member_id);
    insert into public.draft_turns (league_id, league_race_id, member_id, turn_order, status)
    values (v_lr.league_id, v_lr.id, p_member_id,
      coalesce((select max(t.turn_order) from public.draft_turns t where t.league_race_id = v_lr.id), 0) + 1,
      case when v_lr.status = 'drafting' then 'waiting' else 'missed' end)
    returning * into v_turn;
  end if;

  select p.driver_id into v_old from public.picks p where p.league_race_id = v_lr.id and p.member_id = p_member_id;

  if p_driver_id is null then
    if v_old is null then
      raise exception 'That player has no pick to clear' using errcode = '22023';
    end if;
    delete from public.picks p where p.league_race_id = v_lr.id and p.member_id = p_member_id;
    update public.draft_turns t set
      status = case when v_lr.status = 'drafting' then 'skipped' else 'missed' end,
      skipped_at = case when v_lr.status = 'drafting' then coalesce(t.skipped_at, v_now) else t.skipped_at end,
      completed_at = case when v_lr.status = 'drafting' then null else coalesce(t.completed_at, v_now) end
    where t.id = v_turn.id;
  else
    perform private.check_pick(v_lr, p_member_id, p_driver_id);
    insert into public.picks as p (league_id, league_season_id, league_race_id, segment_id, member_id, driver_id, picked_by, picked_at)
    values (v_lr.league_id, v_lr.league_season_id, v_lr.id, v_lr.segment_id, p_member_id, p_driver_id, auth.uid(), v_now)
    on conflict (league_race_id, member_id) do update set
      driver_id = excluded.driver_id, picked_by = excluded.picked_by, picked_at = excluded.picked_at,
      driver_returned = false, driver_returned_reason = null
    returning * into v_pick;
    update public.draft_turns t set status = 'picked', completed_at = v_now where t.id = v_turn.id;
  end if;

  if v_lr.status = 'drafting' then
    perform private.start_next_turn(v_lr, v_now);
  elsif v_lr.status = 'scored' then
    perform private.score_league_race(v_lr.id);
    perform private.refresh_next_order(v_lr.id);
    select * into v_pick from public.picks p where p.league_race_id = v_lr.id and p.member_id = p_member_id;
  end if;

  perform private.log_action(v_lr.league_id, 'pick.changed', 'league_race', v_lr.id,
    jsonb_build_object('member_id', p_member_id, 'from', v_old, 'to', p_driver_id));
  return v_pick;
end;
$$;

-- Gives a driver back to a player for the rest of the segment, or takes that back.
create function public.set_driver_returned(p_pick_id uuid, p_returned boolean, p_reason text default null)
returns public.picks
language plpgsql security definer set search_path = '' as $$
declare
  v_pick public.picks;
begin
  select * into v_pick from public.picks p where p.id = p_pick_id;
  perform private.require_commissioner(v_pick.league_id);
  perform private.lock_league_season(v_pick.league_season_id);
  if p_returned is null then
    raise exception 'Choose whether to return the driver' using errcode = '22023';
  end if;
  begin
    update public.picks p set driver_returned = p_returned,
      driver_returned_reason = case
        when p_returned then 'commissioner' || coalesce(': ' || nullif(btrim(p_reason), ''), '')
        when exists (select 1 from public.scores s where s.league_race_id = p.league_race_id and s.member_id = p.member_id and s.outcome = 'did_not_race')
          then 'commissioner_kept'
      end
    where p.id = p_pick_id returning * into v_pick;
  exception when unique_violation then
    raise exception 'That driver was used again in this segment' using errcode = '23505';
  end;
  perform private.log_action(v_pick.league_id, 'pick.driver_returned', 'pick', v_pick.id,
    jsonb_build_object('member_id', v_pick.member_id, 'driver_id', v_pick.driver_id, 'returned', p_returned, 'reason', p_reason));
  return v_pick;
end;
$$;

create function public.add_point_adjustment(p_league_season_id uuid, p_member_id uuid, p_points integer, p_reason text, p_league_race_id uuid default null)
returns public.point_adjustments
language plpgsql security definer set search_path = '' as $$
declare
  v_ls public.league_seasons := private.commissioner_season(p_league_season_id);
  v_adj public.point_adjustments;
begin
  perform private.require_season_member(v_ls.id, p_member_id);
  if p_points is null or p_points = 0 or abs(p_points) > 1000 then
    raise exception 'Points must be a nonzero number up to 1000' using errcode = '22023';
  end if;
  if nullif(btrim(coalesce(p_reason, '')), '') is null then
    raise exception 'Give a reason for the adjustment' using errcode = '22023';
  end if;
  if p_league_race_id is not null and not exists (select 1 from public.league_races lr where lr.id = p_league_race_id and lr.league_season_id = v_ls.id) then
    raise exception 'That race is not in this league season' using errcode = '22023';
  end if;
  insert into public.point_adjustments (league_id, league_season_id, member_id, league_race_id, points, reason, created_by)
  values (v_ls.league_id, v_ls.id, p_member_id, p_league_race_id, p_points, btrim(p_reason), auth.uid())
  returning * into v_adj;
  perform private.log_action(v_ls.league_id, 'points.adjusted', 'point_adjustment', v_adj.id,
    jsonb_build_object('member_id', p_member_id, 'points', p_points, 'reason', v_adj.reason));
  return v_adj;
end;
$$;

create function public.remove_point_adjustment(p_adjustment_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_adj public.point_adjustments;
begin
  select * into v_adj from public.point_adjustments a where a.id = p_adjustment_id;
  perform private.require_commissioner(v_adj.league_id);
  perform private.lock_league_season(v_adj.league_season_id);
  delete from public.point_adjustments a where a.id = p_adjustment_id;
  perform private.log_action(v_adj.league_id, 'points.adjustment_removed', 'point_adjustment', v_adj.id,
    jsonb_build_object('member_id', v_adj.member_id, 'points', v_adj.points, 'reason', v_adj.reason));
end;
$$;

-- Adds or removes a member from one league season.
create function public.set_season_member(p_league_season_id uuid, p_member_id uuid, p_playing boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_ls public.league_seasons := private.commissioner_season(p_league_season_id);
  v_id uuid;
begin
  if not exists (select 1 from public.members m where m.id = p_member_id and m.league_id = v_ls.league_id) then
    raise exception 'Member not found' using errcode = 'P0002';
  end if;
  if p_playing is null then
    raise exception 'Choose whether the member plays' using errcode = '22023';
  end if;
  if p_playing then
    if not exists (select 1 from public.members m where m.id = p_member_id and m.status = 'active') then
      raise exception 'That member is no longer in the league' using errcode = '22023';
    end if;
    insert into public.league_season_members (league_season_id, league_id, member_id)
    values (v_ls.id, v_ls.league_id, p_member_id) on conflict (league_season_id, member_id) do nothing;
  else
    delete from public.league_season_members lsm where lsm.league_season_id = v_ls.id and lsm.member_id = p_member_id;
  end if;
  for v_id in select lr.id from public.league_races lr where lr.league_season_id = v_ls.id and lr.status = 'drafting' loop
    perform private.advance_draft(v_id);
  end loop;
  perform private.log_action(v_ls.league_id, 'league_season.member_changed', 'member', p_member_id,
    jsonb_build_object('league_season_id', v_ls.id, 'playing', p_playing));
end;
$$;

-- Clears a league race's turns, picks, and scores and returns it to scheduled.
create function public.reset_league_race(p_league_race_id uuid) returns public.league_races
language plpgsql security definer set search_path = '' as $$
declare
  v_lr public.league_races := private.commissioner_race(p_league_race_id);
  v_before jsonb;
begin
  if exists (
    select 1 from public.league_races o
    join public.races ro on ro.id = o.race_id
    join public.races r on r.id = v_lr.race_id
    where o.league_season_id = v_lr.league_season_id and o.status in ('drafting', 'locked', 'scored') and ro.sequence > r.sequence
  ) then
    raise exception 'Reset the later races first' using errcode = '22023';
  end if;
  select jsonb_build_object(
    'status', v_lr.status,
    'picks', coalesce((select jsonb_agg(jsonb_build_object('member_id', p.member_id, 'driver_id', p.driver_id)) from public.picks p where p.league_race_id = v_lr.id), '[]'),
    'scores', coalesce((select jsonb_agg(jsonb_build_object('member_id', s.member_id, 'points', s.points)) from public.scores s where s.league_race_id = v_lr.id), '[]')
  ) into v_before;
  delete from public.scores s where s.league_race_id = v_lr.id;
  delete from public.picks p where p.league_race_id = v_lr.id;
  delete from public.draft_turns t where t.league_race_id = v_lr.id;
  update public.league_races lr set status = 'scheduled', order_is_manual = false, opened_at = null, locked_at = null,
    scored_at = null, scored_results_version = null
  where lr.id = v_lr.id returning * into v_lr;
  perform private.log_action(v_lr.league_id, 'league_race.reset', 'league_race', v_lr.id, v_before);
  return v_lr;
end;
$$;

-- Recomputes a scored league race.
create function public.rescore_league_race(p_league_race_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_lr public.league_races := private.commissioner_race(p_league_race_id);
begin
  perform private.rescore_and_continue(v_lr.id);
  perform private.log_action(v_lr.league_id, 'league_race.rescored', 'league_race', v_lr.id);
end;
$$;
