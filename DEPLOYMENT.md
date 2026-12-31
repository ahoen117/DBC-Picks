# Deploying DBC Picks

Supabase runs the database, sign-in, and scheduled jobs. Cloudflare hosts the website. Resend sends email, and Blacktop supplies race data.

Before you start, have:

- A domain you own. Email sending needs one. These steps use `example.com` for email and `picks.example.com` for the site.
- Node 22.18 or later, git, and Python 3.9 or later on your computer.
- A checkout of this branch with `npm ci` run at the repo root.

## 1. Supabase

1. Create a project at [supabase.com](https://supabase.com/dashboard). Save the database password. The project ref is the part before `.supabase.co` in the project URL.
2. Link this repo and apply the migrations:

   ```sh
   npx supabase login
   npx supabase link <project-ref>
   npx supabase db push --remote --dry-run
   npx supabase db push --remote
   ```

   `--remote` matters in Supabase CLI 3, which targets the local database by default. The migrations also enable `pg_cron` and `pg_net` and schedule the jobs.
3. In the dashboard, copy the project URL and the **publishable** key from **Project Settings → API Keys**. You'll use them for the website.

Don't run `npx supabase config push`. `supabase/config.jsonc` holds local development settings, such as `localhost` redirects and Google sign-in turned off. Set the hosted sign-in options in the dashboard as described below.

## 2. Resend

1. Create an account at [resend.com](https://resend.com) and add your domain under **Domains**.
2. Add the DNS records Resend shows at your DNS host and wait until the domain is verified. If Cloudflare hosts your DNS, leave those records as DNS only.
3. Create an API key with sending access.

Supabase's built-in email sender is too limited for real sign-ins, so point Supabase Auth at Resend too:

1. In Supabase, open **Authentication → Emails → SMTP Settings** and turn on custom SMTP.
2. Use host `smtp.resend.com`, port `465`, username `resend`, and your Resend API key as the password. Use a sender address on your verified domain, such as `picks@example.com`.
3. Under **Authentication → Rate Limits**, raise the hourly email limit to around 30.
4. Under **Authentication → Emails → Templates**, replace both **Confirm sign up** and **Magic link** with the contents of `supabase/templates/sign_in.html`, and set the subject to `Sign in to Stock Car Picks`. This template includes the code that works when the link opens in another browser.

Resend's free tier allows 100 emails a day across sign-ins and game emails.

## 3. Blacktop

1. Create an account at [Blacktop Data](https://ocblacktop.com/api/nascar) and generate an API key. The free tier covers non-commercial use, with 7,500 requests a month.
2. Check that the 2027 schedule comes back:

   ```sh
   curl -H "x-api-key: $BLACKTOP_API_KEY" 'https://api.ocblacktop.com/v1/nascar/events?year=2027&limit=50'
   ```

   Look for the full season, the All-Star race, and a `startTime` on the Daytona 500's race session. Later races may have no start time until NASCAR announces one.

The key stays on the server. When Blacktop fails or returns nothing, the sync uses ESPN's public scoreboard. To run on ESPN alone, set `RACE_DATA_PROVIDER=espn` in the next step.

## 4. Edge Functions and scheduled jobs

1. Generate a shared secret with `openssl rand -hex 32`.
2. Create a file outside the repo, such as `~/dbc-secrets.env`:

   ```sh
   CRON_SECRET=<the generated secret>
   BLACKTOP_API_KEY=<your Blacktop key>
   RACE_DATA_PROVIDER=blacktop
   RACE_DATA_FALLBACK=espn
   RACE_SYNC_START_YEAR=2027
   RESEND_API_KEY=<your Resend key>
   EMAIL_FROM="Stock Car Picks <picks@example.com>"
   SITE_URL=https://picks.example.com
   ```

3. Upload the secrets and deploy both functions:

   ```sh
   npx supabase secrets set --env-file ~/dbc-secrets.env
   npx supabase functions deploy race-sync send-emails --use-api
   ```

   Both functions run without JWT verification because pg_cron calls them with `CRON_SECRET`. The CLI reads that setting from `supabase/config.jsonc`. The functions get their database access from Supabase automatically.
4. In the Supabase SQL editor, give the scheduled jobs the function address and the same secret:

   ```sql
   select vault.create_secret('https://<project-ref>.supabase.co/functions/v1', 'functions_url');
   select vault.create_secret('<CRON_SECRET>', 'cron_secret');
   ```

5. Load the 2027 schedule and roster now instead of waiting for the daily run:

   ```sh
   curl -X POST https://<project-ref>.supabase.co/functions/v1/race-sync \
     -H "x-cron-secret: $CRON_SECRET" -H 'Content-Type: application/json' \
     -d '{"mode":"schedule"}'
   ```

   The response should show `"ok": true`. A `fallback_reason` or `roster_fallback_reason` means Blacktop failed and ESPN filled in.

The draft clock runs every minute, the schedule and roster sync runs at 10:00 UTC each day, and results are checked every 15 minutes while a race is waiting on them.

## 5. Cloudflare

1. In the [Cloudflare dashboard](https://dash.cloudflare.com), go to **Workers & Pages** and create a Pages project connected to this Git repository.
2. Use these build settings:

   | Setting | Value |
   | --- | --- |
   | Production branch | The branch you're deploying |
   | Root directory | `app` |
   | Build command | `npm run build` |
   | Build output directory | `dist` |

3. Add these environment variables to the build:

   | Name | Value |
   | --- | --- |
   | `VITE_SUPABASE_URL` | `https://<project-ref>.supabase.co` |
   | `VITE_SUPABASE_PUBLISHABLE_KEY` | The publishable key from step 1 |
   | `NODE_VERSION` | `22` |

   Never put a secret or service role key here. Vite builds these values into the site, so redeploy after changing them.
4. Deploy, then add `picks.example.com` under the project's **Custom domains**.

To upload a local build without connecting Git:

```sh
VITE_SUPABASE_URL=https://<project-ref>.supabase.co VITE_SUPABASE_PUBLISHABLE_KEY=<publishable key> npm run app:build
npx wrangler pages deploy app/dist --project-name dbc-picks
```

The site uses hash routes, so it needs no rewrite rules.

5. In Supabase, open **Authentication → URL Configuration**. Set **Site URL** to `https://picks.example.com` and add `https://picks.example.com/**` to **Redirect URLs**.

## 6. Google sign-in

1. In the [Google Cloud console](https://console.cloud.google.com), create a project and set up the OAuth consent screen under **Google Auth Platform**. Add the `openid`, `email`, and `profile` scopes.
2. Create an OAuth client of type **Web application**.
   - Authorized JavaScript origin: `https://picks.example.com`
   - Authorized redirect URI: `https://<project-ref>.supabase.co/auth/v1/callback`
3. Publish the consent screen to production. While it's in testing, only listed test users can sign in.
4. In Supabase, open **Authentication → Sign In / Providers → Google**, turn it on, and paste the client ID and secret.

The **Continue with Google** button turns on by itself once Supabase reports that Google is enabled.

## 7. First site admin

1. Open the site and sign in with your own email.
2. In the Supabase SQL editor, run:

   ```sql
   update public.profiles set is_site_admin = true
   where id = (select id from auth.users where email = 'you@example.com');
   ```

3. Reload the site. **Admin** appears in the top bar.
4. In **Admin → Jobs**, confirm that **Draft clock** and **Schedule and roster sync** succeeded. In **Admin → Schedule** and **Admin → Roster**, check the 2027 races and drivers.
5. In **Admin → Users**, approve anyone else who should create a league.

Site admins receive the emails for late results and failed jobs. If results don't arrive, enter them under **Admin → Schedule → race → Results**.

## 8. 2026 import

1. On **Account**, set your display name to the name you used in 2026, so the import links that player to you.
2. On **Leagues**, create your league with the 2027 season.
3. Copy the league ID from the address bar. It's the first ID after `#/league/`.
4. Preview the import, then run it against the hosted database:

   ```sh
   npm run history:import -- --dry-run
   DATABASE_URL='<connection string>' npm run history:import -- --league <league-id>
   ```

   Take the connection string from **Connect** in the Supabase dashboard. The session pooler string works on IPv4 networks. This needs `psql`. Without `psql`, write the SQL to a file and run that file in the SQL editor:

   ```sh
   npm run history:import -- --league <league-id> --sql-out /tmp/history.sql
   ```

5. Reload the league and choose **2026** in the season picker. The final standings should start with Dakota at 179 points.
6. Go back to 2027 and open **Manage → Players**. For each returning player, create an invite link with **Who is it for?** set to claim their spot. Claiming a spot links their 2026 history and adds them to 2027.
7. Once everyone has joined, open **Manage → Pick order** and save or randomize the first race order. That opens the first draft.

The import is stored as a completed season. Scheduled jobs don't email players about it or overwrite it. See `scripts/history/README.md` for more options.

## Updating later

```sh
npx supabase db push --remote
npx supabase functions deploy race-sync send-emails --use-api
```

Pushing to the production branch redeploys the Cloudflare site. To rotate `CRON_SECRET`, update both the Edge Function secret and the Vault secret:

```sql
select vault.update_secret((select id from vault.secrets where name = 'cron_secret'), '<new secret>');
```
