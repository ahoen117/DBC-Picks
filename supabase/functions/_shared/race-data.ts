import { BlacktopProvider } from "./blacktop.ts";
import { EspnProvider } from "./espn.ts";
import { type Fetch, ProviderError, type ProviderName, type RaceDataProvider } from "./provider.ts";

export type Env = (name: string) => string | undefined;

export interface Sourced<T> {
  provider: ProviderName;
  data: T;
  fallbackReason?: string;
}

// Tries the primary provider and falls back to the next one when it fails.
export class RaceData {
  readonly providers: RaceDataProvider[];

  constructor(providers: RaceDataProvider[]) {
    if (!providers.length) throw new ProviderError("No race data provider is configured");
    this.providers = providers;
  }

  async run<T>(call: (p: RaceDataProvider) => Promise<T>, accept: (data: T) => boolean = () => true): Promise<Sourced<T>> {
    const reasons: string[] = [];
    for (const provider of this.providers) {
      try {
        const data = await call(provider);
        if (accept(data)) {
          return { provider: provider.name, data, fallbackReason: reasons.length ? reasons.join("; ") : undefined };
        }
        reasons.push(`${provider.name}: empty response`);
      } catch (err) {
        reasons.push(`${provider.name}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    throw new ProviderError(reasons.join("; "));
  }
}

// RACE_DATA_PROVIDER is blacktop (default) or espn. RACE_DATA_FALLBACK=none turns off the ESPN fallback.
export function raceDataFromEnv(env: Env, fetcher: Fetch = fetch): RaceData {
  const choice = (env("RACE_DATA_PROVIDER") ?? "blacktop").toLowerCase();
  if (choice === "espn") return new RaceData([new EspnProvider(fetcher)]);
  if (choice !== "blacktop") throw new ProviderError(`Unknown RACE_DATA_PROVIDER ${choice}`);

  const fallback = (env("RACE_DATA_FALLBACK") ?? "espn").toLowerCase() !== "none";
  const key = env("BLACKTOP_API_KEY");
  const providers: RaceDataProvider[] = [];
  if (key) providers.push(new BlacktopProvider(key, fetcher));
  else if (!fallback) throw new ProviderError("BLACKTOP_API_KEY is not set");
  if (fallback) providers.push(new EspnProvider(fetcher));
  return new RaceData(providers);
}
