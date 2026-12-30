#!/bin/sh
# Replays a simulated season against the local Supabase database and rolls it back.
set -e
cd "$(dirname "$0")"
if command -v psql >/dev/null 2>&1; then
  exec psql postgresql://postgres:postgres@127.0.0.1:54322/postgres -X -q -v ON_ERROR_STOP=1 -f simulate_season.sql
fi
exec docker exec -i supabase_db_dbc-picks psql -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 -f - < simulate_season.sql
