# Supabase

Local Supabase project for the DBC Picks rewrite. Requires Docker.

```sh
npm ci            # at the repo root, installs the pinned Supabase CLI
npm run db:start  # API on http://127.0.0.1:54321, Postgres on 54322, Studio on 54323
npm run db:reset  # reapply migrations
npm run db:stop
```

- `migrations/`: schema, row-level security, and game-logic functions. Add one with `npx supabase migration new <name>`.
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
