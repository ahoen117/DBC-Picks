# 2026 history import

Rebuilds the 2026 season from `legacy/dbcPicks.db` and the git history of `weeklyResults.txt`, then imports it into one league as a completed season. Needs Python 3.9+ and git. A shallow clone is unshallowed automatically.

```sh
npm run history:import -- --dry-run
npm run history:import -- --league <league-uuid>
DATABASE_URL='postgresql://...' npm run history:import -- --league <league-uuid>
npm run history:import -- --league <league-uuid> --sql-out /tmp/history.sql
npm run history:test
```

Without `--db-url` or `DATABASE_URL`, the import goes to the local Supabase database. A remote database needs `psql`; otherwise write `--sql-out` and run that file in the Supabase SQL editor.

- Players are matched to existing league members by name. The rest are added as unclaimed members that can be linked with claim invites. Use `--member 'Name=<member-uuid>'` to link one yourself.
- Running it again replaces the previous import and keeps the same members.
- The engine scores every race. Where the 2026 score differs, a point adjustment keeps the 2026 standings; `--no-reconcile` skips those adjustments.
- Weeks 1-5 have no race-by-race record, so their points are carried in as one adjustment per player.
