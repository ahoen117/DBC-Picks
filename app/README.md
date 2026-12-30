# DBC Picks web app

React, TypeScript, and Vite. Styles in `src/index.css` are written for phones first.

```sh
npm ci
cp .env.example .env.local   # fill in from `npx supabase status` at the repo root
npm run dev
npm run build
```

## Screens

Routes live in the URL hash, so the built site works on any static host.

- `#/`: your leagues and league creation.
- `#/account`: profile, email preferences, and league memberships.
- `#/league/<league>/<league season>/<tab>`: `home`, `pick`, `standings`, `history`, `grid`, and `manage` for commissioners.
- `#/admin/<tab>`: `users`, `schedule`, `roster`, `leagues`, and `jobs` for site admins.

`src/lib/automation.ts` reads `email_preferences` and `job_health` and saves preferences with `set_email_preferences`. Those screens show a notice while these objects are missing.
