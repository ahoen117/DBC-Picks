begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;
select no_plan();

create function pg_temp.uid(n int) returns uuid language sql immutable as $$
  select ('30000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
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
create function pg_temp.race(ext text) returns uuid language sql stable as $$
  select race_id from public.race_provider_ids where provider = 'blacktop' and external_id = ext
$$;
create function pg_temp.drivers(prefix text, n int) returns jsonb language sql as $$
  select jsonb_agg(jsonb_build_object('external_id', prefix || i, 'full_name', 'Racer Number' || i, 'car_number', i::text))
  from generate_series(1, n) i
$$;
create function pg_temp.results(prefix text, n int) returns jsonb language sql as $$
  select jsonb_agg(jsonb_build_object('external_id', prefix || i, 'full_name', 'Racer Number' || i, 'finish_position', i))
  from generate_series(1, n) i
$$;
create function pg_temp.mails(k text) returns int language sql stable as $$
  select count(*)::int from public.notifications where kind = k
$$;
grant execute on all functions in schema pg_temp to authenticated;

insert into auth.users (id, email, aud, role)
select pg_temp.uid(n), 'a' || n || '@example.test', 'authenticated', 'authenticated' from generate_series(1, 3) n;
update profiles set is_site_admin = true where id = pg_temp.uid(3);

-- Email preferences -------------------------------------------------------------
select pg_temp.login(1);
select is((select count(*)::int from email_preferences), 1, 'users see only their own preferences');
select ok((select turn_expiring and skipped and lock_reminder and results from email_preferences), 'preferences default to on');
select is((set_email_preferences(false, true, true, false)).results, false, 'users set their preferences');
select throws_ok($$ update email_preferences set results = true $$, '42501', null, 'preferences change only through the function');
select throws_ok($$ select sync_schedule('blacktop', 2095, '[]') $$, '42501', null, 'users cannot run the sync');
select pg_temp.logout();
select ok((select results from email_preferences where user_id = pg_temp.uid(2)), 'other users keep their preferences');

-- Schedule ------------------------------------------------------------------------
select pg_temp.at('2095-02-01 00:00Z');
select is((sync_schedule('blacktop', 2095, '[
  {"external_id":"b1","name":"Clash","kind":"clash","race_date":"2095-02-10","starts_at":"2095-02-10T20:00Z"},
  {"external_id":"b2","name":"Daytona 500","kind":"points","race_date":"2095-02-15","starts_at":"2095-02-15T19:00Z","metadata":{"session_id":"s2"}},
  {"external_id":"b3","name":"Atlanta","kind":"points","race_date":"2095-02-22","starts_at":"2095-02-22T19:00Z"}
]') ->> 'created'), '3', 'schedule sync creates races');
select is((select round_number from races where id = pg_temp.race('b3')), 2, 'points races get round numbers');
select is((select round_number from races where id = pg_temp.race('b1')), null, 'exhibitions have no round');

select is((sync_schedule('espn', 2095, '[
  {"external_id":"e1","name":"ESPN Clash","kind":"clash","race_date":"2095-02-10"},
  {"external_id":"e2","name":"ESPN Daytona","kind":"points","race_date":"2095-02-15"},
  {"external_id":"e3","name":"ESPN Atlanta","kind":"points","race_date":"2095-02-22"}
]') ->> 'created'), '0', 'a second provider maps onto the same races');
select is((select starts_at from races where id = pg_temp.race('b2')), '2095-02-15 19:00Z'::timestamptz, 'a known start time is kept');
select is((select name from races where id = pg_temp.race('b2')), 'Daytona 500', 'the original name is kept');

update races set schedule_locked = true, starts_at = '2095-02-22 20:00Z' where id = pg_temp.race('b3');
select sync_schedule('blacktop', 2095, '[{"external_id":"b3","name":"Atlanta","kind":"points","race_date":"2095-02-22","starts_at":"2095-02-22T19:00Z"}]');
select is((select starts_at from races where id = pg_temp.race('b3')), '2095-02-22 20:00Z'::timestamptz, 'locked schedules are left alone');
update races set schedule_locked = false where id = pg_temp.race('b3');

select sync_race_status(pg_temp.race('b2'), '2095-02-16 19:00Z', 'scheduled');
select is((select status from races where id = pg_temp.race('b2')), 'postponed', 'a later start is a postponement');
select is((select race_date from races where id = pg_temp.race('b2')), '2095-02-16'::date, 'a postponement moves the date');

-- Roster ----------------------------------------------------------------------------
select is((sync_roster('blacktop', 2095, pg_temp.drivers('d', 32)) ->> 'drivers'), '32', 'roster sync adds drivers');
select is((select count(*)::int from race_entries where race_id = pg_temp.race('b2')), 32, 'upcoming races get entries');
update race_entries set is_eligible = false, source = 'admin'
where race_id = pg_temp.race('b2') and driver_id = (select driver_id from driver_provider_ids where provider = 'blacktop' and external_id = 'd32');
select sync_roster('blacktop', 2095, pg_temp.drivers('d', 31));
select is((select count(*)::int from race_entries where race_id = pg_temp.race('b2') and source = 'admin'), 1, 'admin entries survive sync');
select is((select count(*)::int from race_entries where race_id = pg_temp.race('b3')), 31, 'dropped drivers leave the entries');
select sync_roster('espn', 2095, pg_temp.drivers('x', 31));
select is((select count(*)::int from drivers where full_name like 'Racer Number%'), 32, 'drivers match across providers');

select pg_temp.login(3);
select admin_upsert_driver('Manual Rookie');
select admin_upsert_driver('Racer Number1', (select id from drivers where full_name = 'Racer Number1'), p_car_number => '77', p_is_active => false);
select pg_temp.logout();
select sync_roster('blacktop', 2095, pg_temp.drivers('d', 31));
select ok(exists (select 1 from race_entries e join drivers d on d.id = e.driver_id where e.race_id = pg_temp.race('b3') and d.full_name = 'Manual Rookie'),
  'a driver added by an admin joins upcoming races');
select ok(not exists (select 1 from race_entries e join drivers d on d.id = e.driver_id where e.race_id = pg_temp.race('b3') and d.full_name = 'Racer Number1'),
  'a driver retired by an admin stays off');
select is((select car_number from drivers where full_name = 'Racer Number1'), '77', 'admin edits to a driver survive sync');

-- League and emails -------------------------------------------------------------------
insert into leagues (id, name) values (pg_temp.uid(50), 'Auto');
insert into members (id, league_id, user_id, display_name, role) values
  (pg_temp.uid(11), pg_temp.uid(50), pg_temp.uid(1), 'One', 'commissioner'),
  (pg_temp.uid(12), pg_temp.uid(50), pg_temp.uid(2), 'Two', 'member');
select pg_temp.at('2095-02-12 00:00Z');
select private.create_league_season(pg_temp.uid(50), (select id from seasons where year = 2095));
update league_season_members set initial_pick_order = case when member_id = pg_temp.uid(11) then 1 else 2 end where league_id = pg_temp.uid(50);
create temp table lr as select id from league_races where league_id = pg_temp.uid(50) and race_id = pg_temp.race('b2');

select private.automation_tick();
select private.automation_tick();
select is(pg_temp.mails('turn_started'), 1, 'the active player gets one turn email');
select is((select count(*)::int from job_runs where job_name = 'engine_tick' and status = 'succeeded'), 1, 'only the latest tick success is kept');

select pg_temp.at('2095-02-12 10:30Z');
select private.automation_tick();
select is(pg_temp.mails('turn_expiring'), 0, 'a turned-off reminder is not queued');

select pg_temp.at('2095-02-12 12:00Z');
select private.automation_tick();
select is(pg_temp.mails('skipped'), 1, 'a skipped player is told');
select is(pg_temp.mails('turn_started'), 2, 'the next player gets a turn email');

select pg_temp.at('2095-02-12 22:30Z');
select private.automation_tick();
select is(pg_temp.mails('turn_expiring'), 1, 'a reminder goes out before a turn expires');

create temp table claimed as select * from claim_notifications(50);
select is((select count(*)::int from claimed where kind = 'turn_started'), 1, 'stale turn emails are dropped');
select is((select email from claimed where kind = 'skipped'), 'a1@example.test', 'claimed emails carry the address');
select finish_notification((select id from claimed where kind = 'skipped'));
select finish_notification((select id from claimed where kind = 'turn_started'), 'down');
select is((select status from notifications where id = (select id from claimed where kind = 'skipped')), 'sent', 'sent emails are marked');
select is((select status from notifications where id = (select id from claimed where kind = 'turn_started')), 'pending', 'failed emails retry');

select pg_temp.at('2095-02-16 17:00Z');
select private.automation_tick();
select is(pg_temp.mails('lock_reminder'), 2, 'players without picks are reminded before lock');

-- Results ------------------------------------------------------------------------------
select pg_temp.at('2095-02-16 19:30Z');
select private.automation_tick();
select is((select count(*)::int from races_awaiting_results('pending') where race_id = pg_temp.race('b2')), 1, 'a started race awaits results');
select pg_temp.at('2095-02-17 06:00Z');
select private.automation_tick();
select private.automation_tick();
select is(pg_temp.mails('late_results'), 1, 'site admins hear once about late results');

select is((sync_results(pg_temp.race('b2'), 'blacktop', 'b2', pg_temp.results('d', 30)) ->> 'scored'), '1', 'synced results score leagues');
select is((select count(*)::int from races_awaiting_results('pending') where race_id = pg_temp.race('b2')), 0, 'final races stop polling');
select is((select provider_ids -> 'blacktop' -> 'metadata' ->> 'results' from races_awaiting_results('recheck') where race_id = pg_temp.race('b2')),
  'true', 'recent results are rechecked with the same provider');
select private.automation_tick();
select is(pg_temp.mails('results'), 1, 'results emails respect preferences');

-- Job health -----------------------------------------------------------------------------
select finish_job_run(start_job_run('schedule_sync'), null, 'provider down');
select finish_job_run(start_job_run('schedule_sync'), null, 'provider down');
select is(pg_temp.mails('job_failed'), 1, 'repeated failures send one alert');
select pg_temp.login(1);
select is((select count(*)::int from job_health), 0, 'players cannot see job health');
select pg_temp.login(3);
select is((select last_error from job_health where job_name = 'schedule_sync'), 'provider down', 'site admins see job health');
select pg_temp.logout();

select is(private.invoke_function('race-sync', 'results_sync'), null, 'functions are not called without Vault secrets');
select is((select count(*)::int from cron.job where jobname like 'dbc-%'), 4, 'jobs are scheduled');

select * from finish();
rollback;
