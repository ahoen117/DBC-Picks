-- Two skipped players try for the same driver at the same time. Only the first one saved wins.
-- Fixtures are committed through a separate connection and removed at the end.
begin;
create extension if not exists pgtap with schema extensions;
create extension if not exists dblink with schema extensions;
set search_path = public, extensions;
select plan(4);

create temp table conn as
select format('host=%s port=%s dbname=%s user=postgres password=postgres',
  coalesce(host(inet_server_addr()), '127.0.0.1'), coalesce(inet_server_port(), current_setting('port')::int), current_database()) as s;

select dblink_connect('setup', s) from conn;
select dblink_connect('one', s) from conn;
select dblink_connect('two', s) from conn;

create temp table cleanup (q text);
insert into cleanup values ($q$
  delete from public.leagues where id = '20000000-0000-4000-8000-000000000060';
  delete from public.seasons where id = '20000000-0000-4000-8000-000000000050';
  delete from public.drivers where id = '20000000-0000-4000-8000-000000000201';
  delete from auth.users where id in ('20000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000003');
$q$);
select dblink_exec('setup', q) from cleanup;

select dblink_exec('setup', $q$do $body$ begin
  insert into auth.users (id, email, aud, role)
  select ('20000000-0000-4000-8000-00000000000' || n)::uuid, 'c' || n || '@example.test', 'authenticated', 'authenticated'
  from generate_series(1, 3) n;
  insert into public.seasons (id, year, name) values ('20000000-0000-4000-8000-000000000050', 2097, 'Concurrency');
  insert into public.races (id, season_id, name, sequence, race_date, starts_at)
  values ('20000000-0000-4000-8000-000000000101', '20000000-0000-4000-8000-000000000050', 'C1', 1, '2097-01-10', '2097-01-10 18:00Z');
  insert into public.drivers (id, full_name) values ('20000000-0000-4000-8000-000000000201', 'Contested Driver');
  insert into public.race_entries (race_id, driver_id) values ('20000000-0000-4000-8000-000000000101', '20000000-0000-4000-8000-000000000201');
  insert into public.leagues (id, name) values ('20000000-0000-4000-8000-000000000060', 'Concurrency');
  insert into public.members (id, league_id, user_id, display_name)
  select ('20000000-0000-4000-8000-00000000001' || n)::uuid, '20000000-0000-4000-8000-000000000060',
    ('20000000-0000-4000-8000-00000000000' || n)::uuid, 'C' || n from generate_series(1, 3) n;
  perform private.use_clock('2097-01-01 00:00Z');
  perform private.create_league_season('20000000-0000-4000-8000-000000000060', '20000000-0000-4000-8000-000000000050');
  update public.league_season_members set initial_pick_order = right(member_id::text, 1)::int
  where league_id = '20000000-0000-4000-8000-000000000060';
  perform private.try_open_next((select id from public.league_seasons where league_id = '20000000-0000-4000-8000-000000000060'));
  perform private.use_clock('2097-01-02 01:00Z');
  perform private.advance_draft((select id from public.league_races where league_id = '20000000-0000-4000-8000-000000000060'));
end $body$;$q$);

create temp table target as
select id from dblink('setup', $$select id from public.league_races where league_id = '20000000-0000-4000-8000-000000000060'$$) as t(id uuid);

select is(
  (select n from dblink('setup', $$select count(*)::int from public.draft_turns where league_id = '20000000-0000-4000-8000-000000000060' and status = 'skipped'$$) as t(n int)),
  2, 'two players were skipped');

create function pg_temp.begin_as(c text, n int) returns void language plpgsql as $$
begin
  perform dblink_exec(c, format($f$
    begin;
    set local dbc.now = '2097-01-02 01:00Z';
    set local request.jwt.claims = '{"sub":"20000000-0000-4000-8000-00000000000%s","role":"authenticated"}';
    set local role authenticated;
  $f$, n));
end;
$$;

select pg_temp.begin_as('one', 1);
select pg_temp.begin_as('two', 2);

select dblink_send_query('one', format($$select (public.submit_pick('%s', '20000000-0000-4000-8000-000000000201')).id$$, id)) from target;
select * from dblink_get_result('one') as t(id uuid);
select * from dblink_get_result('one') as t(id uuid);

select dblink_send_query('two', format($$select (public.submit_pick('%s', '20000000-0000-4000-8000-000000000201')).id$$, id)) from target;
select pg_sleep(0.5);
select is(dblink_is_busy('two'), 1, 'the second pick waits for the first');

select dblink_exec('one', 'commit');
select * from dblink_get_result('two', false) as t(id uuid);
select matches(dblink_error_message('two'), 'Another player already picked that driver', 'the second pick is rejected');
select * from dblink_get_result('two', false) as t(id uuid);
select dblink_exec('two', 'rollback');

select is(
  (select m from dblink('setup', $$select member_id from public.picks where league_id = '20000000-0000-4000-8000-000000000060'$$) as t(m uuid)),
  '20000000-0000-4000-8000-000000000011'::uuid, 'the first pick saved wins');

select dblink_exec('setup', q) from cleanup;
select dblink_disconnect('one');
select dblink_disconnect('two');
select dblink_disconnect('setup');
select * from finish();
rollback;
