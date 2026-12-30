// The one interface the rest of the app uses for race data.

export type ProviderName = "blacktop" | "espn";
export type RaceKind = "points" | "all_star" | "all_star_open" | "clash" | "duel" | "exhibition";
export type RaceStatus = "scheduled" | "in_progress" | "postponed" | "completed" | "cancelled";

export interface ProviderRace {
  external_id: string;
  name: string;
  track: string | null;
  kind: RaceKind;
  race_date: string;
  starts_at: string | null;
  status: RaceStatus;
  metadata: Record<string, unknown>;
}

export interface ProviderDriver {
  external_id: string;
  full_name: string;
  car_number: string | null;
  team: string | null;
}

export interface ProviderResult extends ProviderDriver {
  finish_position: number | null;
  did_race: boolean;
  status: string | null;
}

export interface RaceRef {
  name: string;
  kind: RaceKind;
  race_date: string;
  starts_at: string | null;
  year: number;
  provider_ids: Partial<Record<ProviderName, { external_id: string; metadata: Record<string, unknown> }>>;
}

export interface ProviderOutcome {
  external_id: string;
  status: RaceStatus;
  starts_at: string | null;
  // Null until the results are final.
  results: ProviderResult[] | null;
}

export interface RaceDataProvider {
  readonly name: ProviderName;
  getSchedule(year: number): Promise<ProviderRace[]>;
  getRoster(year: number): Promise<ProviderDriver[]>;
  getResults(race: RaceRef): Promise<ProviderOutcome>;
}

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export class ProviderError extends Error {
  status: number | undefined;
  constructor(message: string, status?: number) {
    super(message);
    this.name = "ProviderError";
    this.status = status;
  }
}

export async function getJson<T>(fetcher: Fetch, url: string, headers: Record<string, string> = {}): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await sleep(attempt * 1500);
    let res: Response;
    try {
      res = await fetcher(url, {
        headers: { Accept: "application/json", "User-Agent": "dbc-picks/1.0", ...headers },
        signal: AbortSignal.timeout(15000),
      });
    } catch (err) {
      lastError = err;
      continue;
    }
    if (res.ok) return (await res.json()) as T;
    await res.body?.cancel();
    const path = new URL(url).pathname;
    lastError = new ProviderError(`${path} returned ${res.status}`, res.status);
    if (res.status !== 429 && res.status < 500) break;
  }
  throw lastError;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function classifyRace(name: string): RaceKind {
  const n = name.toLowerCase();
  if (/all[\s-]?star/.test(n) && /\bopen\b/.test(n)) return "all_star_open";
  if (/all[\s-]?star/.test(n)) return "all_star";
  if (/\bclash\b/.test(n)) return "clash";
  if (/\bduels?\b/.test(n)) return "duel";
  if (/\bexhibition\b/.test(n)) return "exhibition";
  return "points";
}

const eastern = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export function easternParts(iso: string): { date: string; time: string } {
  const parts = Object.fromEntries(eastern.formatToParts(new Date(iso)).map((p) => [p.type, p.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

export function toIso(value: string | null | undefined): string | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function sortRaces(races: ProviderRace[]): ProviderRace[] {
  return races.sort((a, b) =>
    a.race_date.localeCompare(b.race_date) || (a.starts_at ?? "~").localeCompare(b.starts_at ?? "~")
  );
}

// Finds the same race in another provider's schedule.
export function matchRace(races: ProviderRace[], ref: RaceRef): ProviderRace | undefined {
  const day = (d: string) => Date.parse(`${d}T00:00:00Z`) / 86400000;
  const candidates = races
    .filter((r) => r.kind === ref.kind && Math.abs(day(r.race_date) - day(ref.race_date)) <= 3)
    .sort((a, b) => Math.abs(day(a.race_date) - day(ref.race_date)) - Math.abs(day(b.race_date) - day(ref.race_date)));
  if (candidates.length > 1 && ref.starts_at) {
    const t = Date.parse(ref.starts_at);
    const sameDay = candidates.filter((r) => r.race_date === candidates[0].race_date && r.starts_at);
    if (sameDay.length > 1) {
      return sameDay.sort((a, b) => Math.abs(Date.parse(a.starts_at!) - t) - Math.abs(Date.parse(b.starts_at!) - t))[0];
    }
  }
  return candidates[0];
}

// Gives unclassified finishers positions after the classified field and drops duplicates.
export function normalizeResults(rows: ProviderResult[]): ProviderResult[] {
  const seenDrivers = new Set<string>();
  const seenPositions = new Set<number>();
  const out: ProviderResult[] = [];
  const unclassified: ProviderResult[] = [];
  for (const row of rows) {
    if (seenDrivers.has(row.external_id)) continue;
    seenDrivers.add(row.external_id);
    if (!row.did_race) {
      out.push({ ...row, finish_position: null });
    } else if (row.finish_position && row.finish_position > 0 && !seenPositions.has(row.finish_position)) {
      seenPositions.add(row.finish_position);
      out.push(row);
    } else {
      unclassified.push(row);
    }
  }
  let next = Math.max(0, ...seenPositions);
  for (const row of unclassified) out.push({ ...row, finish_position: ++next });
  return out;
}

// Rejects a partial field so a half-published result cannot score every league.
export function isCompleteField(kind: RaceKind, results: ProviderResult[]): boolean {
  const finished = results.filter((r) => r.did_race && r.finish_position);
  const minimum = kind === "points" ? 25 : 10;
  return finished.length >= minimum && finished.some((r) => r.finish_position === 1);
}
