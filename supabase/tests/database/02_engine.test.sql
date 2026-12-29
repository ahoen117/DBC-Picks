begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;
select no_plan();

create function pg_temp.uid(n int) returns uuid language sql immutable as $$
  select ('10000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;
create function pg_temp.login(n int) returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.uid(n), 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
create function pg_temp.logout() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
end;
$$;
create function pg_temp.at(t text) returns void language sql as $$ select set_config('dbc.now', t, true); $$;
grant execute on all functions in schema pg_temp to authenticated;

-- Players 1-4 (1 is commissioner), 9 is site admin. Members are uid(10+n), races uid(100+n), drivers uid(200+n).
insert into auth.users (id, email, aud, role)
select pg_temp.uid(n), 'e' || n || '@example.test', 'authenticated', 'authenticated' from unnest(array[1,2,3,4,9]) n;
update profiles set is_site_admin = true where id = pg_temp.uid(9);

insert into seasons (id, year, name) values (pg_temp.uid(50), 2098, 'Engine');
insert into races (id, season_id, name, sequence, kind, is_playoff, race_date, starts_at) values
  (pg_temp.uid(101), pg_temp.uid(50), 'R1', 1, 'points', false, '2098-03-08', '2098-03-08 18:00Z'),
  (pg_temp.uid(102), pg_temp.uid(50), 'R2', 2, 'points', false, '2098-03-15', '2098-03-15 18:00Z'),
  (pg_temp.uid(103), pg_temp.uid(50), 'All-Star', 3, 'all_star', false, '2098-03-20', '2098-03-20 18:00Z'),
  (pg_temp.uid(104), pg_temp.uid(50), 'R3', 4, 'points', true, '2098-03-22', '2098-03-22 18:00Z');
insert into drivers (id, full_name) select pg_temp.uid(200 + n), 'Driver ' || n from generate_series(1, 8) n;
insert into race_entries (race_id, driver_id)
select r.id, d.id from races r cross join drivers d where r.season_id = pg_temp.uid(50) and d.full_name like 'Driver %';

insert into leagues (id, name) values (pg_temp.uid(60), 'Engine League');
insert into members (id, league_id, user_id, display_name, role)
select pg_temp.uid(10 + n), pg_temp.uid(60), pg_temp.uid(n), 'P' || n, case when n = 1 then 'commissioner' else 'member' end
from generate_series(1, 4) n;

select pg_temp.at('2098-03-01 00:00Z');
select pg_temp.login(1);
select create_league_season(pg_temp.uid(60), pg_temp.uid(50));
select pg_temp.logout();

create temp table ids as
select (select id from league_seasons where league_id = pg_temp.uid(60)) as ls;
grant select on ids to authenticated;
create function pg_temp.ls() returns uuid language sql stable as $$ select ls from ids $$;
create function pg_temp.lr(n int) returns uuid language sql stable security definer as $$
  select id from public.league_races where league_season_id = (select ls from ids) and race_id = pg_temp.uid(100 + n)
$$;
create function pg_temp.m(n int) returns uuid language sql immutable as $$ select pg_temp.uid(10 + n) $$;
create function pg_temp.d(n int) returns uuid language sql immutable as $$ select pg_temp.uid(200 + n) $$;
create function pg_temp.order_of(n int) returns uuid[] language sql stable security definer as $$
  select array_agg(member_id order by turn_order) from public.draft_turns where league_race_id = pg_temp.lr(n)
$$;
create function pg_temp.turn(n int, p int) returns text language sql stable security definer as $$
  select status from public.draft_turns where league_race_id = pg_temp.lr(n) and member_id = pg_temp.m(p)
$$;
create function pg_temp.pts(n int, p int) returns int language sql stable security definer as $$
  select points from public.scores where league_race_id = pg_temp.lr(n) and member_id = pg_temp.m(p)
$$;
create function pg_temp.st(n int) returns text language sql stable security definer as $$
  select status from public.league_races where id = pg_temp.lr(n)
$$;
create function pg_temp.res(variadic pairs int[]) returns jsonb language sql as $$
  select jsonb_agg(jsonb_build_object('driver_id', pg_temp.d(pairs[i]), 'finish_position', pairs[i + 1]))
  from generate_series(1, array_length(pairs, 1), 2) i
$$;
grant execute on all functions in schema pg_temp to authenticated;

-- Opening --------------------------------------------------------------------
select is((engine_tick() ->> 'errors'), '[]', 'tick runs cleanly');
select is(pg_temp.st(1), 'scheduled', 'first draft waits for a pick order');

select pg_temp.login(2);
select throws_ok($$ select randomize_initial_pick_order(pg_temp.ls()) $$, '42501', null, 'members cannot set the order');
select throws_ok($$ select engine_tick() $$, '42501', null, 'players cannot run the engine');
select throws_ok($$ select engine_set_clock(now()) $$, '42501', null, 'players cannot change the clock');
select is(get_game_time(), '2098-03-01 00:00Z'::timestamptz, 'game time follows the injected clock');

select pg_temp.login(1);
select throws_ok($$ select set_initial_pick_order(pg_temp.ls(), array[pg_temp.m(1)]) $$, '22023', null, 'order must include everyone');
select is(array_length(randomize_initial_pick_order(pg_temp.ls()), 1), 4, 'commissioner randomizes the order');
select is(pg_temp.st(1), 'drafting', 'setting the order opens the first draft');
select set_initial_pick_order(pg_temp.ls(), array[pg_temp.m(1), pg_temp.m(2), pg_temp.m(3), pg_temp.m(4)]);
select is(get_pick_order(pg_temp.lr(1)), array[pg_temp.m(1), pg_temp.m(2), pg_temp.m(3), pg_temp.m(4)], 'an untouched first draft takes a new order');
select is(pg_temp.turn(1, 1), 'active', 'first player is up');
select is((select expires_at from draft_turns where league_race_id = pg_temp.lr(1) and member_id = pg_temp.m(1)),
  '2098-03-01 12:00Z'::timestamptz, 'turns default to 12 hours');

-- Picking ----------------------------------------------------------------------
select pg_temp.login(2);
select throws_ok($$ select submit_pick(pg_temp.lr(1), pg_temp.d(1)) $$, '22023', null, 'cannot pick before your turn');
select pg_temp.login(1);
select pg_temp.at('2098-03-01 01:00Z');
select lives_ok($$ select submit_pick(pg_temp.lr(1), pg_temp.d(1)) $$, 'active player picks');
select throws_ok($$ select submit_pick(pg_temp.lr(1), pg_temp.d(2)) $$, '23505', null, 'a submitted pick is final');
select is(pg_temp.turn(1, 2), 'active', 'next turn starts');
select pg_temp.login(2);
select throws_ok($$ select submit_pick(pg_temp.lr(1), pg_temp.d(1)) $$, '23505', null, 'cannot take a driver already picked');
select is((select count(*)::int from get_available_drivers(pg_temp.lr(1))), 7, 'taken drivers are hidden');

-- Skipped turns ------------------------------------------------------------------
select pg_temp.logout();
select pg_temp.at('2098-03-01 13:00Z');
select engine_tick();
select is(pg_temp.turn(1, 2), 'skipped', 'expired turn is skipped');
select is(pg_temp.turn(1, 3), 'active', 'turn passes to the next player');
select is((select expires_at from draft_turns where league_race_id = pg_temp.lr(1) and member_id = pg_temp.m(3)),
  '2098-03-02 01:00Z'::timestamptz, 'next turn starts when the previous one expired');

select pg_temp.login(3);
select submit_pick(pg_temp.lr(1), pg_temp.d(3));
select pg_temp.login(2);
select lives_ok($$ select submit_pick(pg_temp.lr(1), pg_temp.d(2)) $$, 'skipped player can still pick');
select is(pg_temp.turn(1, 4), 'active', 'a late pick does not disturb the active turn');

-- Locking ----------------------------------------------------------------------
select pg_temp.logout();
select pg_temp.at('2098-03-08 18:00Z');
select pg_temp.login(4);
select throws_ok($$ select submit_pick(pg_temp.lr(1), pg_temp.d(4)) $$, '22023', null, 'picks close at race start');
select pg_temp.logout();
select engine_tick();
select is(pg_temp.st(1), 'locked', 'draft locks at race start');
select is(pg_temp.turn(1, 4), 'missed', 'player without a pick is missed');

-- Scoring ----------------------------------------------------------------------
select pg_temp.at('2098-03-08 22:00Z');
select is((record_race_results(pg_temp.uid(101), pg_temp.res(3, 1, 1, 5, 2, 9)) ->> 'scored'), '1', 'results score the league');
select is(pg_temp.pts(1, 3), 4, 'best finisher gets players - 1 plus the winner bonus');
select is(pg_temp.pts(1, 1), 2, 'second finisher gets one less');
select is(pg_temp.pts(1, 2), 1, 'third finisher gets one less');
select is(pg_temp.pts(1, 4), 0, 'missed pick scores 0');

select score_race(pg_temp.uid(101));
select score_race(pg_temp.uid(101));
select is((select count(*)::int from scores where league_race_id = pg_temp.lr(1)), 4, 'scoring twice keeps one row per player');
select is((select sum(points)::int from scores where league_race_id = pg_temp.lr(1)), 7, 'scoring twice does not double points');

select is(pg_temp.st(2), 'drafting', 'next draft opens after scoring');
select is(pg_temp.order_of(2), array[pg_temp.m(4), pg_temp.m(2), pg_temp.m(1), pg_temp.m(3)],
  'next order puts no-result players first, then finishers in reverse');

-- Rescoring --------------------------------------------------------------------
select record_race_results(pg_temp.uid(101), pg_temp.res(1, 1, 3, 2, 2, 9));
select is(pg_temp.pts(1, 1), 4, 'corrected results rescore');
select is(pg_temp.pts(1, 3), 2, 'previous leader loses the bonus');
select is(pg_temp.order_of(2), array[pg_temp.m(4), pg_temp.m(2), pg_temp.m(3), pg_temp.m(1)], 'untouched next draft follows the correction');

update race_results set finish_position = 10 where race_id = pg_temp.uid(101) and driver_id = pg_temp.d(3);
select engine_tick();
select is(pg_temp.pts(1, 2), 2, 'tick rescores results changed directly');
select is(pg_temp.pts(1, 3), 1, 'tick applies the new order of finish');

-- Second race: used drivers, driver not racing ------------------------------------
select is(pg_temp.order_of(2), array[pg_temp.m(4), pg_temp.m(3), pg_temp.m(2), pg_temp.m(1)], 'order follows the latest correction');
select pg_temp.login(4);
select submit_pick(pg_temp.lr(2), pg_temp.d(1));
select pg_temp.login(3);
select throws_ok($$ select submit_pick(pg_temp.lr(2), pg_temp.d(3)) $$, '23505', null, 'cannot reuse a driver in the same segment');
select submit_pick(pg_temp.lr(2), pg_temp.d(5));
select pg_temp.login(2);
select submit_pick(pg_temp.lr(2), pg_temp.d(6));
select pg_temp.login(1);
select submit_pick(pg_temp.lr(2), pg_temp.d(7));
select pg_temp.logout();

select record_race_results(pg_temp.uid(101), pg_temp.res(3, 1, 1, 5, 2, 9));
select is(pg_temp.order_of(2), array[pg_temp.m(4), pg_temp.m(3), pg_temp.m(2), pg_temp.m(1)], 'a started draft keeps its order on rescore');

select pg_temp.at('2098-03-15 22:00Z');
select engine_tick();
-- Driver 5 and 6 did not race.
select record_race_results(pg_temp.uid(102), pg_temp.res(8, 1, 7, 3, 1, 4));
select is(pg_temp.pts(2, 1), 3, 'best finisher scores from the top when others have no result');
select is(pg_temp.pts(2, 4), 2, 'second finisher follows');
select is(pg_temp.pts(2, 3), 0, 'driver who did not race scores 0');
select ok((select driver_returned from picks where league_race_id = pg_temp.lr(2) and member_id = pg_temp.m(3)), 'driver who did not race is returned');
select is(pg_temp.order_of(4), array[pg_temp.m(2), pg_temp.m(3), pg_temp.m(4), pg_temp.m(1)],
  'no-result players go in reverse of the previous order');
select is(pg_temp.st(3), 'scheduled', 'disabled All-Star race is skipped');

-- Segment reset ------------------------------------------------------------------
select pg_temp.login(2);
select lives_ok($$ select submit_pick(pg_temp.lr(4), pg_temp.d(2)) $$, 'drivers reset in the next segment');
select is((select count(*)::int from picks where league_season_id = pg_temp.ls()), 8, 'earlier picks are kept');
select is((select total_points from standings where league_season_id = pg_temp.ls() and member_id = pg_temp.m(1)), 5, 'points carry over');

-- Commissioner actions -------------------------------------------------------------
select pg_temp.login(2);
select throws_ok($$ select commissioner_set_pick(pg_temp.lr(4), pg_temp.m(2), pg_temp.d(8)) $$, '42501', null, 'members cannot change picks');
select pg_temp.login(1);
select is((commissioner_set_pick(pg_temp.lr(4), pg_temp.m(2), pg_temp.d(8))).driver_id, pg_temp.d(8), 'commissioner changes a pick');
select lives_ok($$ select commissioner_set_pick(pg_temp.lr(4), pg_temp.m(2), null) $$, 'commissioner clears a pick');
select is(pg_temp.turn(4, 2), 'skipped', 'cleared pick can be made again');
select lives_ok($$ select set_pick_order(pg_temp.lr(4), array[pg_temp.m(2), pg_temp.m(3), pg_temp.m(1), pg_temp.m(4)]) $$, 'waiting turns can be reordered');
select throws_ok($$ select set_pick_order(pg_temp.lr(4), array[pg_temp.m(3), pg_temp.m(2), pg_temp.m(1), pg_temp.m(4)]) $$, '22023', null, 'started turns stay put');

select add_point_adjustment(pg_temp.ls(), pg_temp.m(4), 3, 'bonus');
select is((select total_points from standings where league_season_id = pg_temp.ls() and member_id = pg_temp.m(4)), 5, 'adjustment counts');
select remove_point_adjustment((select id from point_adjustments where league_season_id = pg_temp.ls()));
select is((select total_points from standings where league_season_id = pg_temp.ls() and member_id = pg_temp.m(4)), 2, 'adjustment can be removed');

select set_driver_returned((select id from picks where league_race_id = pg_temp.lr(1) and member_id = pg_temp.m(1)), true, 'test');
select rescore_league_race(pg_temp.lr(1));
select ok((select driver_returned from picks where league_race_id = pg_temp.lr(1) and member_id = pg_temp.m(1)), 'manual return survives rescoring');

select update_league_rules(pg_temp.ls(), p_winner_bonus => 2);
select is(pg_temp.pts(1, 3), 5, 'changing the winner bonus rescores');

select throws_ok($$ select set_segments(pg_temp.ls(), '[{"name":"A"},{"name":"B","start_race_id":null}]') $$, '22023', null, 'later segments need a start race');
select is((select count(*)::int from set_segments(pg_temp.ls(), jsonb_build_array(
  jsonb_build_object('name', 'First'), jsonb_build_object('name', 'Second', 'start_race_id', pg_temp.uid(102))))), 2, 'segments can be replaced');
select is((select segment_name from league_schedule where league_race_id = pg_temp.lr(2)), 'Second', 'races move to the new segment');

-- Turn shrinking -------------------------------------------------------------------
select set_draft_timing(pg_temp.lr(4), null, '2098-03-16 01:00Z');
select is((select expires_at from draft_turns where league_race_id = pg_temp.lr(4) and status = 'active'),
  '2098-03-15 23:00Z'::timestamptz, 'turns shrink to fit before the lock');
select pg_temp.logout();
select pg_temp.at('2098-03-16 00:30Z');
select engine_tick();
select is(pg_temp.turn(4, 4), 'active', 'a late tick catches up on several expired turns');

-- Reset ------------------------------------------------------------------------------
select pg_temp.login(1);
select throws_ok($$ select reset_league_race(pg_temp.lr(1)) $$, '22023', null, 'cannot reset before later races');
select is((reset_league_race(pg_temp.lr(4))).status, 'scheduled', 'commissioner resets a race');
select is((select count(*)::int from draft_turns where league_race_id = pg_temp.lr(4)), 0, 'reset clears turns');

select ok((select count(distinct action) from audit_log where league_id = pg_temp.uid(60) and action in (
  'pick_order.initial_set', 'pick.changed', 'pick_order.set', 'points.adjusted', 'points.adjustment_removed',
  'pick.driver_returned', 'league_race.rescored', 'rules.updated', 'segments.updated', 'draft.timing_changed', 'league_race.reset')) = 11,
  'every commissioner action is logged');

-- Site admin -------------------------------------------------------------------------
select throws_ok($$ select admin_upsert_driver('Nope') $$, '42501', null, 'commissioners cannot edit the roster');
select pg_temp.login(9);
select lives_ok($$ select admin_upsert_driver('New Driver') $$, 'admin adds a driver');
select is((admin_set_race_entry(pg_temp.uid(104), pg_temp.d(8), false)).source, 'admin', 'admin removes a driver from a race');
select lives_ok($$ select admin_upsert_race(pg_temp.uid(50), 'R4', 5, '2098-03-29', p_starts_at => '2098-03-29 18:00Z') $$, 'admin adds a race');
select pg_temp.logout();
select is((select count(*)::int from league_races where league_season_id = pg_temp.ls()), 5, 'new race reaches leagues');
select pg_temp.login(9);
select lives_ok($$ select admin_set_race_results(pg_temp.uid(102), pg_temp.res(1, 1, 7, 2, 5, 3)) $$, 'admin enters manual results');
select pg_temp.logout();
select is(pg_temp.pts(2, 4), 5, 'manual results rescore leagues');
select ok(not (select driver_returned from picks where league_race_id = pg_temp.lr(2) and member_id = pg_temp.m(3)), 'automatic return is undone on correction');
select is((record_race_results(pg_temp.uid(102), pg_temp.res(7, 1)) ->> 'skipped'), 'true', 'provider cannot overwrite manual results');
select pg_temp.login(9);
select throws_ok($$ select admin_set_race_results(pg_temp.uid(102), pg_temp.res(1, 2)) $$, '22023', null, 'results need a winner');

select is((admin_unlock_race_results(pg_temp.uid(102))).results_locked, false, 'admin unlocks results');
select is((admin_upsert_season(2096)).name, '2096', 'admin adds a season');
select is((select count(*)::int from admin_list_league_seasons() where league_season_id = pg_temp.ls()), 1, 'admin lists league seasons');
select is((admin_set_league_season_status(pg_temp.ls(), 'inactive')).status, 'inactive', 'admin changes a season status');
select admin_set_league_season_status(pg_temp.ls(), 'active');

-- Second league: All-Star, roster changes, manual opening, cancellation ---------------
select pg_temp.logout();
select pg_temp.at('2098-03-01 00:00Z');
insert into leagues (id, name) values (pg_temp.uid(61), 'Second League');
insert into members (id, league_id, user_id, display_name, role) values
  (pg_temp.uid(21), pg_temp.uid(61), pg_temp.uid(1), 'Q1', 'commissioner'),
  (pg_temp.uid(22), pg_temp.uid(61), pg_temp.uid(2), 'Q2', 'member');
create temp table two as select (private.create_league_season(pg_temp.uid(61), pg_temp.uid(50))).id as ls;
grant select on two to authenticated;
create function pg_temp.lr2(n int) returns uuid language sql stable security definer as $$
  select id from public.league_races where league_season_id = (select ls from two) and race_id = pg_temp.uid(100 + n)
$$;
grant execute on function pg_temp.lr2(int) to authenticated;

select pg_temp.login(1);
select is((set_league_race_enabled(pg_temp.lr2(3), true)).is_enabled, true, 'commissioner turns on the All-Star race');
select set_season_member((select ls from two), pg_temp.uid(22), false);
select is(get_pick_order(pg_temp.lr2(3)), array[pg_temp.uid(21)], 'a member can sit out a season');
select set_season_member((select ls from two), pg_temp.uid(22), true);
select is((open_draft(pg_temp.lr2(3))).status, 'drafting', 'commissioner opens the next draft');
select pg_temp.logout();
select is((select status from league_races where id = pg_temp.lr2(1)), 'cancelled', 'races already run are skipped by a new league');

update races set status = 'cancelled' where id = pg_temp.uid(103);
select engine_tick();
select is((select status from league_races where id = pg_temp.lr2(3)), 'cancelled', 'a cancelled race cancels its draft');
select is((select status from league_races where id = pg_temp.lr2(4)), 'drafting', 'the following draft opens');

-- Stored clock and imports -----------------------------------------------------------
select set_config('dbc.now', '', true);
select is(engine_set_clock('2098-03-02 00:00Z'), '2098-03-02 00:00Z'::timestamptz, 'stored simulated clock is used');
select engine_set_clock(null);
select ok(get_game_time() < '2090-01-01', 'clearing the simulated clock restores real time');

select pg_temp.at('2098-03-23 00:00Z');
select engine_tick();
insert into race_results (race_id, driver_id, finish_position, source) values (pg_temp.uid(104), pg_temp.d(1), 1, 'import');
update races set results_finalized_at = '2098-03-23 00:00Z' where id = pg_temp.uid(104);
select score_league_race(pg_temp.lr2(4));
select is((select status from league_races where id = pg_temp.lr2(4)), 'scored', 'imports can score one league race');
select is(sync_league_races(pg_temp.uid(50)), 0, 'syncing again adds nothing');

select pg_temp.login(9);
select is((select name from admin_reorder_races(pg_temp.uid(50),
  (select array_agg(id order by sequence desc) from races where season_id = pg_temp.uid(50))) limit 1), 'R4', 'admin reorders races');

select pg_temp.logout();
select * from finish();
rollback;
