# DBC Picks

Online rewrite of the DBC Picks league.

- `app/`: React, TypeScript, and Vite website.
- `supabase/`: Postgres migrations and Edge Functions.
- `legacy/`: the 2026 Python scripts, data, and static site.

## Local development

```sh
npm ci
npm run app:install
npm run db:start   # requires Docker
npm run app:dev
npm run app:build
```
