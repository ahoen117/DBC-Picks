-- Scheduled jobs, job health, and failure alerts.

create function public.start_job_run(p_job_name text, p_details jsonb default '{}'::jsonb) returns bigint
language sql security definer set search_path = '' as $$
  insert into public.job_runs (job_name, details) values (p_job_name, coalesce(p_details, '{}'::jsonb)) returning id;
$$;

-- Finishes a run. A failure alerts site admins at most once every six hours per job.
create function public.finish_job_run(p_id bigint, p_details jsonb default null, p_error text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_run public.job_runs;
begin
  update public.job_runs j set
    status = case when p_error is null then 'succeeded' else 'failed' end,
    finished_at = clock_timestamp(),
    details = j.details || coalesce(p_details, '{}'::jsonb),
    error = left(p_error, 2000)
  where j.id = p_id and j.status = 'running'
  returning * into v_run;
  if not found then
    return;
  end if;

  if p_error is not null then
    perform private.notify_admins('job_failed',
      v_run.job_name || ':' || (extract(epoch from now())::bigint / 21600),
      jsonb_build_object('job_name', v_run.job_name, 'error', v_run.error, 'run_id', v_run.id));
  elsif v_run.job_name in ('engine_tick', 'send_emails') then
    -- Frequent jobs keep only their latest success.
    delete from public.job_runs j where j.job_name = v_run.job_name and j.status = 'succeeded' and j.id < v_run.id;
  end if;
end;
$$;

-- Latest run of each job, for site admins.
create view public.job_health with (security_invoker = true) as
select distinct on (j.job_name)
  j.job_name::text as job_name,
  j.started_at::timestamptz as last_run_at,
  j.status::text as last_status,
  j.error::text as last_error
from public.job_runs j
where (select private.is_site_admin())
order by j.job_name, j.started_at desc, j.id desc;

revoke all on public.job_health from anon, authenticated;
grant select on public.job_health to authenticated, service_role;

-- Calls an Edge Function with the URL and secret stored in Vault.
create function private.invoke_function(p_function text, p_job_name text, p_body jsonb default '{}'::jsonb) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_url text;
  v_secret text;
  v_run bigint;
begin
  select s.decrypted_secret into v_url from vault.decrypted_secrets s where s.name = 'functions_url';
  select s.decrypted_secret into v_secret from vault.decrypted_secrets s where s.name = 'cron_secret';
  if v_url is null or v_secret is null then
    return null;
  end if;
  if exists (select 1 from public.job_runs j where j.job_name = p_job_name and j.status = 'running') then
    return null;
  end if;
  v_run := public.start_job_run(p_job_name, jsonb_build_object('function', p_function));
  perform net.http_post(
    url := rtrim(v_url, '/') || '/' || p_function,
    body := coalesce(p_body, '{}'::jsonb) || jsonb_build_object('job_run_id', v_run),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secret),
    timeout_milliseconds := 150000
  );
  return v_run;
end;
$$;

-- Every minute: advance drafts, queue emails, and check for late results.
create function private.automation_tick() returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_run bigint := public.start_job_run('engine_tick');
  v_result jsonb;
  v_queued integer;
  v_race record;
  v_now timestamptz := private.game_now();
  v_stale bigint;
begin
  for v_stale in select j.id from public.job_runs j where j.status = 'running' and j.started_at < now() - interval '15 minutes' loop
    perform public.finish_job_run(v_stale, null, 'The job did not finish within 15 minutes');
  end loop;

  begin
    v_result := public.engine_tick();
    v_queued := private.enqueue_notifications();

    for v_race in
      select r.id, r.name, r.starts_at from public.races r
      where r.results_finalized_at is null and r.status <> 'cancelled'
        and coalesce(r.starts_at, (r.race_date + time '12:00') at time zone 'America/New_York') < v_now - interval '10 hours'
        and exists (
          select 1 from public.league_races lr join public.league_seasons ls on ls.id = lr.league_season_id
          where lr.race_id = r.id and lr.is_enabled and ls.status = 'active' and lr.status in ('drafting', 'locked'))
    loop
      perform private.notify_admins('late_results', v_race.id::text,
        jsonb_build_object('race_id', v_race.id, 'race_name', v_race.name, 'starts_at', v_race.starts_at));
    end loop;
  exception when others then
    perform public.finish_job_run(v_run, null, sqlerrm);
    return;
  end;

  perform public.finish_job_run(v_run, v_result || jsonb_build_object('queued_emails', v_queued),
    case when jsonb_array_length(v_result -> 'errors') > 0 then (v_result -> 'errors')::text end);

  if exists (select 1 from public.notifications n where n.status = 'pending' and n.send_after <= now())
     or exists (select 1 from public.notifications n where n.status = 'sending' and n.claimed_at < now() - interval '10 minutes') then
    perform private.invoke_function('send-emails', 'send_emails');
  end if;
end;
$$;

create function private.dispatch_results_sync() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.races_awaiting_results('pending')) then
    perform private.invoke_function('race-sync', 'results_sync', '{"mode": "results"}');
  end if;
end;
$$;

create function private.prune_automation() returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.job_runs j where j.started_at < now() - interval '30 days';
  delete from public.notifications n where n.status in ('sent', 'skipped', 'failed') and n.created_at < now() - interval '60 days';
  delete from cron.job_run_details d where d.end_time < now() - interval '7 days';
end;
$$;

do $$
declare
  f regprocedure;
begin
  for f in
    select p.oid::regprocedure from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname in (
      'sync_schedule', 'sync_roster', 'races_awaiting_results', 'sync_results', 'sync_race_status',
      'claim_notifications', 'finish_notification', 'start_job_run', 'finish_job_run'
    )
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;

select cron.schedule('dbc-engine-tick', '* * * * *', 'select private.automation_tick()');
select cron.schedule('dbc-schedule-sync', '0 10 * * *', $$select private.invoke_function('race-sync', 'schedule_sync', '{"mode": "schedule"}')$$);
select cron.schedule('dbc-results-sync', '*/15 * * * *', 'select private.dispatch_results_sync()');
select cron.schedule('dbc-prune', '30 9 * * *', 'select private.prune_automation()');
