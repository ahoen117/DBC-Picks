begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select no_plan();

-- Test helpers -------------------------------------------------------------

create function pg_temp.uid(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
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

create temp table fx (k text primary key, v text);
grant all on fx to authenticated, anon;
create function pg_temp.fx(key text) returns text language sql stable as $$ select v from fx where k = key $$;
create function pg_temp.fxid(key text) returns uuid language sql stable as $$ select v::uuid from fx where k = key $$;
grant execute on all functions in schema pg_temp to authenticated, anon;

-- Fixtures -----------------------------------------------------------------

insert into auth.users (id, email, aud, role)
select pg_temp.uid(n), 'user' || n || '@example.test', 'authenticated', 'authenticated'
from generate_series(1, 6) n;

-- 1 site admin, 2 commissioner A, 3 member A, 4 commissioner B, 5 outsider, 6 invited
update profiles set is_site_admin = true where id = pg_temp.uid(1);

with s as (insert into seasons (year, name) values (2099, 'Test season') returning id)
insert into fx select 'season', id::text from s;

insert into races (id, season_id, name, sequence, kind, is_playoff, race_date) values
  (pg_temp.uid(101), pg_temp.fxid('season'), 'Opener', 1, 'points', false, '2099-02-01'),
  (pg_temp.uid(102), pg_temp.fxid('season'), 'All-Star', 2, 'all_star', false, '2099-05-01'),
  (pg_temp.uid(103), pg_temp.fxid('season'), 'Playoff', 3, 'points', true, '2099-09-01');
insert into drivers (id, full_name) values (pg_temp.uid(201), 'Test Driver'), (pg_temp.uid(202), 'Other Driver');

select is((select count(*)::int from profiles where id = pg_temp.uid(2)), 1, 'profile is created on sign-up');

-- Approval to create leagues -------------------------------------------------

select pg_temp.login(2);
select throws_ok($$ select create_league('League A') $$, '42501', null, 'unapproved user cannot create a league');
select throws_ok($$ select admin_set_can_create_leagues(pg_temp.uid(2), true) $$, '42501', null, 'users cannot approve themselves');
select throws_ok($$ select * from admin_list_users() $$, '42501', null, 'users cannot list all users');
select throws_ok($$ update profiles set can_create_leagues = true where id = pg_temp.uid(2) $$, '42501', null, 'profiles cannot be updated directly');

select pg_temp.login(1);
select lives_ok($$ select admin_set_can_create_leagues(pg_temp.uid(2), true) $$, 'site admin approves a creator');
select lives_ok($$ select admin_set_can_create_leagues(pg_temp.uid(4), true) $$, 'site admin approves another creator');
select ok((select count(*) from admin_list_users()) >= 6, 'site admin lists users');

select pg_temp.login(2);
insert into fx select 'a', (create_league('League A', pg_temp.fxid('season'))).id::text;
insert into fx select 'a_comm', id::text from members where user_id = pg_temp.uid(2);
insert into fx select 'a_season', id::text from league_seasons;
select is((select role from members where user_id = pg_temp.uid(2)), 'commissioner', 'creator becomes commissioner');
select is((select count(*)::int from segments), 2, 'default regular season and playoff segments');
select is((select count(*)::int from league_races where is_enabled), 2, 'only points races are enabled by default');
select is(
  (select s.name from league_races lr join segments s on s.id = lr.segment_id where lr.race_id = pg_temp.uid(103)),
  'Playoffs', 'playoff race lands in the playoff segment');

select pg_temp.login(4);
insert into fx select 'b', (create_league('League B', pg_temp.fxid('season'))).id::text;
insert into fx select 'b_comm', id::text from members where user_id = pg_temp.uid(4);
insert into fx select 'b_season', id::text from league_seasons;

-- Invites --------------------------------------------------------------------

select pg_temp.login(2);
insert into fx select 'inv_a', token from create_invite(pg_temp.fxid('a'));
select throws_ok($$ select token_hash from invites $$, '42501', null, 'token hashes are hidden');
select is((select count(*)::int from invites), 1, 'commissioner sees league invites');

select pg_temp.login(3);
select is((select league_name from get_invite(pg_temp.fx('inv_a'))), 'League A', 'invitee can preview the league');
insert into fx select 'a_mem', (accept_invite(pg_temp.fx('inv_a'))).id::text;
select is((select role from members where id = pg_temp.fxid('a_mem')), 'member', 'invitee joins as member');
select is((accept_invite(pg_temp.fx('inv_a'))).id, pg_temp.fxid('a_mem'), 'accepting twice is harmless');
select is((select count(*)::int from league_season_members where member_id = pg_temp.fxid('a_mem')), 1, 'new member joins the current season');
select is((select count(*)::int from invites), 0, 'members cannot see invites');
select throws_ok($$ select * from create_invite(pg_temp.fxid('a')) $$, '42501', null, 'members cannot create invites');
select throws_ok($$ select set_member_role(pg_temp.fxid('a_mem'), 'commissioner') $$, '42501', null, 'members cannot promote themselves');
select throws_ok($$ select remove_member(pg_temp.fxid('a_comm')) $$, '42501', null, 'members cannot remove others');

select pg_temp.login(5);
select throws_ok($$ select accept_invite(pg_temp.fx('inv_a')) $$, 'P0002', null, 'used invite is rejected');
select throws_ok($$ select accept_invite('nope') $$, 'P0002', null, 'unknown invite is rejected');

select pg_temp.login(2);
insert into fx select 'inv_mail', token from create_invite(pg_temp.fxid('a'), p_email => 'USER6@example.test');
with i as (select * from create_invite(pg_temp.fxid('a')))
insert into fx select 'inv_rev', token from i union all select 'inv_rev_id', invite_id::text from i;
select revoke_invite(pg_temp.fxid('inv_rev_id'));
with i as (select * from create_invite(pg_temp.fxid('a')))
insert into fx select 'inv_exp', token from i union all select 'inv_exp_id', invite_id::text from i;
insert into fx select 'placeholder', (add_placeholder_member(pg_temp.fxid('a'), 'Legacy Player')).id::text;
insert into fx select 'inv_claim', token from create_invite(pg_temp.fxid('a'), p_claim_member_id => pg_temp.fxid('placeholder'));
select throws_ok($$ select * from create_invite(pg_temp.fxid('a'), p_claim_member_id => pg_temp.fxid('b_comm')) $$,
  '22023', null, 'cannot create a claim invite for another league''s member');

select pg_temp.logout();
update invites set expires_at = now() - interval '1 minute' where id = pg_temp.fxid('inv_exp_id');

select pg_temp.login(5);
select throws_ok($$ select accept_invite(pg_temp.fx('inv_mail')) $$, '42501', null, 'email-bound invite rejects other emails');
select throws_ok($$ select accept_invite(pg_temp.fx('inv_rev')) $$, 'P0002', null, 'revoked invite is rejected');
select throws_ok($$ select accept_invite(pg_temp.fx('inv_exp')) $$, 'P0002', null, 'expired invite is rejected');

select pg_temp.login(6);
select is((accept_invite(pg_temp.fx('inv_claim'))).id, pg_temp.fxid('placeholder'), 'claim invite links the placeholder member');

-- Game rows for both leagues ---------------------------------------------------

select pg_temp.logout();
insert into fx select 'a_race', id::text from league_races where league_season_id = pg_temp.fxid('a_season') and race_id = pg_temp.uid(101);
insert into fx select 'b_race', id::text from league_races where league_season_id = pg_temp.fxid('b_season') and race_id = pg_temp.uid(101);

insert into draft_turns (league_id, league_race_id, member_id, turn_order, status) values
  (pg_temp.fxid('a'), pg_temp.fxid('a_race'), pg_temp.fxid('a_comm'), 1, 'picked'),
  (pg_temp.fxid('b'), pg_temp.fxid('b_race'), pg_temp.fxid('b_comm'), 1, 'picked');
insert into picks (league_id, league_season_id, league_race_id, segment_id, member_id, driver_id)
select lr.league_id, lr.league_season_id, lr.id, lr.segment_id, t.member_id, pg_temp.uid(201)
from league_races lr join draft_turns t on t.league_race_id = lr.id
where lr.id in (pg_temp.fxid('a_race'), pg_temp.fxid('b_race'));
insert into scores (league_race_id, member_id, league_id, league_season_id, driver_id, finish_position, outcome, base_points, bonus_points)
select league_race_id, member_id, league_id, league_season_id, driver_id, 1, 'finished', 2, 1
from picks where league_race_id in (pg_temp.fxid('a_race'), pg_temp.fxid('b_race'));
insert into point_adjustments (league_id, league_season_id, member_id, points, reason) values
  (pg_temp.fxid('a'), pg_temp.fxid('a_season'), pg_temp.fxid('a_comm'), 2, 'test'),
  (pg_temp.fxid('b'), pg_temp.fxid('b_season'), pg_temp.fxid('b_comm'), 5, 'test');

select throws_ok($$ insert into draft_turns (league_id, league_race_id, member_id, turn_order)
  values (pg_temp.fxid('a'), pg_temp.fxid('a_race'), pg_temp.fxid('b_comm'), 2) $$,
  '23503', null, 'rows cannot mix two leagues');
select throws_ok($$ insert into picks (league_id, league_season_id, league_race_id, segment_id, member_id, driver_id)
  select league_id, league_season_id, id, segment_id, pg_temp.fxid('a_mem'), pg_temp.uid(201) from league_races where id = pg_temp.fxid('a_race') $$,
  '23505', null, 'a driver can be picked once per league race');
select throws_ok($$ insert into picks (league_id, league_season_id, league_race_id, segment_id, member_id, driver_id)
  select league_id, league_season_id, id, segment_id, pg_temp.fxid('a_comm'), pg_temp.uid(201)
  from league_races where league_season_id = pg_temp.fxid('a_season') and race_id = pg_temp.uid(102) $$,
  '23505', null, 'a player can use a driver once per segment');
select lives_ok($$ insert into picks (league_id, league_season_id, league_race_id, segment_id, member_id, driver_id)
  select league_id, league_season_id, id, segment_id, pg_temp.fxid('a_comm'), pg_temp.uid(201)
  from league_races where league_season_id = pg_temp.fxid('a_season') and race_id = pg_temp.uid(103) $$,
  'a driver can be reused in the next segment');

-- Isolation --------------------------------------------------------------------

select pg_temp.login(3);
select results_eq($$ select id from leagues $$, $$ select pg_temp.fxid('a') $$, 'member sees only their league');
select is((select count(*)::int from members where league_id <> pg_temp.fxid('a')), 0, 'members isolated');
select is((select count(*)::int from league_seasons), 1, 'league_seasons isolated');
select is((select count(*)::int from league_season_members where league_id <> pg_temp.fxid('a')), 0, 'league_season_members isolated');
select is((select count(*)::int from segments where league_id <> pg_temp.fxid('a')), 0, 'segments isolated');
select is((select count(*)::int from league_races), 3, 'league_races isolated');
select is((select count(*)::int from draft_turns), 1, 'draft_turns isolated');
select is((select count(*)::int from picks), 2, 'picks isolated');
select is((select count(*)::int from scores), 1, 'scores isolated');
select is((select count(*)::int from point_adjustments), 1, 'point_adjustments isolated');
select is((select count(*)::int from audit_log where league_id <> pg_temp.fxid('a')), 0, 'audit_log isolated');
select ok((select count(*) from audit_log) > 0, 'member can read their league audit log');
select is((select count(*)::int from standings where league_id <> pg_temp.fxid('a')), 0, 'standings isolated');
select is((select total_points from standings where member_id = pg_temp.fxid('a_comm')), 5, 'standings add scores and adjustments');
select is((select count(*)::int from profiles), 1, 'users see only their own profile');
select is((select count(*)::int from job_runs), 0, 'job runs are hidden from players');
select ok((select count(*) from races where season_id = pg_temp.fxid('season')) = 3, 'shared race data is readable');

select pg_temp.login(4);
select results_eq($$ select id from leagues $$, $$ select pg_temp.fxid('b') $$, 'other league sees only itself');
select throws_ok($$ select * from create_invite(pg_temp.fxid('a')) $$, '42501', null, 'cannot invite into another league');
select throws_ok($$ select rename_league(pg_temp.fxid('a'), 'Hijacked') $$, '42501', null, 'cannot rename another league');
select throws_ok($$ select remove_member(pg_temp.fxid('a_mem')) $$, '42501', null, 'cannot remove another league''s member');
select throws_ok($$ select set_member_role(pg_temp.fxid('a_mem'), 'commissioner') $$, '42501', null, 'cannot change roles in another league');
select throws_ok($$ select rename_member(pg_temp.fxid('a_mem'), 'X') $$, '42501', null, 'cannot rename another league''s member');
select throws_ok($$ select revoke_invite(pg_temp.fxid('inv_exp_id')) $$, '42501', null, 'cannot revoke another league''s invite');
select throws_ok($$ select create_league_season(pg_temp.fxid('a'), pg_temp.fxid('season')) $$, '42501', null, 'cannot add a season to another league');

select pg_temp.login(5);
select is((select count(*)::int from leagues), 0, 'outsider sees no leagues');
select is((select count(*)::int from picks), 0, 'outsider sees no picks');
select is((select count(*)::int from standings), 0, 'outsider sees no standings');

select pg_temp.login(1);
select is((select count(*)::int from picks), 0, 'site admin does not read league picks');
select ok((select count(*) from admin_list_leagues()) >= 2, 'site admin sees the league overview');

-- Membership changes -----------------------------------------------------------

select pg_temp.login(2);
select throws_ok($$ select set_member_role(pg_temp.fxid('a_comm'), 'member') $$, '22023', null, 'last commissioner cannot step down');
select throws_ok($$ select remove_member(pg_temp.fxid('a_comm')) $$, '22023', null, 'last commissioner cannot leave');
select lives_ok($$ select remove_member(pg_temp.fxid('a_mem')) $$, 'commissioner removes a member');

select pg_temp.login(3);
select is((select count(*)::int from leagues), 0, 'removed member loses access');
select is((select count(*)::int from picks), 0, 'removed member cannot read picks');

-- No direct writes ---------------------------------------------------------------

select pg_temp.login(2);
select throws_ok($$ insert into leagues (name) values ('Direct') $$, '42501', null, 'no direct league inserts');
select throws_ok($$ update members set role = 'commissioner' $$, '42501', null, 'no direct member updates');
select throws_ok($$ delete from picks $$, '42501', null, 'no direct pick deletes');
select throws_ok($$ insert into point_adjustments (league_id, league_season_id, member_id, points, reason)
  values (pg_temp.fxid('a'), pg_temp.fxid('a_season'), pg_temp.fxid('a_comm'), 100, 'x') $$, '42501', null, 'no direct adjustments');
select throws_ok($$ select * from notifications $$, '42501', null, 'notification outbox is private');
select throws_ok($$ select * from race_provider_ids $$, '42501', null, 'provider mappings are private');
select throws_ok($$ select private.log_action(pg_temp.fxid('a'), 'forged') $$, '42501', null, 'internal helpers are not callable');
select is((update_profile('Renamed')).display_name, 'Renamed', 'users can rename themselves');

select pg_temp.logout();
select is(
  (select coalesce(array_agg(c.relname::text), '{}') from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'p')
     and (has_table_privilege('authenticated', c.oid, 'insert, update, delete, truncate')
       or has_any_column_privilege('authenticated', c.oid, 'insert, update')
       or has_table_privilege('anon', c.oid, 'select, insert, update, delete, truncate'))),
  '{}'::text[], 'browsers have no direct write access and anon has none');
select is(
  (select coalesce(array_agg(c.relname::text), '{}') from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and not c.relrowsecurity),
  '{}'::text[], 'every table has row-level security');
select is(
  (select coalesce(array_agg(p.proname::text), '{}') from pg_proc p
   where p.pronamespace = 'public'::regnamespace and has_function_privilege('anon', p.oid, 'execute')),
  '{}'::text[], 'anon cannot call functions');

set local role anon;
select throws_ok($$ select * from public.leagues $$, '42501', null, 'anon cannot read leagues');
select throws_ok($$ select public.accept_invite('x') $$, '42501', null, 'anon cannot accept invites');
reset role;

select * from finish();
rollback;
