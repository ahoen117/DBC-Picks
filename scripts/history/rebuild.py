"""Rebuild the 2026 DBC Picks season from the legacy database and git history."""

from __future__ import annotations

import json
import re
import sqlite3
import subprocess
import tempfile
from collections import Counter, defaultdict
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[2]
LEGACY = ROOT / "legacy"
YEAR = 2026

# Names used in the earliest commits before the roster was settled.
PLAYER_ALIASES = {"Dakota Dad": "David"}

# Last names shared by two drivers. The legacy script settled on Austin Dillon at Iowa.
PREFERRED_DRIVERS = {"Dillon": "Austin Dillon"}

NOT_FOUND = 999
EASTERN = ZoneInfo("America/New_York")


class RebuildError(RuntimeError):
    pass


def git(*args: str) -> bytes:
    proc = subprocess.run(["git", *args], cwd=ROOT, capture_output=True)
    if proc.returncode:
        raise RebuildError(f"git {' '.join(args)} failed: {proc.stderr.decode(errors='replace').strip()}")
    return proc.stdout


def ensure_full_history() -> None:
    if git("rev-parse", "--is-shallow-repository").strip() == b"true":
        git("fetch", "--unshallow", "origin")


class Blobs:
    """Reads many git objects through one cat-file process."""

    def __init__(self) -> None:
        self.proc = subprocess.Popen(
            ["git", "cat-file", "--batch"], cwd=ROOT, stdin=subprocess.PIPE, stdout=subprocess.PIPE
        )

    def get(self, spec: str) -> tuple[str, bytes] | None:
        self.proc.stdin.write(spec.encode() + b"\n")
        self.proc.stdin.flush()
        header = self.proc.stdout.readline().split()
        if len(header) != 3:
            return None
        size = int(header[2])
        data = self.proc.stdout.read(size)
        self.proc.stdout.read(1)
        return header[0].decode(), data

    def legacy(self, commit: str, name: str) -> tuple[str, bytes] | None:
        return self.get(f"{commit}:legacy/{name}") or self.get(f"{commit}:{name}")

    def close(self) -> None:
        self.proc.stdin.close()
        self.proc.stdout.close()
        self.proc.wait()


@contextmanager
def sqlite_bytes(data: bytes):
    with tempfile.NamedTemporaryFile(suffix=".db") as tmp:
        tmp.write(data)
        tmp.flush()
        conn = sqlite3.connect(f"file:{tmp.name}?mode=ro", uri=True)
        try:
            yield conn
        finally:
            conn.close()


def read_db(conn: sqlite3.Connection) -> dict:
    tables = {r[0] for r in conn.execute("select name from sqlite_master where type = 'table'")}
    out = {"players": {}, "picks": [], "week": None, "drivers": [], "roster": {}}
    if "players" in tables:
        out["players"] = dict(conn.execute("select player_name, total_points from players"))
    if "picks" in tables:
        out["picks"] = [
            {"player": p, "driver": d, "week": w, "picked_at": at}
            for p, d, w, at in conn.execute("select player_name, driver, week, picked_at from picks order by id")
        ]
    if "config" in tables:
        row = conn.execute("select value from config where key = 'current_week'").fetchone()
        out["week"] = row[0] if row else None
    if "drivers" in tables:
        out["drivers"] = [r[0] for r in conn.execute("select driver_name from drivers")]
        out["roster"] = {n: True for n in out["drivers"] if " " in n}
    return out


def parse_results(text: str) -> dict:
    lines = [line.strip() for line in text.splitlines()]
    if not lines or not lines[0].startswith("Weekly Results"):
        raise RebuildError("Unexpected weeklyResults.txt header")
    title = lines[0].split(":", 1)[1].strip()
    results: list[dict] = []
    standings: dict[str, int] = {}
    order: list[str] = []
    section = "results"
    for line in lines[1:]:
        if not line or set(line) == {"-"}:
            continue
        if line.startswith("Current Standings"):
            section = "standings"
            continue
        if line.startswith("Pick order"):
            section = "order"
            continue
        if section == "results":
            if m := re.fullmatch(r"(.+?):\s*(.*?)\s*finished (\d+)", line):
                name = PLAYER_ALIASES.get(m[1], m[1])
                results.append({"player": name, "driver": m[2], "position": int(m[3]), "base": 0, "bonus": 0})
            elif m := re.fullmatch(r"You get (-?\d+) points", line):
                results[-1]["base"] = int(m[1])
            elif line.startswith("You get a bonus point"):
                results[-1]["bonus"] = 1
            elif line.startswith(("Check for spelling", "Your total for the season")):
                continue
            else:
                raise RebuildError(f"Unexpected weeklyResults.txt line: {line!r}")
        elif section == "standings":
            m = re.fullmatch(r"\d+\.\s*(.+?):\s*(-?\d+) pts", line)
            if not m:
                raise RebuildError(f"Unexpected standings line: {line!r}")
            standings[PLAYER_ALIASES.get(m[1], m[1])] = int(m[2])
        else:
            order.append(PLAYER_ALIASES.get(line, line))
    return {"title": title, "results": results, "standings": standings, "next_order": order}


def last_name(full: str) -> str:
    parts = full.split()
    if len(parts) > 1 and parts[-1] in ("Jr.", "Sr.", "II", "III"):
        return parts[-2]
    return parts[-1]


def parse_scoreboard(data: bytes) -> dict | None:
    try:
        event = json.loads(data)["events"][0]
        competitors = event["competitions"][0]["competitors"]
    except (ValueError, KeyError, IndexError):
        return None
    field = []
    for c in competitors:
        if c.get("order") is None:
            continue
        field.append({"espn_id": str(c["id"]), "full_name": c["athlete"]["fullName"], "position": int(c["order"])})
    if not field:
        return None
    return {"id": str(event["id"]), "name": event["shortName"], "date": event["date"], "field": field}


def utc(value: str) -> datetime:
    value = value.replace("Z", "+00:00")
    dt = datetime.fromisoformat(value)
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).isoformat()


def race_kind(name: str) -> str:
    lower = name.lower()
    if "all star open" in lower or "all-star open" in lower:
        return "all_star_open"
    if "all star" in lower or "all-star" in lower:
        return "all_star"
    if "clash" in lower:
        return "clash"
    if "duel" in lower:
        return "duel"
    return "points"


def round_numbers() -> dict[str, int]:
    """Championship rounds from the season calendar saved in legacy/scoreboard.json."""
    path = LEGACY / "scoreboard.json"
    if not path.exists():
        return {}
    calendar = json.loads(path.read_text())["leagues"][0].get("calendar", [])
    rounds, n = {}, 0
    for entry in calendar:
        if race_kind(entry["label"]) != "points":
            continue
        n += 1
        m = re.search(r"/events/(\d+)", entry.get("event", {}).get("$ref", ""))
        if m:
            rounds[m[1]] = n
    return rounds


def points(result: dict) -> int:
    return result["base"] + result["bonus"]


def collect_history() -> tuple[list[dict], list[dict]]:
    ensure_full_history()
    log = git("log", "--first-parent", "--reverse", "--format=%H %cI %s", "HEAD").decode().splitlines()
    blobs = Blobs()
    snapshots: list[dict] = []
    dbs: list[dict] = []
    last_results = last_db = None
    try:
        for line in log:
            commit, when, subject = line.split(" ", 2)
            db = blobs.legacy(commit, "dbcPicks.db")
            if db and db[0] != last_db:
                last_db = db[0]
                with sqlite_bytes(db[1]) as conn:
                    dbs.append({"commit": commit, **read_db(conn)})
            res = blobs.legacy(commit, "weeklyResults.txt")
            if not res or res[0] == last_results:
                continue
            last_results = res[0]
            parsed = parse_results(res[1].decode("utf-8"))
            board = blobs.legacy(commit, "scoreboard.json")
            event = parse_scoreboard(board[1]) if board else None
            if event and event["name"] != parsed["title"]:
                event = None
            snapshots.append({
                "commit": commit, "when": utc(when), "subject": subject, "event": event,
                "db": dbs[-1] if dbs else None, **parsed,
            })
    finally:
        blobs.close()
    if not snapshots:
        raise RebuildError("No weeklyResults.txt history found")
    return snapshots, dbs


def group_races(snapshots: list[dict]) -> list[list[dict]]:
    groups: list[list[dict]] = []
    pending: list[dict] = []
    for snap in snapshots:
        if not snap["title"]:
            pending.append(snap)
            continue
        key = snap["event"]["id"] if snap["event"] else snap["title"]
        if groups and groups[-1][-1]["key"] == key:
            groups[-1].append({**snap, "key": key})
        else:
            group = []
            for early in pending:
                if early["results"] == snap["results"]:
                    group.append({**early, "key": key, "title": snap["title"], "event": snap["event"]})
            pending = []
            group.append({**snap, "key": key})
            groups.append(group)
    return groups


def choose(groups: list[list[dict]], first_week: int, players: dict, week_picks: dict, early_picks: set) -> list[dict]:
    names = set(players)
    chosen: list[dict] = []
    expected = dict(players)
    for offset in range(len(groups) - 1, -1, -1):
        week = first_week + offset
        candidates = []
        for index, snap in enumerate(groups[offset]):
            rs = snap["results"]
            if {r["player"] for r in rs} != names or len(rs) != len(names):
                continue
            if any(not r["driver"] for r in rs) or len({r["driver"] for r in rs}) != len(rs):
                continue
            if week in week_picks:
                agree = sum((r["player"], r["driver"]) in week_picks[week] for r in rs)
            else:
                agree = sum((r["player"], r["driver"]) in early_picks for r in rs)
            candidates.append((agree, snap["standings"] == expected, index, snap))
        if not candidates:
            raise RebuildError(f"No usable results for week {week} ({groups[offset][0]['title']})")
        best = max(candidates, key=lambda c: c[:3])[3]
        chosen.append({**best, "week": week, "standings_match": best["standings"] == expected})
        for r in best["results"]:
            expected[r["player"]] -= points(r)
    chosen.reverse()
    return chosen


def rebuild() -> dict:
    conn = sqlite3.connect(f"file:{LEGACY / 'dbcPicks.db'}?mode=ro", uri=True)
    try:
        final = read_db(conn)
    finally:
        conn.close()
    players = final["players"]

    snapshots, dbs = collect_history()
    dbs.append({"commit": "working-tree", **final})

    # Every pick ever stored for a week, and the picks left in the last snapshot holding that week.
    week_picks: dict[int, set] = defaultdict(set)
    kept_picks: dict[int, set] = {}
    picked_at: dict[tuple, str] = {}
    early_picks: set = set()
    roster: set[str] = set()
    playoff_week = None
    previous_weeks: set[int] = set()
    for db in dbs:
        roster.update(db["roster"])
        by_week: dict[int, set] = defaultdict(set)
        for p in db["picks"]:
            key = (p["player"], p["driver"])
            if p["week"] is None:
                early_picks.add(key)
                continue
            by_week[p["week"]].add(key)
            week_picks[p["week"]].add(key)
            picked_at[(p["week"], *key)] = p["picked_at"]
        kept_picks.update(by_week)
        if previous_weeks and not db["picks"] and db["week"]:
            playoff_week = db["week"]
        previous_weeks = set(by_week) or (previous_weeks if db["picks"] else set())

    groups = group_races(snapshots)
    last_week = final["week"] - 1
    first_week = last_week - len(groups) + 1
    races_raw = choose(groups, first_week, players, week_picks, early_picks)

    for race in races_raw:
        db = race["db"]
        if race["week"] in week_picks and db and db["week"] not in (None, race["week"] + 1):
            raise RebuildError(f"Week {race['week']} does not line up with the database at {race['commit'][:7]}")

    if playoff_week is None:
        final_weeks = [p["week"] for p in final["picks"] if p["week"] is not None]
        if final_weeks and min(final_weeks) > first_week:
            playoff_week = min(final_weeks)

    # Drivers: one per ESPN athlete, plus roster names that never appeared in a recorded race.
    drivers: dict[str, dict] = {}
    appearances: Counter = Counter()
    for race in races_raw:
        for c in (race["event"] or {}).get("field", []):
            key = f"espn:{c['espn_id']}"
            drivers[key] = {"key": key, "full_name": c["full_name"], "short_name": last_name(c["full_name"])}
            appearances[key] += 1
    known = {d["full_name"] for d in drivers.values()}
    for full in sorted(roster - known):
        key = f"roster:{full}"
        drivers[key] = {"key": key, "full_name": full, "short_name": last_name(full)}

    by_short: dict[str, list[str]] = defaultdict(list)
    for key, d in drivers.items():
        by_short[d["short_name"]].append(key)

    def canonical(short: str) -> str:
        options = by_short.get(short)
        if not options:
            key = f"legacy:{short}"
            drivers[key] = {"key": key, "full_name": short, "short_name": short}
            by_short[short].append(key)
            return key
        preferred = PREFERRED_DRIVERS.get(short)
        return max(options, key=lambda k: (drivers[k]["full_name"] == preferred, appearances[k], k))

    for short in final["drivers"]:
        canonical(short)

    rounds = round_numbers()
    races = []
    notes = []
    order = sorted(players)
    for seq, race in enumerate(races_raw, 1):
        week = race["week"]
        event = race["event"]
        start = utc(event["date"]) if event else race["when"]
        field = {f"espn:{c['espn_id']}": c["position"] for c in (event or {}).get("field", [])}
        picks = []
        for r in race["results"]:
            short = r["driver"]
            key = canonical(short)
            if event:
                same = [k for k in by_short[short] if k in field]
                if key not in field and same:
                    matching = [k for k in same if field[k] == r["position"]]
                    key = (matching or same)[0]
                actual = field.get(key, NOT_FOUND)
                if actual != r["position"]:
                    used = next((drivers[k]["full_name"] for k in same if field[k] == r["position"]), None)
                    detail = f", which was {used}'s finish" if used else ""
                    notes.append({
                        "week": week, "player": r["player"],
                        "message": f"{r['player']}'s {short} pick was scored in 2026 at position {r['position']}{detail}; "
                                   f"{drivers[key]['full_name']} finished {actual}.",
                    })
            elif r["position"] != NOT_FOUND:
                field[key] = r["position"]

            legacy_key = (r["player"], short)
            returned = None
            if week in week_picks and legacy_key in week_picks[week]:
                if legacy_key not in kept_picks.get(week, set()):
                    returned = "returned"
                elif r["position"] == NOT_FOUND:
                    returned = "kept"
            at = picked_at.get((week, *legacy_key))
            picks.append({
                "player": r["player"], "driver": key, "legacy_driver": short,
                "legacy_position": r["position"], "legacy_base": r["base"], "legacy_bonus": r["bonus"],
                "legacy_points": points(r), "returned": returned,
                "picked_at": iso(utc(at) if at else race["when"]),
            })

        if not event:
            notes.append({"week": week, "player": None, "message": "No scoreboard was saved; only picked drivers have results."})
        kind = race_kind(race["title"])
        track = race["title"].split(" at ", 1)[1] if " at " in race["title"] else None
        races.append({
            "key": f"espn:{event['id']}" if event else f"week:{week}",
            "week": week, "sequence": seq, "name": race["title"], "track": track, "kind": kind,
            "round_number": rounds.get(event["id"]) if event and kind == "points" else None,
            "is_playoff": playoff_week is not None and week >= playoff_week,
            "race_date": start.astimezone(EASTERN).date().isoformat(),
            "starts_at": iso(start) if event else None,
            "scored_at": iso(race["when"]),
            "commit": race["commit"],
            "order": order,
            "order_known": seq > 1,
            "results": [{"driver": k, "position": v} for k, v in sorted(field.items(), key=lambda kv: kv[1])],
            "picks": picks,
            "legacy_standings": race["standings"],
        })
        nxt = race["next_order"]
        order = nxt if sorted(nxt) == sorted(players) else [r["player"] for r in reversed(race["results"])]

    earned = Counter()
    for race in races:
        for p in race["picks"]:
            earned[p["player"]] += p["legacy_points"]
    carry_in = {name: players[name] - earned[name] for name in players}

    # Check the carry-in against the earliest race whose standings chain through to the end.
    running = dict(carry_in)
    for race, raw in zip(races, races_raw):
        for p in race["picks"]:
            running[p["player"]] += p["legacy_points"]
        if race["legacy_standings"] and not raw["standings_match"]:
            notes.append({"week": race["week"], "player": None, "message": "Recorded standings differ from the running total."})

    unassigned: dict[str, list[str]] = defaultdict(list)
    recorded = {(p["player"], p["legacy_driver"]) for r in races if r["week"] not in week_picks for p in r["picks"]}
    for player, driver in sorted(early_picks - recorded):
        unassigned[player].append(driver)

    used = {res["driver"] for r in races for res in r["results"]} | {p["driver"] for r in races for p in r["picks"]}
    used |= {canonical(s) for s in final["drivers"]}

    return {
        "year": YEAR,
        "players": [{"name": n, "legacy_total": players[n], "carry_in": carry_in[n]} for n in sorted(players)],
        "drivers": [drivers[k] for k in sorted(used)],
        "races": races,
        "first_week": first_week,
        "playoff_week": playoff_week,
        "unassigned_picks": dict(unassigned),
        "notes": notes,
    }
