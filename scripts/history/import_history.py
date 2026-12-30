#!/usr/bin/env python3
"""Rebuild the 2026 season and import it into a league as a completed season.

  python3 scripts/history/import_history.py --dry-run
  python3 scripts/history/import_history.py --league <league-uuid>
  DATABASE_URL=postgresql://... python3 scripts/history/import_history.py --league <league-uuid>
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import uuid
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from rebuild import ROOT, RebuildError, rebuild  # noqa: E402

HERE = Path(__file__).resolve().parent
LOCAL_URL = "postgresql://postgres:postgres@127.0.0.1:54322/postgres"


def literal(value: str) -> str:
    tag = "dbc"
    while f"${tag}$" in value:
        tag += "x"
    return f"${tag}${value}${tag}$"


def import_call(league_id: str, data: dict, options: dict) -> str:
    return (
        f"select pg_temp.import_history('{uuid.UUID(league_id)}'::uuid, "
        f"{literal(json.dumps(data))}::jsonb, {literal(json.dumps(options))}::jsonb);"
    )


def setup_sql() -> str:
    return (HERE / "import.sql").read_text()


def psql_command(db_url: str | None) -> list[str]:
    flags = ["-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1", "-f", "-"]
    if shutil.which("psql"):
        return ["psql", db_url or LOCAL_URL, *flags]
    if db_url is None and shutil.which("docker"):
        config = (ROOT / "supabase" / "config.jsonc").read_text()
        project = re.search(r'"project_id"\s*:\s*"([^"]+)"', config)[1]
        return ["docker", "exec", "-i", f"supabase_db_{project}", "psql", "-U", "postgres", "-d", "postgres", *flags]
    raise RebuildError("psql is required. Install it, or use --sql-out and run the file in the Supabase SQL editor.")


def run_sql(sql: str, db_url: str | None = None) -> str:
    proc = subprocess.run(psql_command(db_url), input=sql, text=True, capture_output=True)
    if proc.returncode:
        raise RebuildError(proc.stderr.strip() or f"psql exited with {proc.returncode}")
    return proc.stdout


def transaction(body: str) -> str:
    return f"begin;\nset local client_min_messages = warning;\n{setup_sql()}\n{body}\ncommit;\n"


def summarize(data: dict) -> None:
    races = data["races"]
    print(f"Rebuilt {len(races)} races of {data['year']} (legacy weeks {races[0]['week']}-{races[-1]['week']}).")
    if data["first_week"] > 1:
        print(f"Weeks 1-{data['first_week'] - 1} have no race-by-race record; their points are carried in as adjustments.")
    for note in data["notes"]:
        print(f"Note, week {note['week']}: {note['message']}")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--league", help="UUID of the league to import into")
    parser.add_argument("--db-url", default=os.environ.get("DATABASE_URL"),
                        help="Postgres URL (default: $DATABASE_URL or the local Supabase database)")
    parser.add_argument("--member", action="append", default=[], metavar="NAME=UUID",
                        help="Link a 2026 player to an existing league member")
    parser.add_argument("--replace", action="store_true", help="Overwrite 2026 league data that this script did not import")
    parser.add_argument("--no-reconcile", action="store_true",
                        help="Skip adjustments that bring engine scores in line with the 2026 scores")
    parser.add_argument("--dry-run", action="store_true", help="Rebuild and summarize without touching a database")
    parser.add_argument("--json-out", type=Path, help="Write the rebuilt season as JSON")
    parser.add_argument("--sql-out", type=Path, help="Write the import SQL to a file instead of running it")
    args = parser.parse_args(argv)

    data = rebuild()
    summarize(data)
    if args.json_out:
        args.json_out.write_text(json.dumps(data, indent=2) + "\n")
    if args.dry_run:
        for p in sorted(data["players"], key=lambda p: -p["legacy_total"]):
            print(f"  {p['name']:<10} {p['legacy_total']:>4}  (carried in: {p['carry_in']})")
        return 0
    if not args.league:
        parser.error("--league is required unless --dry-run is used")
    try:
        league = str(uuid.UUID(args.league))
    except ValueError:
        parser.error("--league must be a UUID")

    names = {p["name"] for p in data["players"]}
    members = {}
    for pair in args.member:
        name, _, member_id = pair.partition("=")
        if name not in names:
            parser.error(f"Unknown 2026 player {name!r}")
        try:
            members[name] = str(uuid.UUID(member_id))
        except ValueError:
            parser.error(f"--member {pair!r} needs a member UUID")

    options = {"members": members, "replace": args.replace, "reconcile": not args.no_reconcile}
    sql = transaction(import_call(league, data, options))
    if args.sql_out:
        args.sql_out.write_text(sql)
        print(f"Wrote {args.sql_out}")
        return 0

    report = json.loads(run_sql(sql, args.db_url).strip().splitlines()[-1])
    print(f"Imported into league season {report['league_season_id']}.")
    if report["created_members"]:
        print("Added unclaimed members: " + ", ".join(report["created_members"]))
    if report["kept_results"]:
        print("Kept existing results for: " + ", ".join(report["kept_results"]))
    if report["discrepancies"]:
        verb = "Left unadjusted" if args.no_reconcile else "Adjusted to match 2026"
        print(f"Scoring differences ({verb}):")
        for d in report["discrepancies"]:
            print(f"  week {d['week']} {d['race']}: {d['player']} 2026={d['legacy_points']} new={d['engine_points']}")
    else:
        print("New scoring matches every 2026 result.")
    for s in report["standings"]:
        print(f"  {s['player']:<10} {s['total']:>4}")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except RebuildError as exc:
        print(f"error: {exc}", file=sys.stderr)
        sys.exit(1)
