// ESPN's public scoreboard, the feed legacy/DBC-Picks.py used. Fallback for the free pilot.
import {
  classifyRace,
  easternParts,
  type Fetch,
  getJson,
  isCompleteField,
  matchRace,
  normalizeResults,
  type ProviderDriver,
  ProviderError,
  type ProviderOutcome,
  type ProviderRace,
  type ProviderResult,
  type RaceDataProvider,
  type RaceRef,
  type RaceStatus,
  sortRaces,
  toIso,
} from "./provider.ts";

interface Status {
  type?: { name?: string; state?: string; completed?: boolean };
}
interface Competitor {
  id: string;
  order?: number;
  athlete?: { fullName?: string; displayName?: string };
}
interface Event {
  id: string;
  date: string;
  name: string;
  status?: Status;
  competitions?: { date?: string; timeValid?: boolean; status?: Status; competitors?: Competitor[] }[];
}
interface Scoreboard {
  events?: Event[];
}

const BASE = "https://site.api.espn.com/apis/site/v2/sports/racing/nascar-premier/scoreboard";

function status(event: Event): RaceStatus {
  const type = event.competitions?.[0]?.status?.type ?? event.status?.type;
  const name = type?.name ?? "";
  if (/CANCEL/.test(name)) return "cancelled";
  if (/POSTPONE/.test(name)) return "postponed";
  if (type?.completed) return "completed";
  if (type?.state === "in") return "in_progress";
  return "scheduled";
}

export function parseEspnEvent(event: Event): ProviderRace | null {
  const competition = event.competitions?.[0];
  const when = toIso(event.date ?? competition?.date);
  if (!when) return null;
  const local = easternParts(when);
  // ESPN marks unannounced start times as midnight Eastern.
  const known = competition?.timeValid !== false && local.time !== "00:00";
  const track = event.name.match(/\bat (.+)$/i)?.[1] ?? null;
  return {
    external_id: event.id,
    name: event.name,
    track,
    kind: classifyRace(event.name),
    race_date: local.date,
    starts_at: known ? when : null,
    status: status(event),
    metadata: {},
  };
}

function driverOf(c: Competitor): ProviderDriver | null {
  const name = c.athlete?.fullName ?? c.athlete?.displayName;
  if (!c.id || !name) return null;
  return { external_id: String(c.id), full_name: name, car_number: null, team: null };
}

export function parseEspnResults(event: Event): ProviderResult[] {
  const rows: ProviderResult[] = [];
  for (const c of event.competitions?.[0]?.competitors ?? []) {
    const driver = driverOf(c);
    if (!driver) continue;
    // Entries without a finishing order did not start.
    const started = typeof c.order === "number" && c.order > 0;
    rows.push({ ...driver, finish_position: started ? c.order! : null, did_race: started, status: null });
  }
  return normalizeResults(rows);
}

export class EspnProvider implements RaceDataProvider {
  readonly name = "espn" as const;
  private fetcher: Fetch;
  private seasons = new Map<number, Promise<Event[]>>();

  constructor(fetcher: Fetch = fetch) {
    this.fetcher = fetcher;
  }

  private async events(dates: string): Promise<Event[]> {
    const res = await getJson<Scoreboard>(this.fetcher, `${BASE}?dates=${dates}&limit=100`);
    if (!Array.isArray(res.events)) throw new ProviderError("Unexpected ESPN scoreboard response");
    return res.events;
  }

  private season(year: number): Promise<Event[]> {
    let cached = this.seasons.get(year);
    if (!cached) {
      cached = this.events(String(year));
      this.seasons.set(year, cached);
      cached.catch(() => this.seasons.delete(year));
    }
    return cached;
  }

  async getSchedule(year: number): Promise<ProviderRace[]> {
    const events = await this.season(year);
    return sortRaces(events.map(parseEspnEvent).filter((r): r is ProviderRace => r !== null));
  }

  // Drivers from the three most recent finished points races.
  async getRoster(year: number): Promise<ProviderDriver[]> {
    const finished = (events: Event[]) =>
      events
        .filter((e) => status(e) === "completed" && classifyRace(e.name) === "points")
        .sort((a, b) => b.date.localeCompare(a.date));
    let recent = finished(await this.season(year)).slice(0, 3);
    if (recent.length < 3) recent = recent.concat(finished(await this.season(year - 1)).slice(0, 3 - recent.length));
    const roster = new Map<string, ProviderDriver>();
    for (const event of recent) {
      for (const r of parseEspnResults(event)) {
        if (r.did_race && !roster.has(r.external_id)) {
          roster.set(r.external_id, { external_id: r.external_id, full_name: r.full_name, car_number: null, team: null });
        }
      }
    }
    return [...roster.values()];
  }

  async getResults(race: RaceRef): Promise<ProviderOutcome> {
    const day = Date.parse(`${race.race_date}T00:00:00Z`);
    const fmt = (t: number) => new Date(t).toISOString().slice(0, 10).replaceAll("-", "");
    const events = await this.events(`${fmt(day - 3 * 86400000)}-${fmt(day + 3 * 86400000)}`);
    const known = race.provider_ids.espn?.external_id;
    let event = known ? events.find((e) => e.id === known) : undefined;
    if (!event) {
      const parsed = events.map(parseEspnEvent).filter((r): r is ProviderRace => r !== null);
      const match = matchRace(parsed, race);
      event = match && events.find((e) => e.id === match.external_id);
    }
    if (!event) throw new ProviderError(`ESPN has no race matching ${race.name}`);
    const info = parseEspnEvent(event)!;
    let results: ProviderResult[] | null = null;
    if (info.status === "completed") {
      const parsed = parseEspnResults(event);
      if (isCompleteField(race.kind, parsed)) results = parsed;
    }
    return { external_id: event.id, status: info.status, starts_at: info.starts_at, results };
  }
}
