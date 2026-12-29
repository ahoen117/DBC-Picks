-- Extensions used by the scheduled jobs: pg_cron for timing and pg_net for calling Edge Functions.
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;
