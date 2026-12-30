"""Checks the rebuilt 2026 season and the engine's scoring of it.

  python3 -m unittest discover -s scripts/history -v

The scoring checks need the local Supabase database (or $DATABASE_URL) and roll back everything they write.
"""

from __future__ import annotations

import json
import os
import sqlite3
import sys
import unittest
import uuid
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from import_history import import_call, run_sql, setup_sql  # noqa: E402
from rebuild import LEGACY, parse_results, rebuild  # noqa: E402

DB_URL = os.environ.get("DATABASE_URL")

# Week 10: the legacy script scored Taylor's "Dillon" pick with Ty Dillon's 33rd place
# instead of Austin Dillon's 16th. {player: (2026 points, new points)}
KNOWN_DIFFERENCES = {
    (10, "Taylor"): (0, 3),
    (10, "Will"): (3, 2),
    (10, "Tomas"): (2, 1),
    (10, "Quentin"): (1, 0),
}


class RebuildTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = rebuild()
        cls.races = {r["week"]: r for r in cls.data["races"]}

    def test_covers_every_recorded_week(self):
        self.assertEqual(sorted(self.races), list(range(6, 39)))
        for race in self.races.values():
            self.assertEqual(len(race["picks"]), 9)
            self.assertEqual(race["results"][0]["position"], 1)

    def test_ignores_early_test_runs(self):
        vegas = {p["player"]: p["legacy_driver"] for p in self.races[6]["picks"]}
        self.assertEqual(vegas["Tomas"], "Hamlin")
        self.assertEqual(vegas["David"], "Berry")
        self.assertEqual(self.races[7]["legacy_standings"]["Quentin"], 42)

    def test_matches_final_database(self):
        conn = sqlite3.connect(f"file:{LEGACY / 'dbcPicks.db'}?mode=ro", uri=True)
        players = dict(conn.execute("select player_name, total_points from players"))
        stored = {(w, p, d) for p, d, w in conn.execute("select player_name, driver, week from picks")}
        conn.close()
        rebuilt = {(w, p["player"], p["legacy_driver"]) for w, r in self.races.items() if w >= 29 for p in r["picks"]}
        self.assertEqual(rebuilt, stored)
        totals = {p["name"]: p["carry_in"] for p in self.data["players"]}
        for race in self.data["races"]:
            for p in race["picks"]:
                totals[p["player"]] += p["legacy_points"]
            if race["legacy_standings"]:
                self.assertEqual(totals, race["legacy_standings"], f"week {race['week']}")
        self.assertEqual(totals, players)

    def test_segments_and_all_star(self):
        self.assertEqual(self.data["playoff_week"], 29)
        self.assertFalse(self.races[28]["is_playoff"])
        self.assertTrue(self.races[29]["is_playoff"])
        self.assertEqual(self.races[14]["kind"], "all_star")

    def test_returned_drivers(self):
        flags = {(w, p["player"], p["legacy_driver"]): p["returned"]
                 for w, r in self.races.items() for p in r["picks"] if p["returned"]}
        self.assertEqual(flags, {(14, "Tomas", "Preece"): "kept", (26, "Randy", "Heim"): "returned"})

    def test_only_known_source_issue(self):
        self.assertEqual([(n["week"], n["player"]) for n in self.data["notes"]], [(10, "Taylor")])

    def test_parser_reads_bonus(self):
        parsed = parse_results("Weekly Results: X\n----\nA: Bell finished 1\nYou get 8 points\n"
                               "You get a bonus point for picking the race winner\n")
        self.assertEqual(parsed["results"][0]["bonus"], 1)


class ScoringTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        data = rebuild()
        cls.data = data
        league = str(uuid.uuid4())
        other_season = str(uuid.uuid4())
        options = {"members": {}, "replace": False, "reconcile": True}
        call = import_call(league, data, options)
        scores = f"""
with names as (
  select e.key as name, e.value::uuid as id
  from (select a.details from public.audit_log a
        where a.league_id = '{league}' and a.action = 'history.imported' order by a.id desc limit 1) a,
       jsonb_each_text(a.details -> 'members') e
)
select jsonb_build_object(
  'scores', (select jsonb_agg(jsonb_build_object(
      'week', (x.metadata ->> 'legacy_week')::int, 'player', m.name, 'points', s.points,
      'base', s.base_points, 'bonus', s.bonus_points, 'outcome', s.outcome, 'position', s.finish_position,
      'returned', p.driver_returned, 'reason', p.driver_returned_reason, 'segment', sg.name))
    from public.scores s
    join names m on m.id = s.member_id
    join public.league_races lr on lr.id = s.league_race_id
    join public.segments sg on sg.id = lr.segment_id
    join public.race_provider_ids x on x.race_id = lr.race_id and x.provider = 'legacy-dbc-picks'
    left join public.picks p on p.league_race_id = s.league_race_id and p.member_id = s.member_id
    where s.league_id = '{league}'),
  'orders', (select jsonb_agg(jsonb_build_object(
      'week', (x.metadata ->> 'legacy_week')::int, 'manual', lr.order_is_manual,
      'derived', (select jsonb_agg(m.name order by o.ord)
                  from unnest(private.derive_pick_order(lr.id)) with ordinality o(id, ord)
                  join names m on m.id = o.id)))
    from public.league_races lr
    join public.race_provider_ids x on x.race_id = lr.race_id and x.provider = 'legacy-dbc-picks'
    where lr.league_id = '{league}'),
  'status', (select status from public.league_seasons where league_id = '{league}' and id <> '{other_season}'),
  'members', (select count(*) from public.members where league_id = '{league}'),
  'claimed', (select count(*) from public.members where league_id = '{league}' and user_id is not null),
  'other_season_members', (select count(*) from public.league_season_members where league_season_id = '{other_season}'),
  'adjustments', (select count(*) from public.point_adjustments where league_id = '{league}'),
  'races', (select count(*) from public.races r join public.seasons s on s.id = r.season_id where s.year = 2026),
  'drivers', (select count(*) from public.driver_provider_ids where provider = 'legacy-dbc-picks')
);"""
        sql = f"""
begin;
set local client_min_messages = warning;
{setup_sql()}
insert into public.leagues (id, name) values ('{league}', 'History test');
insert into public.members (league_id, display_name, role) values ('{league}', 'Commissioner', 'commissioner');
insert into public.members (league_id, display_name) values ('{league}', 'dakota');
with s as (insert into public.seasons (year, name) values (2199, 'Next') returning id)
insert into public.league_seasons (id, league_id, season_id) select '{other_season}', '{league}', id from s;
{call}
{scores}
update public.members set display_name = 'Renamed' where league_id = '{league}' and display_name = 'Aaron';
{call}
{scores}
select public.engine_tick();
rollback;
"""
        lines = [json.loads(line) for line in run_sql(sql, DB_URL).splitlines() if line.startswith("{")]
        cls.first, cls.before, cls.second, cls.after, cls.tick = lines
        cls.scores = {(s["week"], s["player"]): s for s in cls.after["scores"]}

    def test_engine_scores_match_2026(self):
        differences = {}
        for race in self.data["races"]:
            for p in race["picks"]:
                key = (race["week"], p["player"])
                score = self.scores[key]
                if score["points"] != p["legacy_points"]:
                    differences[key] = (p["legacy_points"], score["points"])
                    continue
                self.assertEqual(score["base"], p["legacy_base"], key)
                self.assertEqual(score["bonus"], p["legacy_bonus"], key)
                if p["legacy_position"] == 999:
                    self.assertEqual(score["outcome"], "did_not_race", key)
                else:
                    self.assertEqual(score["position"], p["legacy_position"], key)
        self.assertEqual(differences, KNOWN_DIFFERENCES)
        self.assertEqual(len(self.scores), 33 * 9)

    def test_final_standings_match_2026(self):
        expected = {p["name"]: p["legacy_total"] for p in self.data["players"]}
        self.assertEqual({s["player"]: s["total"] for s in self.second["standings"]}, expected)

    def test_pick_order_matches_2026(self):
        orders = {o["week"]: o for o in self.after["orders"]}
        for race in self.data["races"][1:]:
            order = orders[race["week"]]
            if race["week"] == 11:
                self.assertTrue(order["manual"])
                continue
            self.assertEqual(order["derived"], race["order"], f"week {race['week']}")
            self.assertFalse(order["manual"])

    def test_segments_and_returns(self):
        self.assertEqual(self.scores[(28, "Aaron")]["segment"], "Regular season")
        self.assertEqual(self.scores[(29, "Aaron")]["segment"], "Playoffs")
        self.assertEqual(self.scores[(26, "Randy")]["reason"], "did_not_race")
        self.assertTrue(self.scores[(26, "Randy")]["returned"])
        self.assertFalse(self.scores[(14, "Tomas")]["returned"])
        self.assertEqual(self.scores[(14, "Tomas")]["reason"], "commissioner_kept")

    def test_members(self):
        self.assertEqual(self.after["status"], "completed")
        self.assertEqual(self.after["members"], 10)
        self.assertEqual(self.after["claimed"], 0)
        self.assertEqual(self.after["other_season_members"], 0)
        self.assertNotIn("Dakota", self.first["created_members"])
        self.assertEqual(self.second["created_members"], [])

    def test_rerun_is_idempotent(self):
        self.assertEqual(self.first["league_season_id"], self.second["league_season_id"])
        self.assertEqual(self.first["standings"], self.second["standings"])
        for key in ("adjustments", "races", "drivers", "members"):
            self.assertEqual(self.before[key], self.after[key], key)
        self.assertEqual(self.after["adjustments"], 9 + len(KNOWN_DIFFERENCES))
        self.assertEqual(self.tick["errors"], [])


class AutomationTests(unittest.TestCase):
    def test_scheduled_jobs_leave_history_alone(self):
        data = rebuild()
        league = str(uuid.uuid4())
        admin = str(uuid.uuid4())
        player = str(uuid.uuid4())
        last = data["races"][-1]
        snapshot = f"""
select md5(concat_ws('|',
  (select jsonb_agg(to_jsonb(s) order by s.league_race_id, s.member_id) from public.scores s where s.league_id = '{league}'),
  (select jsonb_agg(to_jsonb(p) order by p.id) from public.picks p where p.league_id = '{league}'),
  (select jsonb_agg(to_jsonb(t) order by t.id) from public.draft_turns t where t.league_id = '{league}'),
  (select jsonb_agg(to_jsonb(lr) order by lr.id) from public.league_races lr where lr.league_id = '{league}'),
  (select jsonb_agg(to_jsonb(a) order by a.id) from public.point_adjustments a where a.league_id = '{league}'),
  (select jsonb_agg(to_jsonb(r) - 'results_locked' - 'schedule_locked' - 'updated_at' order by r.id)
     from public.races r join public.seasons s on s.id = r.season_id where s.year = 2026)
));"""
        sql = f"""
begin;
set local client_min_messages = warning;
{setup_sql()}
delete from public.notifications;
insert into auth.users (id, email, aud, role) values
  ('{admin}', '{admin}@example.test', 'authenticated', 'authenticated'),
  ('{player}', '{player}@example.test', 'authenticated', 'authenticated');
update public.profiles set is_site_admin = true where id = '{admin}';
insert into public.leagues (id, name) values ('{league}', 'History automation');
insert into public.members (league_id, user_id, display_name, role) values ('{league}', '{player}', 'Dakota', 'commissioner');
select 1 from ({import_call(league, data, {"members": {}, "replace": False, "reconcile": True}).rstrip(';')}) x;
create temp table before_jobs as {snapshot}
-- Even with the locks removed, imported races stay out of the sync.
update public.races r set results_locked = false, schedule_locked = false
from public.seasons s where s.id = r.season_id and s.year = 2026;
select set_config('dbc.now', ('{last['scored_at']}'::timestamptz + interval '1 hour')::text, true) is not null;
select private.automation_tick();
select private.dispatch_results_sync();
select jsonb_build_object(
  'pending', (select count(*) from public.races_awaiting_results('pending') where year = 2026),
  'recheck', (select count(*) from public.races_awaiting_results('recheck') where year = 2026),
  'schedule', public.sync_schedule('espn', 2026, '[{{"external_id":"x1","name":"New","kind":"points","race_date":"2026-02-15"}}]'),
  'roster', public.sync_roster('espn', 2026, '[{{"external_id":"x1","full_name":"New Driver"}}]'),
  'results', public.sync_results(
    (select race_id from public.race_provider_ids where provider = 'legacy-dbc-picks' limit 1), 'espn', 'x1',
    '[{{"external_id":"x1","full_name":"New Driver","finish_position":1}}]'),
  'scored', (select coalesce(sum((public.score_race(race_id) ->> 'scored')::int), 0)
             from public.race_provider_ids where provider = 'legacy-dbc-picks'),
  'emails', (select count(*) from public.notifications where user_id in ('{admin}', '{player}')),
  'job', (select status from public.job_runs where job_name = 'engine_tick' order by id desc limit 1)
);
select set_config('dbc.now', '', true) = '';
select private.automation_tick();
select jsonb_build_object(
  'emails', (select count(*) from public.notifications where user_id in ('{admin}', '{player}')),
  'unchanged', (select md5 from before_jobs) = ({snapshot.rstrip(';')})
);
-- Claiming a 2026 player enrolls them in the next season.
insert into public.seasons (year, name) values (2198, 'Next');
select private.create_league_season('{league}', (select id from public.seasons where year = 2198)) is not null;
delete from public.league_season_members lsm using public.members m, public.league_seasons ls
  where m.id = lsm.member_id and ls.id = lsm.league_season_id and m.league_id = '{league}' and m.user_id is null and ls.status = 'active';
select set_config('request.jwt.claims', '{{"sub":"{player}","role":"authenticated"}}', true) is not null;
create temp table claim as select token from public.create_invite('{league}',
  p_claim_member_id => (select id from public.members where league_id = '{league}' and display_name = 'Aaron'));
select set_config('request.jwt.claims', '{{"sub":"{admin}","role":"authenticated"}}', true) is not null;
select public.accept_invite((select token from claim)) is not null;
select jsonb_build_object('enrolled', (select count(*) from public.league_season_members lsm
  join public.members m on m.id = lsm.member_id join public.league_seasons ls on ls.id = lsm.league_season_id
  where m.user_id = '{admin}' and ls.status = 'active'));
rollback;
"""
        during, after, claimed = [json.loads(line) for line in run_sql(sql, DB_URL).splitlines() if line.startswith("{")]
        self.assertEqual(claimed["enrolled"], 1)
        self.assertEqual(during["pending"], 0)
        self.assertEqual(during["recheck"], 0)
        self.assertTrue(during["schedule"]["skipped"])
        self.assertEqual(during["roster"]["drivers"], 0)
        self.assertTrue(during["results"]["skipped"])
        self.assertEqual(during["scored"], 0)
        self.assertEqual(during["emails"], 0)
        self.assertEqual(during["job"], "succeeded")
        self.assertEqual(after["emails"], 0)
        self.assertTrue(after["unchanged"])


if __name__ == "__main__":
    unittest.main()
