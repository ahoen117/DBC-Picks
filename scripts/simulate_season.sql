-- Replays a full season for two leagues on a simulated clock and checks the outcome.
-- Run with `npm run simulate`. Everything is rolled back.
begin;
set local client_min_messages = notice;
do $$ begin perform setseed(0.42); end $$;
-- Keep existing local leagues out of the simulation.
update public.league_seasons set status = 'inactive' where status = 'active';

create function pg_temp.as_user(p uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true);
$$;
create function pg_temp.tick(p timestamptz) returns void language plpgsql as $$
declare v_run public.job_runs;
begin
  perform public.engine_set_clock(p);
  perform private.automation_tick();
  select * into v_run from public.job_runs where job_name = 'engine_tick' order by id desc limit 1;
  if v_run.status <> 'succeeded' then raise exception 'Tick failed at %: %', p, v_run.error; end if;
end;
$$;
create function pg_temp.check(p boolean, p_msg text) returns void language plpgsql as $$
begin
  if p is not true then raise exception 'Simulation check failed: %', p_msg; end if;
end;
$$;

do $$
declare
  v_start timestamptz := '2090-02-18 19:00Z';
  v_races jsonb;
  v_drivers jsonb;
  v_season uuid;
  v_user uuid;
  v_league uuid;
  v_ls uuid;
  v_race public.races;
  v_lr public.league_races;
  v_turn public.draft_turns;
  v_member public.members;
  v_driver uuid;
  v_now timestamptz;
  v_results jsonb;
  v_roll float;
  v_picks int := 0;
  v_late int := 0;
  v_missed int := 0;
  v_prev public.league_races;
  v_expected uuid[];
  v_actual uuid[];
  i int;
begin
  -- A season shaped like 2027: Clash, 36 points races, and the All-Star race.
  select jsonb_agg(x) into v_races from (
    select jsonb_build_object('external_id', 'clash', 'name', 'Clash', 'kind', 'clash',
      'race_date', (v_start - interval '7 days')::date, 'starts_at', v_start - interval '7 days') x
    union all
    select jsonb_build_object('external_id', 'r' || n, 'name', 'Race ' || n, 'kind', 'points',
      'race_date', (v_start + make_interval(days => 7 * (n - 1)))::date, 'starts_at', v_start + make_interval(days => 7 * (n - 1)))
    from generate_series(1, 36) n
    union all
    select jsonb_build_object('external_id', 'allstar', 'name', 'All-Star Race', 'kind', 'all_star',
      'race_date', (v_start + interval '87 days')::date, 'starts_at', v_start + interval '87 days')
  ) s;
  select jsonb_agg(jsonb_build_object('external_id', 'd' || n, 'full_name', 'Sim Driver' || n, 'car_number', n::text))
  into v_drivers from generate_series(1, 40) n;

  perform public.engine_set_clock(v_start - interval '5 days');
  v_season := (public.sync_schedule('blacktop', 2090, v_races) ->> 'season_id')::uuid;
  perform public.sync_roster('blacktop', 2090, v_drivers);

  for i in 1..2 loop
    v_user := gen_random_uuid();
    insert into auth.users (id, email, aud, role) values (v_user, 'sim' || i || '-1@example.test', 'authenticated', 'authenticated');
    update public.profiles set can_create_leagues = true, is_site_admin = (i = 1) where id = v_user;
    perform pg_temp.as_user(v_user);
    v_league := (public.create_league('Sim League ' || i, v_season)).id;
    select id into v_ls from public.league_seasons where league_id = v_league;
    for n in 2..(case when i = 1 then 9 else 6 end) loop
      v_user := gen_random_uuid();
      insert into auth.users (id, email, aud, role) values (v_user, 'sim' || i || '-' || n || '@example.test', 'authenticated', 'authenticated');
      insert into public.members (league_id, user_id, display_name) values (v_league, v_user, 'Player ' || n) returning * into v_member;
      perform private.enroll_member(v_member.id, v_league);
    end loop;
    if i = 2 then
      -- The second league plays the All-Star race and uses a bigger winner bonus.
      perform public.update_league_rules(v_ls, p_winner_bonus => 2);
      perform public.set_league_race_enabled((select lr.id from public.league_races lr join public.races r on r.id = lr.race_id
        where lr.league_season_id = v_ls and r.kind = 'all_star'), true);
    end if;
    perform public.randomize_initial_pick_order(v_ls);
  end loop;
  perform set_config('request.jwt.claims', '', true);

  for v_race in select * from public.races where season_id = v_season and kind in ('points', 'all_star') order by sequence loop
    perform pg_temp.tick(public.get_game_time());

    -- Walk the draft forward two hours at a time.
    v_now := public.get_game_time();
    while v_now < v_race.starts_at loop
      for v_lr in select * from public.league_races where race_id = v_race.id and status = 'drafting' loop
        for v_turn in select * from public.draft_turns where league_race_id = v_lr.id and status in ('active', 'skipped') loop
          v_roll := random();
          -- One player each race tends to forget. Others usually pick within a few hours.
          continue when v_turn.turn_order = 1 + (v_race.sequence % 5) and v_race.sequence % 4 = 0;
          continue when (v_turn.status = 'active' and v_roll > 0.5) or (v_turn.status = 'skipped' and v_roll > 0.05);
          select * into v_member from public.members where id = v_turn.member_id;
          perform pg_temp.as_user(v_member.user_id);
          select d.id into v_driver from public.get_available_drivers(v_lr.id) d order by random() limit 1;
          perform pg_temp.check(v_driver is not null, 'a driver is available');
          perform public.submit_pick(v_lr.id, v_driver);
          perform set_config('request.jwt.claims', '', true);
          v_picks := v_picks + 1;
          if v_turn.status = 'skipped' then v_late := v_late + 1; end if;
        end loop;
      end loop;
      exit when not exists (select 1 from public.draft_turns t join public.league_races lr on lr.id = t.league_race_id
        where lr.race_id = v_race.id and lr.status = 'drafting' and t.status <> 'picked');
      v_now := least(v_now + interval '2 hours', v_race.starts_at);
      perform pg_temp.tick(v_now);
    end loop;

    perform pg_temp.tick(v_race.starts_at);
    perform pg_temp.check(not exists (select 1 from public.league_races where race_id = v_race.id and status = 'drafting'), 'picks lock at start');
    perform pg_temp.check(exists (select 1 from public.races_awaiting_results('pending') where race_id = v_race.id), 'results are awaited');
    v_missed := v_missed + (select count(*) from public.draft_turns t join public.league_races lr on lr.id = t.league_race_id
      where lr.race_id = v_race.id and t.status = 'missed');

    -- 38 of 40 drivers race, in random order.
    select jsonb_agg(jsonb_build_object('external_id', e ->> 'external_id', 'full_name', e ->> 'full_name', 'finish_position', pos))
    into v_results
    from (select e, row_number() over (order by random()) pos from jsonb_array_elements(v_drivers) e) x where pos <= 38;
    perform pg_temp.tick(v_race.starts_at + interval '4 hours');
    perform public.sync_results(v_race.id, 'blacktop', (select external_id from public.race_provider_ids where race_id = v_race.id), v_results);
    perform pg_temp.tick(v_race.starts_at + interval '4 hours 1 minute');

    for v_lr in select * from public.league_races where race_id = v_race.id and is_enabled loop
      perform pg_temp.check(v_lr.status = 'scored', 'league race is scored');
      -- Scores follow the finish order from players - 1 downward.
      perform pg_temp.check(not exists (
        select 1 from (
          select s.*, count(*) over () as n, row_number() over (partition by s.outcome order by s.finish_position) as rk
          from public.scores s where s.league_race_id = v_lr.id) x
        where x.base_points <> case when x.outcome = 'finished' then x.n - x.rk else 0 end
      ), 'scores follow the finish order');

      -- The next draft opens in reverse finish order.
      select lr.* into v_prev from public.league_races lr
      where lr.league_season_id = v_lr.league_season_id and lr.status = 'drafting';
      if found then
        select array_agg(s.member_id order by (s.outcome = 'finished'), s.finish_position desc nulls first, t.turn_order desc)
        into v_expected
        from public.scores s join public.draft_turns t using (league_race_id, member_id)
        where s.league_race_id = v_lr.id;
        select array_agg(member_id order by turn_order) into v_actual from public.draft_turns where league_race_id = v_prev.id;
        perform pg_temp.check(v_expected = v_actual, 'next order reverses the finish');
      end if;
    end loop;
  end loop;

  for v_ls in select id from public.league_seasons where season_id = v_season loop
    perform pg_temp.check(not exists (select 1 from public.league_races where league_season_id = v_ls and is_enabled and status <> 'scored'),
      'every enabled race was scored');
    perform pg_temp.check((select sum(total_points) from public.standings where league_season_id = v_ls)
      = (select sum(points) from public.scores where league_season_id = v_ls), 'standings add up');
    perform pg_temp.check((select count(distinct segment_id) from public.picks where league_season_id = v_ls) = 2, 'both segments were played');
  end loop;

  perform pg_temp.check((select count(*) from public.league_races lr join public.leagues l on l.id = lr.league_id
    where l.name = 'Sim League 1' and lr.status = 'scored') = 36, 'first league played 36 races');
  perform pg_temp.check((select count(*) from public.league_races lr join public.leagues l on l.id = lr.league_id
    where l.name = 'Sim League 2' and lr.status = 'scored') = 37, 'second league played 37 races');
  perform pg_temp.check(exists (select 1 from public.picks p join public.league_seasons ls on ls.id = p.league_season_id
    where ls.season_id = v_season and p.driver_returned), 'non-racing drivers were returned');
  perform pg_temp.check(v_late > 0 and v_missed > 0, 'late and missed picks happened');
  perform pg_temp.check(not exists (select 1 from public.notifications where kind in ('late_results', 'job_failed')
    and user_id in (select id from auth.users where email like 'sim%@example.test')), 'no alerts during a healthy season');

  raise notice 'Simulated season: % picks, % after being skipped, % missed', v_picks, v_late, v_missed;
  raise notice 'Emails queued: %', (select jsonb_object_agg(kind, c) from (
    select n.kind, count(*) c from public.notifications n join auth.users u on u.id = n.user_id
    where u.email like 'sim%@example.test' group by n.kind) x);
end;
$$;

select l.name as league, s.rank, s.display_name, s.total_points
from public.standings s join public.leagues l on l.id = s.league_id
where l.name like 'Sim League %' and s.rank <= 3 order by l.name, s.rank;

rollback;
