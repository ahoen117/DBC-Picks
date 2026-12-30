# Supabase

Local Supabase project for the DBC Picks rewrite. Requires Docker.

```sh
npm ci            # at the repo root, installs the pinned Supabase CLI
npm run db:start  # API on http://127.0.0.1:54321, Postgres on 54322, Studio on 54323
npm run db:reset  # reapply migrations
npm run db:test   # pgTAP tests in supabase/tests/database
npm run db:stop
```

- `migrations/`: schema, row-level security, and game-logic functions. Add one with `npx supabase migration new <name>`.
- `tests/database/`: pgTAP database tests.
- `templates/`: sign-in email.

## Access rules

Browsers only read tables and change data through `security definer` functions. New tables and functions are closed to `anon` and `authenticated` by default. For each new table, enable row-level security, add a `select` policy, and `grant select ... to authenticated`. For each new callable function, `grant execute ... to authenticated`. Put internal helpers in the `private` schema.

To make the first site admin, run this in the SQL editor:

```sql
update public.profiles set is_site_admin = true
where id = (select id from auth.users where email = 'you@example.com');
```

## Game engine

Drafting, turns, scoring, and rescoring live in `migrations/20261229000400_engine.sql`, commissioner actions in `...0500_commissioner.sql`, and site admin controls in `...0600_site_admin.sql`.

- `engine_tick()` advances every active league season and is meant to run every minute.
- `record_race_results(race_id, results)` stores results and scores every league.
- To simulate a season, call `engine_set_clock(time)` as `service_role` or `postgres`, then `engine_set_clock(null)` to return to real time.

## Automation

pg_cron runs the engine every minute, syncs the schedule and roster daily, and checks for results every 15 minutes while a race is waiting on them. `functions/race-sync` fetches race data and `functions/send-emails` sends queued emails through Resend. Run the fixture tests with `npm run functions:test` on Node 22.18 or later.

To turn on the Edge Functions, set the secrets listed in `functions/.env.example`, then store the function URL and the same `CRON_SECRET` in Vault:

```sql
select vault.create_secret('https://<project-ref>.supabase.co/functions/v1', 'functions_url');
select vault.create_secret('<CRON_SECRET>', 'cron_secret');
```

## Sign-in

Email links work locally through Mailpit at http://127.0.0.1:54324. Google sign-in is off locally until you enable `auth.external.google` in `config.jsonc` and set its client ID and secret. On a hosted project, enable Google in the dashboard, add the site URL to the redirect allow list, and copy `templates/sign_in.html` into the Confirm signup and Magic Link email templates.
- `functions/`: Edge Functions for race sync and email.
- `functions/_shared/`: shared Edge Function code, including the race data provider interface.

Put local secrets in `supabase/functions/.env`, which git ignores.

## Race data provider

The free 2027 pilot uses [Blacktop Data](https://ocblacktop.com/api/nascar).

- Base URL `https://api.ocblacktop.com/v1/nascar`, authenticated with the `x-api-key` header. The free tier is server-side only, with 7,500 requests a month and 60 a minute.
- `GET /events?year=2027&limit=50` returns the season. Each event's `schedule` lists its sessions. The race session has `type: "race"` and a nullable UTC `startTime`.
- `GET /events/{eventId}/sessions/{sessionId}` returns the session `status` and its `results`. `position` is a string.
- Exhibition events such as the Clash, the Duels, and the All-Star race appear alongside points races, with no flag to tell them apart.
- Final results typically land minutes to a few hours after a race ends. Live timing and webhooks need a paid plan.

Keep this provider behind one interface in `functions/_shared/`. The ESPN scoreboard feed used by `legacy/DBC-Picks.py` is the fallback.
