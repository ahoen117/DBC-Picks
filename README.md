# DBC Picks

Online rewrite of the DBC Picks league.

- `app/`: React, TypeScript, and Vite website.
- `supabase/`: Postgres migrations and Edge Functions.
- `scripts/`: the 2026 history import and the simulated season.
- `legacy/`: the 2026 Python scripts, data, and static site.
- [`DEPLOYMENT.md`](DEPLOYMENT.md): steps to put the app online.

## Local development

```sh
npm ci
npm run app:install
npm run db:start   # requires Docker
npm run app:dev
npm run app:build
```

Copy `app/.env.example` to `app/.env.local` and fill in the values from `npx supabase status`.

## Tests

```sh
npm run db:test         # database tests
npm run functions:test  # race sync and email tests
npm run history:test    # 2026 history import tests
npm run simulate        # replays a full season on a simulated clock
```
