-- Email preferences and the notification outbox.

create table public.email_preferences (
  user_id uuid primary key references auth.users (id) on delete cascade,
  turn_expiring boolean not null default true,
  skipped boolean not null default true,
  lock_reminder boolean not null default true,
  results boolean not null default true
);
alter table public.email_preferences enable row level security;
revoke all on public.email_preferences from anon, authenticated;
grant all on public.email_preferences to service_role;
grant select on public.email_preferences to authenticated;
create policy "own email preferences" on public.email_preferences for select to authenticated
  using (user_id = (select auth.uid()));

create function private.create_email_preferences() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.email_preferences (user_id) values (new.id) on conflict (user_id) do nothing;
  return new;
end;
$$;
create trigger profiles_email_preferences after insert on public.profiles
  for each row execute function private.create_email_preferences();
insert into public.email_preferences (user_id) select p.id from public.profiles p on conflict do nothing;

-- Sets the caller's optional emails. Null keeps the current value.
create function public.set_email_preferences(
  p_turn_expiring boolean, p_skipped boolean, p_lock_reminder boolean, p_results boolean
) returns public.email_preferences
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_user();
  v_row public.email_preferences;
begin
  insert into public.email_preferences as e (user_id, turn_expiring, skipped, lock_reminder, results)
  values (v_uid, coalesce(p_turn_expiring, true), coalesce(p_skipped, true), coalesce(p_lock_reminder, true), coalesce(p_results, true))
  on conflict (user_id) do update set
    turn_expiring = coalesce(p_turn_expiring, e.turn_expiring),
    skipped = coalesce(p_skipped, e.skipped),
    lock_reminder = coalesce(p_lock_reminder, e.lock_reminder),
    results = coalesce(p_results, e.results)
  returning * into v_row;
  return v_row;
end;
$$;

revoke all on function public.set_email_preferences(boolean, boolean, boolean, boolean) from public, anon;
grant execute on function public.set_email_preferences(boolean, boolean, boolean, boolean) to authenticated, service_role;

alter table public.notifications add column claimed_at timestamptz;

create function private.email_enabled(p_user_id uuid, p_kind text) returns boolean
language sql stable set search_path = '' as $$
  select coalesce((
    select case p_kind
      when 'turn_expiring' then e.turn_expiring
      when 'skipped' then e.skipped
      when 'lock_reminder' then e.lock_reminder
      when 'results' then e.results
      else true end
    from public.email_preferences e where e.user_id = p_user_id
  ), true);
$$;

-- Queues player emails for the current state of every active league.
create function private.enqueue_notifications() returns integer
language plpgsql set search_path = '' as $$
declare
  v_now timestamptz := private.game_now();
  v_total integer := 0;
  v_n integer;
begin
  -- Your turn, and a reminder before it expires.
  insert into public.notifications (user_id, league_id, kind, dedupe_key, payload)
  select m.user_id, lr.league_id, k.kind,
    k.kind || ':' || lr.id || ':' || m.id || ':' || extract(epoch from t.started_at)::bigint,
    jsonb_build_object('league_id', lr.league_id, 'league_name', l.name, 'league_race_id', lr.id,
      'member_id', m.id, 'race_name', r.name, 'expires_at', t.expires_at, 'started_at', t.started_at)
  from public.draft_turns t
  join public.league_races lr on lr.id = t.league_race_id and lr.status = 'drafting'
  join public.league_seasons ls on ls.id = lr.league_season_id and ls.status = 'active'
  join public.leagues l on l.id = lr.league_id and l.archived_at is null
  join public.races r on r.id = lr.race_id
  join public.members m on m.id = t.member_id and m.status = 'active' and m.user_id is not null
  cross join (values ('turn_started'), ('turn_expiring')) k(kind)
  where t.status = 'active' and t.expires_at > v_now
    and (k.kind = 'turn_started' or (
      t.expires_at - t.started_at >= interval '20 minutes'
      and v_now >= t.expires_at - least(interval '2 hours', (t.expires_at - t.started_at) / 4)))
    and private.email_enabled(m.user_id, k.kind)
  on conflict (dedupe_key) do nothing;
  get diagnostics v_n = row_count; v_total := v_total + v_n;

  insert into public.notifications (user_id, league_id, kind, dedupe_key, payload)
  select m.user_id, lr.league_id, 'skipped',
    'skipped:' || lr.id || ':' || m.id || ':' || extract(epoch from coalesce(t.skipped_at, lr.opened_at))::bigint,
    jsonb_build_object('league_id', lr.league_id, 'league_name', l.name, 'league_race_id', lr.id,
      'member_id', m.id, 'race_name', r.name, 'locks_at', coalesce(lr.locks_at_override, r.starts_at))
  from public.draft_turns t
  join public.league_races lr on lr.id = t.league_race_id and lr.status = 'drafting'
  join public.league_seasons ls on ls.id = lr.league_season_id and ls.status = 'active'
  join public.leagues l on l.id = lr.league_id and l.archived_at is null
  join public.races r on r.id = lr.race_id
  join public.members m on m.id = t.member_id and m.status = 'active' and m.user_id is not null
  where t.status = 'skipped' and private.email_enabled(m.user_id, 'skipped')
  on conflict (dedupe_key) do nothing;
  get diagnostics v_n = row_count; v_total := v_total + v_n;

  -- Three hours before lock, remind anyone who still has no pick.
  insert into public.notifications (user_id, league_id, kind, dedupe_key, payload)
  select m.user_id, lr.league_id, 'lock_reminder',
    'lock_reminder:' || lr.id || ':' || m.id || ':' || extract(epoch from coalesce(lr.locks_at_override, r.starts_at))::bigint,
    jsonb_build_object('league_id', lr.league_id, 'league_name', l.name, 'league_race_id', lr.id,
      'member_id', m.id, 'race_name', r.name, 'locks_at', coalesce(lr.locks_at_override, r.starts_at))
  from public.league_races lr
  join public.league_seasons ls on ls.id = lr.league_season_id and ls.status = 'active'
  join public.leagues l on l.id = lr.league_id and l.archived_at is null
  join public.races r on r.id = lr.race_id
  join public.draft_turns t on t.league_race_id = lr.id and t.status in ('active', 'skipped', 'waiting')
  join public.members m on m.id = t.member_id and m.status = 'active' and m.user_id is not null
  where lr.status = 'drafting'
    and coalesce(lr.locks_at_override, r.starts_at) > v_now
    and coalesce(lr.locks_at_override, r.starts_at) <= v_now + interval '3 hours'
    and private.email_enabled(m.user_id, 'lock_reminder')
  on conflict (dedupe_key) do nothing;
  get diagnostics v_n = row_count; v_total := v_total + v_n;

  -- Results, once per player per race.
  insert into public.notifications (user_id, league_id, kind, dedupe_key, payload)
  select m.user_id, lr.league_id, 'results', 'results:' || lr.id || ':' || m.id,
    jsonb_build_object('league_id', lr.league_id, 'league_name', l.name, 'league_race_id', lr.id,
      'member_id', m.id, 'race_name', r.name, 'driver_name', d.full_name, 'finish_position', s.finish_position,
      'outcome', s.outcome, 'points', s.points)
  from public.league_races lr
  join public.league_seasons ls on ls.id = lr.league_season_id and ls.status = 'active'
  join public.leagues l on l.id = lr.league_id and l.archived_at is null
  join public.races r on r.id = lr.race_id
  join public.scores s on s.league_race_id = lr.id
  join public.members m on m.id = s.member_id and m.status = 'active' and m.user_id is not null
  left join public.drivers d on d.id = s.driver_id
  where lr.status = 'scored' and lr.scored_at > v_now - interval '1 day'
    and private.email_enabled(m.user_id, 'results')
  on conflict (dedupe_key) do nothing;
  get diagnostics v_n = row_count; v_total := v_total + v_n;

  return v_total;
end;
$$;

create function private.notify_admins(p_kind text, p_key text, p_payload jsonb) returns void
language sql set search_path = '' as $$
  insert into public.notifications (user_id, kind, dedupe_key, payload)
  select p.id, p_kind, p_kind || ':' || p_key || ':' || p.id, p_payload
  from public.profiles p where p.is_site_admin
  on conflict (dedupe_key) do nothing;
$$;

-- Whether a queued email still makes sense to send.
create function private.notification_is_current(p_n public.notifications) returns boolean
language plpgsql stable set search_path = '' as $$
declare
  v_lr uuid := (p_n.payload ->> 'league_race_id')::uuid;
  v_member uuid := (p_n.payload ->> 'member_id')::uuid;
  v_status text;
  v_turn public.draft_turns;
begin
  if not private.email_enabled(p_n.user_id, p_n.kind) then
    return false;
  end if;
  if v_lr is null then
    return true;
  end if;
  if not exists (select 1 from public.members m where m.id = v_member and m.user_id = p_n.user_id and m.status = 'active') then
    return false;
  end if;
  select lr.status into v_status from public.league_races lr where lr.id = v_lr;
  select * into v_turn from public.draft_turns t where t.league_race_id = v_lr and t.member_id = v_member;
  return coalesce(case p_n.kind
    when 'turn_started' then v_status = 'drafting' and v_turn.status = 'active'
      and v_turn.started_at = (p_n.payload ->> 'started_at')::timestamptz
    when 'turn_expiring' then v_status = 'drafting' and v_turn.status = 'active'
      and v_turn.started_at = (p_n.payload ->> 'started_at')::timestamptz
    when 'skipped' then v_status = 'drafting' and v_turn.status = 'skipped'
    when 'lock_reminder' then v_status = 'drafting' and v_turn.status in ('active', 'skipped', 'waiting')
    when 'results' then v_status = 'scored'
    else true end, false);
end;
$$;

-- Claims a batch of emails to send. Stale ones are marked skipped.
create function public.claim_notifications(p_limit integer default 50)
returns table (id uuid, kind text, email text, display_name text, payload jsonb, attempts integer)
language plpgsql security definer set search_path = '' as $$
declare
  v_n public.notifications;
  v_email text;
  v_count integer := 0;
begin
  -- Recover emails left behind by a sender that stopped.
  update public.notifications n set status = case when n.attempts >= 5 then 'failed' else 'pending' end, claimed_at = null
  where n.status = 'sending' and n.claimed_at < now() - interval '10 minutes';

  for v_n in
    select * from public.notifications n
    where n.status = 'pending' and n.send_after <= now()
    order by n.send_after, n.created_at
    for update skip locked
  loop
    exit when v_count >= p_limit;
    select u.email::text into v_email from auth.users u where u.id = v_n.user_id;
    if v_email is null or v_n.created_at < now() - interval '1 day' or not private.notification_is_current(v_n) then
      update public.notifications n set status = 'skipped' where n.id = v_n.id;
      continue;
    end if;
    update public.notifications n set status = 'sending', attempts = n.attempts + 1, claimed_at = now()
    where n.id = v_n.id returning * into v_n;
    v_count := v_count + 1;
    id := v_n.id; kind := v_n.kind; email := v_email; payload := v_n.payload; attempts := v_n.attempts;
    select p.display_name into display_name from public.profiles p where p.id = v_n.user_id;
    return next;
  end loop;
end;
$$;

create function public.finish_notification(p_id uuid, p_error text default null) returns void
language sql security definer set search_path = '' as $$
  update public.notifications n set
    status = case when p_error is null then 'sent' when n.attempts >= 5 then 'failed' else 'pending' end,
    sent_at = case when p_error is null then now() end,
    last_error = p_error,
    send_after = case when p_error is null then n.send_after else now() + make_interval(mins => power(2, n.attempts)::integer) end,
    claimed_at = null
  where n.id = p_id and n.status = 'sending';
$$;
