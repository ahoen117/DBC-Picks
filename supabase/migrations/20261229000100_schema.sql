-- Data model for the multi-league picks game.
-- Browsers read through row-level security and write only through functions in later migrations.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to authenticated, service_role;

-- New objects are closed to browsers until a migration grants access.
alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on functions from anon, authenticated;
alter default privileges for role postgres revoke execute on functions from public;

-- ---------------------------------------------------------------------------
-- Accounts
-- ---------------------------------------------------------------------------

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 60),
  is_site_admin boolean not null default false,
  can_create_leagues boolean not null default false,
  -- Email kinds the user turned off, e.g. {"turn_expiring": false}. Missing keys mean on.
  email_preferences jsonb not null default '{}'::jsonb check (jsonb_typeof(email_preferences) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Shared race data
-- ---------------------------------------------------------------------------

create table public.seasons (
  id uuid primary key default gen_random_uuid(),
  year integer not null unique check (year between 1949 and 2200),
  name text not null,
  created_at timestamptz not null default now()
);

create table public.races (
  id uuid primary key default gen_random_uuid(),
  season_id uuid not null references public.seasons (id) on delete cascade,
  name text not null,
  track text,
  -- Order within the season, including exhibitions.
  sequence integer not null check (sequence > 0),
  -- Championship round; null for exhibitions.
  round_number integer check (round_number > 0),
  kind text not null default 'points'
    check (kind in ('points', 'all_star', 'all_star_open', 'clash', 'duel', 'exhibition')),
  is_playoff boolean not null default false,
  race_date date not null,
  -- Null until a start time is announced. Picks lock here unless a league race overrides it.
  starts_at timestamptz,
  status text not null default 'scheduled'
    check (status in ('scheduled', 'in_progress', 'postponed', 'completed', 'cancelled')),
  results_finalized_at timestamptz,
  -- Bumped whenever results change, so leagues know to rescore.
  results_version integer not null default 0,
  -- When true, provider sync leaves this race's schedule alone.
  schedule_locked boolean not null default false,
  -- When true, provider sync leaves this race's results alone.
  results_locked boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, season_id),
  unique (season_id, sequence) deferrable initially deferred
);
create index races_starts_at_idx on public.races (starts_at);

create table public.drivers (
  id uuid primary key default gen_random_uuid(),
  full_name text not null check (char_length(btrim(full_name)) > 0),
  -- Short label such as the last name used in 2026.
  short_name text,
  car_number text,
  team text,
  -- Whether the driver belongs on the default roster for upcoming races.
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index drivers_full_name_idx on public.drivers (lower(full_name));

create table public.race_entries (
  race_id uuid not null references public.races (id) on delete cascade,
  driver_id uuid not null references public.drivers (id) on delete cascade,
  is_eligible boolean not null default true,
  -- 'admin' rows are manual additions or removals that sync must keep.
  source text not null default 'provider' check (source in ('provider', 'admin', 'import')),
  car_number text,
  updated_at timestamptz not null default now(),
  primary key (race_id, driver_id)
);
create index race_entries_driver_idx on public.race_entries (driver_id);

create table public.race_results (
  race_id uuid not null references public.races (id) on delete cascade,
  driver_id uuid not null references public.drivers (id) on delete restrict,
  -- Null when the driver has no classified finish.
  finish_position integer check (finish_position > 0),
  -- False when the driver did not take part, which returns the driver to the picker.
  did_race boolean not null default true,
  status text,
  car_number text,
  source text not null default 'provider' check (source in ('provider', 'manual', 'import')),
  updated_at timestamptz not null default now(),
  primary key (race_id, driver_id)
);
create index race_results_driver_idx on public.race_results (driver_id);

-- Maps provider identifiers onto internal IDs so a provider change keeps league history.
create table public.race_provider_ids (
  provider text not null,
  external_id text not null,
  race_id uuid not null references public.races (id) on delete cascade,
  -- Extra provider data, such as a session ID.
  metadata jsonb not null default '{}'::jsonb,
  primary key (provider, external_id),
  unique (provider, race_id)
);

create table public.driver_provider_ids (
  provider text not null,
  external_id text not null,
  driver_id uuid not null references public.drivers (id) on delete cascade,
  metadata jsonb not null default '{}'::jsonb,
  primary key (provider, external_id),
  unique (provider, driver_id)
);

-- ---------------------------------------------------------------------------
-- Leagues and membership
-- ---------------------------------------------------------------------------

create table public.leagues (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  created_by uuid references auth.users (id) on delete set null,
  archived_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.members (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references public.leagues (id) on delete cascade,
  -- Null for a player who has not claimed their spot yet, such as imported 2026 players.
  user_id uuid references auth.users (id) on delete set null,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 60),
  role text not null default 'member' check (role in ('commissioner', 'member')),
  -- Removed members keep their history but lose access.
  status text not null default 'active' check (status in ('active', 'removed')),
  joined_at timestamptz not null default now(),
  removed_at timestamptz,
  unique (id, league_id),
  unique (league_id, user_id)
);
create index members_user_idx on public.members (user_id) where user_id is not null;

create table public.invites (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references public.leagues (id) on delete cascade,
  token_hash text not null unique,
  role text not null default 'member' check (role in ('commissioner', 'member')),
  -- When set, accepting links the new account to this unclaimed member.
  claim_member_id uuid,
  -- When set, only an account with this email can accept.
  email text,
  max_uses integer not null default 1 check (max_uses between 1 and 100),
  use_count integer not null default 0 check (use_count >= 0),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (claim_member_id, league_id) references public.members (id, league_id) on delete cascade,
  check (claim_member_id is null or max_uses = 1)
);
create index invites_league_idx on public.invites (league_id);

-- ---------------------------------------------------------------------------
-- League seasons and rules
-- ---------------------------------------------------------------------------

create table public.league_seasons (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references public.leagues (id) on delete cascade,
  season_id uuid not null references public.seasons (id) on delete restrict,
  -- Payments will later move a season from 'setup' to 'active'.
  status text not null default 'active' check (status in ('setup', 'active', 'inactive', 'completed')),
  winner_bonus integer not null default 1 check (winner_bonus between 0 and 100),
  turn_limit_minutes integer not null default 720 check (turn_limit_minutes between 1 and 10080),
  return_driver_if_not_raced boolean not null default true,
  -- Room for future rule options without a migration.
  extra_rules jsonb not null default '{}'::jsonb check (jsonb_typeof(extra_rules) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (league_id, season_id),
  unique (id, league_id),
  unique (id, season_id)
);
create index league_seasons_season_idx on public.league_seasons (season_id);

-- Who plays in a given league season.
create table public.league_season_members (
  league_season_id uuid not null,
  league_id uuid not null,
  member_id uuid not null,
  -- Commissioner-set or randomized order for the season's first race.
  initial_pick_order integer check (initial_pick_order > 0),
  joined_at timestamptz not null default now(),
  primary key (league_season_id, member_id),
  foreign key (league_season_id, league_id) references public.league_seasons (id, league_id) on delete cascade,
  foreign key (member_id, league_id) references public.members (id, league_id) on delete cascade,
  unique (league_season_id, initial_pick_order) deferrable initially deferred
);
create index league_season_members_member_idx on public.league_season_members (member_id);
create index league_season_members_league_idx on public.league_season_members (league_id);

create table public.segments (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null,
  league_season_id uuid not null,
  name text not null check (char_length(btrim(name)) between 1 and 60),
  position integer not null check (position > 0),
  -- First race of the segment. Null on the first segment means the start of the season.
  start_race_id uuid references public.races (id) on delete restrict,
  unique (league_season_id, position) deferrable initially deferred,
  unique (id, league_season_id),
  foreign key (league_season_id, league_id) references public.league_seasons (id, league_id) on delete cascade,
  check (position = 1 or start_race_id is not null)
);
create index segments_league_idx on public.segments (league_id);

create table public.league_races (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null,
  league_season_id uuid not null,
  season_id uuid not null,
  race_id uuid not null,
  segment_id uuid not null,
  -- Whether this league plays the race.
  is_enabled boolean not null default true,
  status text not null default 'scheduled'
    check (status in ('scheduled', 'drafting', 'locked', 'scored', 'cancelled')),
  -- Earliest time the draft may open. Null lets the engine decide.
  draft_opens_at timestamptz,
  -- Overrides races.starts_at as the lock time.
  locks_at_override timestamptz,
  opened_at timestamptz,
  locked_at timestamptz,
  scored_at timestamptz,
  scored_results_version integer,
  unique (league_season_id, race_id),
  unique (id, league_id),
  unique (id, league_season_id),
  unique (id, segment_id),
  foreign key (league_season_id, league_id) references public.league_seasons (id, league_id) on delete cascade,
  foreign key (league_season_id, season_id) references public.league_seasons (id, season_id) on delete cascade,
  foreign key (race_id, season_id) references public.races (id, season_id) on delete restrict,
  foreign key (segment_id, league_season_id) references public.segments (id, league_season_id)
);
create index league_races_league_idx on public.league_races (league_id);
create index league_races_race_idx on public.league_races (race_id);
create index league_races_status_idx on public.league_races (status) where is_enabled;

create table public.draft_turns (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null,
  league_race_id uuid not null,
  member_id uuid not null,
  turn_order integer not null check (turn_order > 0),
  -- skipped: time ran out, the player may still pick until lock.
  -- missed: picks locked with no pick.
  status text not null default 'waiting'
    check (status in ('waiting', 'active', 'picked', 'skipped', 'missed')),
  started_at timestamptz,
  expires_at timestamptz,
  skipped_at timestamptz,
  completed_at timestamptz,
  unique (league_race_id, member_id),
  unique (league_race_id, turn_order) deferrable initially deferred,
  foreign key (league_race_id, league_id) references public.league_races (id, league_id) on delete cascade,
  foreign key (member_id, league_id) references public.members (id, league_id) on delete cascade
);
create unique index draft_turns_one_active_idx on public.draft_turns (league_race_id) where status = 'active';
create index draft_turns_expiry_idx on public.draft_turns (expires_at) where status = 'active';
create index draft_turns_league_idx on public.draft_turns (league_id);
create index draft_turns_member_idx on public.draft_turns (member_id);

create table public.picks (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null,
  league_season_id uuid not null,
  league_race_id uuid not null,
  segment_id uuid not null,
  member_id uuid not null,
  driver_id uuid not null references public.drivers (id) on delete restrict,
  -- True when the player got this driver back for the rest of the segment.
  driver_returned boolean not null default false,
  driver_returned_reason text,
  picked_by uuid references auth.users (id) on delete set null,
  picked_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (league_race_id, member_id),
  unique (league_race_id, driver_id),
  foreign key (league_race_id, league_id) references public.league_races (id, league_id) on delete cascade,
  foreign key (league_race_id, league_season_id) references public.league_races (id, league_season_id) on delete cascade,
  foreign key (league_race_id, segment_id) references public.league_races (id, segment_id) on update cascade on delete cascade,
  foreign key (member_id, league_id) references public.members (id, league_id) on delete cascade
);
create unique index picks_once_per_segment_idx
  on public.picks (segment_id, member_id, driver_id) where not driver_returned;
create index picks_league_idx on public.picks (league_id);
create index picks_member_idx on public.picks (member_id);
create index picks_driver_idx on public.picks (driver_id);

create table public.scores (
  league_race_id uuid not null,
  member_id uuid not null,
  league_id uuid not null,
  league_season_id uuid not null,
  driver_id uuid references public.drivers (id) on delete restrict,
  finish_position integer check (finish_position > 0),
  outcome text not null check (outcome in ('finished', 'no_pick', 'did_not_race')),
  base_points integer not null default 0,
  bonus_points integer not null default 0,
  points integer generated always as (base_points + bonus_points) stored,
  scored_at timestamptz not null default now(),
  primary key (league_race_id, member_id),
  foreign key (league_race_id, league_id) references public.league_races (id, league_id) on delete cascade,
  foreign key (league_race_id, league_season_id) references public.league_races (id, league_season_id) on delete cascade,
  foreign key (member_id, league_id) references public.members (id, league_id) on delete cascade
);
create index scores_league_season_idx on public.scores (league_season_id, member_id);
create index scores_league_idx on public.scores (league_id);
create index scores_member_idx on public.scores (member_id);

create table public.point_adjustments (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null,
  league_season_id uuid not null,
  member_id uuid not null,
  league_race_id uuid,
  points integer not null check (points <> 0),
  reason text not null check (char_length(btrim(reason)) > 0),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (league_season_id, league_id) references public.league_seasons (id, league_id) on delete cascade,
  foreign key (member_id, league_id) references public.members (id, league_id) on delete cascade,
  foreign key (league_race_id, league_season_id) references public.league_races (id, league_season_id) on delete cascade
);
create index point_adjustments_season_idx on public.point_adjustments (league_season_id, member_id);
create index point_adjustments_league_idx on public.point_adjustments (league_id);

create table public.audit_log (
  id bigint generated always as identity primary key,
  league_id uuid not null references public.leagues (id) on delete cascade,
  actor_user_id uuid references auth.users (id) on delete set null,
  action text not null,
  target_type text,
  target_id uuid,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index audit_log_league_idx on public.audit_log (league_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Automation
-- ---------------------------------------------------------------------------

create table public.job_runs (
  id bigint generated always as identity primary key,
  job_name text not null,
  status text not null default 'running' check (status in ('running', 'succeeded', 'failed')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  details jsonb not null default '{}'::jsonb,
  error text
);
create index job_runs_name_idx on public.job_runs (job_name, started_at desc);

-- Outbox of emails. dedupe_key keeps a repeated job from sending twice.
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  league_id uuid references public.leagues (id) on delete cascade,
  kind text not null,
  dedupe_key text not null unique,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'failed', 'skipped')),
  attempts integer not null default 0,
  last_error text,
  send_after timestamptz not null default now(),
  sent_at timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_pending_idx on public.notifications (send_after) where status = 'pending';
create index notifications_user_idx on public.notifications (user_id);

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------

create function private.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger profiles_touch before update on public.profiles for each row execute function private.touch_updated_at();
create trigger races_touch before update on public.races for each row execute function private.touch_updated_at();
create trigger drivers_touch before update on public.drivers for each row execute function private.touch_updated_at();
create trigger race_entries_touch before update on public.race_entries for each row execute function private.touch_updated_at();
create trigger race_results_touch before update on public.race_results for each row execute function private.touch_updated_at();
create trigger league_seasons_touch before update on public.league_seasons for each row execute function private.touch_updated_at();
create trigger picks_touch before update on public.picks for each row execute function private.touch_updated_at();

create function private.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_name text;
begin
  v_name := coalesce(
    nullif(btrim(new.raw_user_meta_data ->> 'full_name'), ''),
    nullif(btrim(new.raw_user_meta_data ->> 'name'), ''),
    nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
    'Player'
  );
  insert into public.profiles (id, display_name) values (new.id, left(v_name, 60))
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function private.handle_new_user();

insert into public.profiles (id, display_name)
select id, left(coalesce(nullif(split_part(coalesce(email, ''), '@', 1), ''), 'Player'), 60)
from auth.users
on conflict (id) do nothing;
