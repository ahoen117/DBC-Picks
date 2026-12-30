import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { BlacktopProvider } from "../../functions/_shared/blacktop.ts";
import { type Db, dbFromEnv } from "../../functions/_shared/db.ts";
import { renderEmail, sendPendingEmails } from "../../functions/_shared/email.ts";
import { EspnProvider } from "../../functions/_shared/espn.ts";
import { jobHandler } from "../../functions/_shared/handler.ts";
import { classifyRace, type Fetch, type RaceRef } from "../../functions/_shared/provider.ts";
import { RaceData, raceDataFromEnv } from "../../functions/_shared/race-data.ts";
import { seasonsToSync, syncDaily, syncPendingResults } from "../../functions/_shared/sync.ts";

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), "utf8"));
const envOf = (vars: Record<string, string>) => (name: string) => vars[name];

function fakeFetch(routes: (url: URL, init?: RequestInit) => unknown): Fetch & { calls: string[] } {
  const calls: string[] = [];
  const fn = async (input: string, init?: RequestInit) => {
    calls.push(input);
    const body = routes(new URL(input), init);
    if (body instanceof Response) return body;
    if (body === undefined) return new Response("{}", { status: 404 });
    return Response.json(body);
  };
  return Object.assign(fn, { calls });
}

const standings = fixture("blacktop-standings");
function blacktopRoutes(url: URL, init?: RequestInit): unknown {
  assert.equal(new Headers(init?.headers).get("x-api-key"), "test-key");
  const path = url.pathname.replace("/v1/nascar", "");
  if (path === "/events") return fixture("blacktop-events");
  if (path === "/events/e3/sessions/s3") return fixture("blacktop-session");
  if (path === "/standings/drivers") return url.searchParams.get("year") === "2026" ? standings : undefined;
  if (path.startsWith("/teams/")) {
    const id = path.slice(7);
    return {
      id,
      name: `Team ${id.slice(1)}`,
      drivers: standings.filter((s: any) => s.teams[0].id === id).map((s: any) => ({
        id: s.id, firstName: s.firstName, lastName: s.lastName, teamSeasonParticipations: [{ id: "y", year: 2027 }],
      })).concat([{ id: `old-${id}`, firstName: "Old", lastName: "Driver", teamSeasonParticipations: [{ id: "x", year: 2025 }] }]),
    };
  }
  return undefined;
}

function espnRoutes(url: URL): unknown {
  const dates = url.searchParams.get("dates")!;
  if (dates === "2027") return fixture("espn-2027");
  if (dates.startsWith("2026")) return fixture("espn-2026");
  return { events: [] };
}

function fakeDb(responses: Record<string, unknown> = {}): Db & { calls: [string, any][] } {
  const calls: [string, any][] = [];
  return {
    calls,
    async rpc<T>(name: string, args: Record<string, unknown> = {}) {
      calls.push([name, args]);
      const r = responses[name];
      return (typeof r === "function" ? r(args) : r ?? { errors: [] }) as T;
    },
  };
}

const daytona: RaceRef = {
  name: "Daytona 500", kind: "points", race_date: "2027-02-21", starts_at: "2027-02-21T19:30:00Z", year: 2027,
  provider_ids: { blacktop: { external_id: "e3", metadata: { session_id: "s3" } } },
};

test("classifies exhibition races by name", () => {
  assert.equal(classifyRace("Wheatley Vodka Clash"), "clash");
  assert.equal(classifyRace("Duel #2"), "duel");
  assert.equal(classifyRace("NASCAR Cup Series All Star Race"), "all_star");
  assert.equal(classifyRace("All-Star Open"), "all_star_open");
  assert.equal(classifyRace("Daytona 500"), "points");
});

test("Blacktop schedule uses the race session", async () => {
  const races = await new BlacktopProvider("test-key", fakeFetch(blacktopRoutes), 0).getSchedule(2027);
  assert.equal(races.length, 5);
  assert.equal(races[0].kind, "clash");
  assert.equal(races[0].race_date, "2027-02-13");
  assert.equal(races[0].starts_at, "2027-02-14T01:00:00.000Z");
  assert.deepEqual(races[0].metadata, { session_id: "s1" });
  assert.equal(races[1].starts_at, null);
  assert.equal(races[1].race_date, "2027-02-18");
  assert.ok(races.some((r) => r.kind === "all_star" && r.starts_at === null));
});

test("Blacktop results keep retirements and mark non-starters", async () => {
  const out = await new BlacktopProvider("test-key", fakeFetch(blacktopRoutes), 0).getResults(daytona);
  const results = out.results!;
  assert.equal(results.find((r) => r.finish_position === 1)!.full_name, "Tyler Reddick");
  assert.equal(results[0].car_number, "01");
  const dsq = results.find((r) => r.external_id === "dx")!;
  assert.equal(dsq.did_race, true);
  assert.equal(dsq.finish_position, 42);
  assert.equal(results.find((r) => r.external_id === "dy")!.did_race, false);
});

test("Blacktop waits for a complete final field", async () => {
  const partial = fixture("blacktop-session");
  partial.results = partial.results.slice(0, 5);
  const live = { ...fixture("blacktop-session"), status: "ongoing" };
  for (const body of [partial, live]) {
    const out = await new BlacktopProvider("test-key", fakeFetch(() => body), 0).getResults(daytona);
    assert.equal(out.results, null);
  }
});

test("Blacktop roster comes from this season's team lineups", async () => {
  const roster = await new BlacktopProvider("test-key", fakeFetch(blacktopRoutes), 0).getRoster(2027);
  assert.equal(roster.length, 40);
  assert.ok(roster.every((d) => d.team?.startsWith("Team")));
  assert.ok(!roster.some((d) => d.external_id.startsWith("old-")));
});

test("ESPN schedule treats midnight Eastern as unannounced", async () => {
  const races = await new EspnProvider(fakeFetch(espnRoutes)).getSchedule(2027);
  assert.equal(races.length, 40);
  assert.equal(races.filter((r) => r.kind === "points").length, 36);
  assert.equal(races[3].starts_at, "2027-02-21T19:30:00.000Z");
  assert.equal(races[4].starts_at, null);
  assert.equal(races[4].track, "Atlanta");
});

test("ESPN finds a race mapped only to Blacktop", async () => {
  const ref = { ...daytona, race_date: "2026-02-15", starts_at: "2026-02-15T18:30:00Z", year: 2026 };
  const out = await new EspnProvider(fakeFetch(espnRoutes)).getResults(ref);
  assert.equal(out.external_id, "202602150001");
  assert.equal(out.results!.filter((r) => !r.did_race).length, 4);
  assert.equal(out.results!.find((r) => r.finish_position === 1)!.full_name, "Tyler Reddick");
});

test("ESPN roster uses recent races from last season before the new one starts", async () => {
  const roster = await new EspnProvider(fakeFetch(espnRoutes)).getRoster(2027);
  assert.ok(roster.length >= 36);
});

test("provider choice follows the environment", () => {
  assert.deepEqual(raceDataFromEnv(envOf({ BLACKTOP_API_KEY: "k" })).providers.map((p) => p.name), ["blacktop", "espn"]);
  assert.deepEqual(raceDataFromEnv(envOf({})).providers.map((p) => p.name), ["espn"]);
  assert.deepEqual(raceDataFromEnv(envOf({ RACE_DATA_PROVIDER: "espn", BLACKTOP_API_KEY: "k" })).providers.map((p) => p.name), ["espn"]);
  assert.throws(() => raceDataFromEnv(envOf({ RACE_DATA_FALLBACK: "none" })));
});

test("daily sync falls back to ESPN when Blacktop fails", async () => {
  const data = new RaceData([
    new BlacktopProvider("bad", fakeFetch(() => new Response("{}", { status: 401 })), 0),
    new EspnProvider(fakeFetch(espnRoutes)),
  ]);
  const db = fakeDb({ get_game_time: "2026-12-29T12:00:00Z", races_awaiting_results: [] });
  const report = await syncDaily(db, data, envOf({}));
  assert.deepEqual(report.errors, []);
  const schedule = db.calls.find(([n]) => n === "sync_schedule")![1];
  assert.equal(schedule.p_provider, "espn");
  assert.equal(schedule.p_year, 2027);
  assert.ok(db.calls.some(([n]) => n === "sync_roster"));
});

test("results sync records final results once", async () => {
  const data = new RaceData([new BlacktopProvider("test-key", fakeFetch(blacktopRoutes), 0)]);
  const db = fakeDb({ races_awaiting_results: [{ ...daytona, race_id: "r1" }] });
  const report = await syncPendingResults(db, data);
  assert.deepEqual(report.errors, []);
  const saved = db.calls.filter(([n]) => n === "sync_results");
  assert.equal(saved.length, 1);
  assert.equal(saved[0][1].p_race_id, "r1");
});

test("seasons to sync", () => {
  assert.deepEqual(seasonsToSync(new Date("2026-12-29"), envOf({})), [2027]);
  assert.deepEqual(seasonsToSync(new Date("2027-06-01"), envOf({})), [2027]);
  assert.deepEqual(seasonsToSync(new Date("2027-11-20"), envOf({})), [2027, 2028]);
});

const note = (kind: string, payload: Record<string, unknown> = {}) => ({
  id: "n1", kind, email: "a@example.test", display_name: "Ann", attempts: 1,
  payload: { league_name: "DBC <Picks>", race_name: "Daytona 500", expires_at: "2027-02-20T17:00:00Z", locks_at: "2027-02-21T19:30:00Z", ...payload },
});

test("emails render for every kind", () => {
  for (const kind of ["turn_started", "turn_expiring", "skipped", "lock_reminder", "results", "late_results", "job_failed"]) {
    const email = renderEmail(note(kind, { outcome: "finished", driver_name: "Tyler Reddick", finish_position: 1, points: 9 }), "https://picks.test");
    assert.ok(email.subject && email.text.includes("https://picks.test"));
    assert.ok(!email.html.includes("<Picks>"));
  }
  assert.match(renderEmail(note("results", { outcome: "no_pick", points: 0 }), "").text, /didn't make a pick/);
});

test("sending emails reports each outcome", async () => {
  const db = fakeDb({ claim_notifications: [note("turn_started"), { ...note("skipped"), id: "n2" }] });
  const fetcher = fakeFetch((_url, init) => {
    const headers = new Headers(init?.headers);
    assert.equal(headers.get("authorization"), "Bearer re_test");
    return headers.get("idempotency-key") === "notification-n2" ? new Response("nope", { status: 422 }) : { id: "x" };
  });
  const report = await sendPendingEmails(db, envOf({ RESEND_API_KEY: "re_test", EMAIL_FROM: "Picks <picks@example.test>" }), fetcher, 0);
  assert.equal(report.details.sent, 1);
  assert.equal(report.errors.length, 1);
  const finished = db.calls.filter(([n]) => n === "finish_notification").map(([, a]) => a.p_error);
  assert.equal(finished[0], null);
  assert.match(finished[1], /422/);
});

test("job handler requires the secret and records failures", async () => {
  const db = fakeDb({ start_job_run: 7 });
  const handler = jobHandler(() => "test_job", async () => { throw new Error("boom"); }, envOf({ CRON_SECRET: "s3cret" }), db);
  const denied = await handler(new Request("http://x", { method: "POST" }));
  assert.equal(denied.status, 401);
  const res = await handler(new Request("http://x", { method: "POST", headers: { "x-cron-secret": "s3cret" }, body: "{}" }));
  assert.equal(res.status, 500);
  assert.deepEqual(db.calls.at(-1), ["finish_job_run", { p_id: 7, p_details: {}, p_error: "boom" }]);
});

test("database calls use the secret key when present and the legacy key otherwise", async () => {
  const seen: Headers[] = [];
  const fetcher = fakeFetch((_url, init) => {
    seen.push(new Headers(init?.headers));
    return 1;
  });
  const url = "http://db.test";
  await dbFromEnv(envOf({ SUPABASE_URL: url, SUPABASE_SECRET_KEYS: '{"default":"sb_secret_x"}', SUPABASE_SERVICE_ROLE_KEY: "legacy" }), fetcher).rpc("f");
  await dbFromEnv(envOf({ SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: "legacy" }), fetcher).rpc("f");
  assert.equal(seen[0].get("apikey"), "sb_secret_x");
  assert.equal(seen[0].get("authorization"), null);
  assert.equal(seen[1].get("authorization"), "Bearer legacy");
});
