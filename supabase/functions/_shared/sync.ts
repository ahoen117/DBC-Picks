import type { Db } from "./db.ts";
import type { ProviderName, RaceRef } from "./provider.ts";
import type { Env, RaceData } from "./race-data.ts";

type PendingRace = RaceRef & { race_id: string };

interface SyncOutcome {
  errors?: unknown[];
  skipped?: boolean;
  [key: string]: unknown;
}

export interface SyncReport {
  details: Record<string, unknown>;
  errors: string[];
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

// The current season, plus next season from November on.
export function seasonsToSync(now: Date, env: Env): number[] {
  const fixed = env("RACE_SYNC_YEARS");
  if (fixed) return fixed.split(",").map((y) => Number(y.trim())).filter((y) => Number.isInteger(y) && y > 0);
  const start = Number(env("RACE_SYNC_START_YEAR") ?? 2027);
  const year = now.getUTCFullYear();
  const years = now.getUTCMonth() >= 10 ? [year, year + 1] : [year];
  const allowed = years.filter((y) => y >= start);
  return allowed.length ? allowed : [start];
}

function checkOutcome(label: string, outcome: SyncOutcome, errors: string[]) {
  if (outcome.errors?.length) errors.push(`${label}: ${JSON.stringify(outcome.errors)}`);
}

async function syncRaceResults(
  db: Db,
  data: RaceData,
  race: PendingRace,
  report: SyncReport,
  onlyProvider?: ProviderName,
): Promise<Record<string, unknown>> {
  const providers = onlyProvider ? data.providers.filter((p) => p.name === onlyProvider) : data.providers;
  const reasons: string[] = [];
  for (const provider of providers) {
    let outcome;
    try {
      outcome = await provider.getResults(race);
    } catch (err) {
      reasons.push(`${provider.name}: ${message(err)}`);
      continue;
    }
    const entry: Record<string, unknown> = { race: race.name, provider: provider.name, status: outcome.status };
    if (reasons.length) entry.fallback_reason = reasons.join("; ");
    if (outcome.results) {
      const saved = await db.rpc<SyncOutcome>("sync_results", {
        p_race_id: race.race_id,
        p_provider: provider.name,
        p_external_id: outcome.external_id,
        p_results: outcome.results,
      });
      checkOutcome(race.name, saved, report.errors);
      entry.saved = saved;
    } else if (!onlyProvider) {
      await db.rpc("sync_race_status", { p_race_id: race.race_id, p_starts_at: outcome.starts_at, p_status: outcome.status });
    }
    return entry;
  }
  throw new Error(reasons.join("; ") || "No provider available");
}

export async function syncPendingResults(db: Db, data: RaceData): Promise<SyncReport> {
  const report: SyncReport = { details: {}, errors: [] };
  const races = await db.rpc<PendingRace[]>("races_awaiting_results", { p_mode: "pending" });
  const done: unknown[] = [];
  for (const race of races) {
    try {
      done.push(await syncRaceResults(db, data, race, report));
    } catch (err) {
      report.errors.push(`${race.name}: ${message(err)}`);
    }
  }
  report.details.races = done;
  return report;
}

export async function syncDaily(db: Db, data: RaceData, env: Env): Promise<SyncReport> {
  const report: SyncReport = { details: {}, errors: [] };
  const now = new Date(await db.rpc<string>("get_game_time"));
  const years = seasonsToSync(now, env);
  report.details.providers = data.providers.map((p) => p.name);
  const seasons: Record<string, unknown>[] = [];
  // The roster follows the season in play, moving to next year in December.
  const rosterYear = now.getUTCMonth() === 11 ? years[years.length - 1] : years[0];

  for (const year of years) {
    const entry: Record<string, unknown> = { year };
    seasons.push(entry);
    try {
      const schedule = await data.run((p) => p.getSchedule(year), (races) => races.length > 0);
      entry.provider = schedule.provider;
      if (schedule.fallbackReason) entry.fallback_reason = schedule.fallbackReason;
      const saved = await db.rpc<SyncOutcome>("sync_schedule", {
        p_provider: schedule.provider,
        p_year: year,
        p_races: schedule.data,
      });
      entry.schedule = saved;
      if (saved.skipped || year !== rosterYear) continue;

      const roster = await data.run((p) => p.getRoster(year), (drivers) => drivers.length > 0);
      entry.roster_provider = roster.provider;
      if (roster.fallbackReason) entry.roster_fallback_reason = roster.fallbackReason;
      entry.roster = await db.rpc("sync_roster", { p_provider: roster.provider, p_year: year, p_drivers: roster.data });
    } catch (err) {
      report.errors.push(`${year}: ${message(err)}`);
    }
  }
  report.details.seasons = seasons;

  // Pick up corrections to recently finalized results.
  const rechecked: unknown[] = [];
  const recent = await db.rpc<PendingRace[]>("races_awaiting_results", { p_mode: "recheck" });
  for (const race of recent) {
    const provider = data.providers.find((p) => race.provider_ids[p.name]?.metadata?.results === true);
    if (!provider) continue;
    try {
      rechecked.push(await syncRaceResults(db, data, race, report, provider.name));
    } catch (err) {
      report.errors.push(`${race.name} recheck: ${message(err)}`);
    }
  }
  report.details.rechecked = rechecked;
  return report;
}
