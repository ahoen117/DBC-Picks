// Blacktop Data: https://ocblacktop.com/api/nascar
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
  sleep,
  sortRaces,
  toIso,
} from "./provider.ts";

interface Page<T> {
  data: T[];
  meta?: { page: number; totalPages: number };
}
interface Session {
  id: string;
  name?: string;
  type: string;
  status: string;
  startTime: string | null;
}
interface Event {
  id: string;
  name: string;
  dateStart: string | null;
  dateEnd: string | null;
  status: string;
  location?: { name?: string | null } | null;
  schedule?: Session[] | null;
}
interface Person {
  id: string;
  firstName?: string | null;
  lastName?: string | null;
  number?: number | string | null;
}
interface TeamRef {
  id?: string;
  teamId?: string;
  name?: string | null;
  shortName?: string | null;
  team?: TeamRef;
}
interface Result extends Record<string, unknown> {
  position: string | number | null;
  laps?: number | null;
  driver: Person;
  carNumber?: string | null;
  team?: TeamRef | null;
  status?: string | null;
}
interface SessionDetail extends Session {
  results?: Result[] | null;
}
interface Standing extends Person {
  teams?: TeamRef[] | null;
}
interface TeamDetail {
  id: string;
  name?: string | null;
  shortName?: string | null;
  drivers?: (Person & { teamSeasonParticipations?: { year: number }[] })[] | null;
}

const BASE = "https://api.ocblacktop.com/v1/nascar";

function status(value: string | undefined): RaceStatus {
  switch ((value ?? "").toLowerCase()) {
    case "ongoing":
    case "interrupted":
      return "in_progress";
    case "completed":
      return "completed";
    case "cancelled":
    case "canceled":
      return "cancelled";
    case "postponed":
      return "postponed";
    default:
      return "scheduled";
  }
}

function fullName(p: Person): string {
  return [p.firstName, p.lastName].filter(Boolean).join(" ").trim();
}

function carNumber(value: string | number | null | undefined): string | null {
  return value === null || value === undefined || value === "" ? null : String(value);
}

function teamOf(ref: TeamRef | null | undefined): { id: string | null; name: string | null } {
  const t = ref?.team ?? ref;
  return { id: t?.id ?? ref?.teamId ?? null, name: t?.name ?? t?.shortName ?? null };
}

function raceSession(event: Event): Session | undefined {
  const races = (event.schedule ?? []).filter((s) => s.type === "race");
  return races[races.length - 1];
}

export function parseBlacktopEvent(event: Event): ProviderRace | null {
  const session = raceSession(event);
  const startsAt = toIso(session?.startTime);
  const fallbackDate = (event.dateEnd ?? event.dateStart)?.slice(0, 10);
  const raceDate = startsAt ? easternParts(startsAt).date : fallbackDate;
  if (!raceDate) return null;
  return {
    external_id: event.id,
    name: event.name,
    track: event.location?.name ?? null,
    kind: classifyRace(event.name),
    race_date: raceDate,
    starts_at: startsAt,
    status: status(session?.status ?? event.status),
    metadata: session ? { session_id: session.id } : {},
  };
}

const NOT_STARTED = /^(dns|dnq|wd|wdn|withdrawn|did not start|did not qualify|not started)$/i;

export function parseBlacktopResults(rows: Result[]): ProviderResult[] {
  const parsed: ProviderResult[] = [];
  for (const row of rows) {
    if (!row.driver?.id || !fullName(row.driver)) continue;
    const raw = String(row.position ?? "").trim();
    const position = /^\d+$/.test(raw) ? Number(raw) : null;
    const notStarted = NOT_STARTED.test(raw) || NOT_STARTED.test((row.status ?? "").trim());
    parsed.push({
      external_id: row.driver.id,
      full_name: fullName(row.driver),
      car_number: carNumber(row.carNumber ?? row.driver.number),
      team: teamOf(row.team).name,
      finish_position: position,
      did_race: !notStarted,
      status: row.status ?? (position === null && raw ? raw : null),
    });
  }
  return normalizeResults(parsed);
}

export class BlacktopProvider implements RaceDataProvider {
  readonly name = "blacktop" as const;
  private apiKey: string;
  private fetcher: Fetch;
  private spacingMs: number;
  private lastCall = 0;
  private schedules = new Map<number, Promise<ProviderRace[]>>();

  // The free tier allows 60 requests a minute, so calls are spaced out.
  constructor(apiKey: string, fetcher: Fetch = fetch, spacingMs = 1100) {
    this.apiKey = apiKey;
    this.fetcher = fetcher;
    this.spacingMs = spacingMs;
  }

  private async get<T>(path: string): Promise<T> {
    const wait = this.lastCall + this.spacingMs - Date.now();
    if (wait > 0) await sleep(wait);
    this.lastCall = Date.now();
    return getJson<T>(this.fetcher, BASE + path, { "x-api-key": this.apiKey });
  }

  getSchedule(year: number): Promise<ProviderRace[]> {
    let cached = this.schedules.get(year);
    if (!cached) {
      cached = this.loadSchedule(year);
      this.schedules.set(year, cached);
      cached.catch(() => this.schedules.delete(year));
    }
    return cached;
  }

  private async loadSchedule(year: number): Promise<ProviderRace[]> {
    const events: Event[] = [];
    for (let page = 1; page <= 4; page++) {
      const res = await this.get<Page<Event>>(`/events?year=${year}&limit=50&page=${page}`);
      if (!Array.isArray(res.data)) throw new ProviderError("Unexpected Blacktop events response");
      events.push(...res.data);
      if (!res.meta || page >= res.meta.totalPages) break;
    }
    return sortRaces(events.map(parseBlacktopEvent).filter((r): r is ProviderRace => r !== null));
  }

  private async standings(year: number): Promise<Standing[]> {
    try {
      const rows = await this.get<Standing[] | Page<Standing>>(`/standings/drivers?year=${year}`);
      return Array.isArray(rows) ? rows : rows.data ?? [];
    } catch (err) {
      if (err instanceof ProviderError && err.status === 404) return [];
      throw err;
    }
  }

  // Team lineups for the season. Before the season starts, last season's teams are checked for this year's lineup.
  async getRoster(year: number): Promise<ProviderDriver[]> {
    const current = await this.standings(year);
    const source = current.length >= 20 ? current : await this.standings(year - 1);

    const teams = new Map<string, string | null>();
    for (const row of source) {
      for (const ref of row.teams ?? []) {
        const t = teamOf(ref);
        if (t.id) teams.set(t.id, t.name);
      }
    }

    const roster = new Map<string, ProviderDriver>();
    const numbers = new Map(source.map((s) => [s.id, carNumber(s.number)]));
    for (const [teamId, teamName] of [...teams].slice(0, 30)) {
      const team = await this.get<TeamDetail>(`/teams/${encodeURIComponent(teamId)}`);
      for (const d of team.drivers ?? []) {
        if (!d.teamSeasonParticipations?.some((p) => p.year === year) || !fullName(d)) continue;
        roster.set(d.id, {
          external_id: d.id,
          full_name: fullName(d),
          car_number: carNumber(d.number) ?? numbers.get(d.id) ?? null,
          team: team.name ?? team.shortName ?? teamName,
        });
      }
    }

    // Fill in from the standings when lineups are missing or thin.
    const fill = current.length >= 20 ? current : roster.size >= 20 ? [] : source.slice(0, 40);
    for (const s of fill) {
      if (roster.has(s.id) || !fullName(s)) continue;
      const last = s.teams?.[s.teams.length - 1];
      roster.set(s.id, {
        external_id: s.id,
        full_name: fullName(s),
        car_number: carNumber(s.number),
        team: teamOf(last).name,
      });
    }
    return [...roster.values()];
  }

  async getResults(race: RaceRef): Promise<ProviderOutcome> {
    const known = race.provider_ids.blacktop;
    let eventId = known?.external_id;
    let sessionId = known?.metadata?.session_id as string | undefined;
    if (!eventId) {
      const match = matchRace(await this.getSchedule(race.year), race);
      if (!match) throw new ProviderError(`Blacktop has no race matching ${race.name}`);
      eventId = match.external_id;
      sessionId = match.metadata.session_id as string | undefined;
    }
    if (!sessionId) {
      const sessions = await this.get<Session[]>(`/events/${encodeURIComponent(eventId)}/sessions`);
      const races = sessions.filter((s) => s.type === "race");
      sessionId = races[races.length - 1]?.id;
      if (!sessionId) return { external_id: eventId, status: "scheduled", starts_at: null, results: null };
    }
    const session = await this.get<SessionDetail>(
      `/events/${encodeURIComponent(eventId)}/sessions/${encodeURIComponent(sessionId)}`,
    );
    const state = status(session.status);
    let results: ProviderResult[] | null = null;
    if (state === "completed" && session.results?.length) {
      const parsed = parseBlacktopResults(session.results);
      if (isCompleteField(race.kind, parsed)) results = parsed;
    }
    return { external_id: eventId, status: state, starts_at: toIso(session.startTime), results };
  }
}
