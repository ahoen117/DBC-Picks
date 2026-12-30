import type { Fetch } from "./provider.ts";
import type { Env } from "./race-data.ts";

export interface Db {
  rpc<T>(name: string, args?: Record<string, unknown>): Promise<T>;
}

// Prefers the project's secret key and falls back to the legacy service role key.
function serviceKey(env: Env): string | undefined {
  const keys = env("SUPABASE_SECRET_KEYS");
  if (keys) {
    try {
      const parsed = JSON.parse(keys) as Record<string, string>;
      const key = parsed.default ?? Object.values(parsed)[0];
      if (key) return key;
    } catch {
      // Fall through to the legacy key.
    }
  }
  return env("SUPABASE_SERVICE_ROLE_KEY");
}

export function dbFromEnv(env: Env, fetcher: Fetch = fetch): Db {
  const url = env("SUPABASE_URL");
  const key = serviceKey(env);
  if (!url || !key) throw new Error("SUPABASE_URL and a Supabase secret key must be set");
  const headers: Record<string, string> = { apikey: key, "Content-Type": "application/json" };
  if (!key.startsWith("sb_")) headers.Authorization = `Bearer ${key}`;
  return {
    async rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
      const res = await fetcher(`${url}/rest/v1/rpc/${name}`, {
        method: "POST",
        headers,
        body: JSON.stringify(args),
        signal: AbortSignal.timeout(60000),
      });
      const text = await res.text();
      if (!res.ok) throw new Error(`${name} failed with ${res.status}: ${text.slice(0, 300)}`);
      return (text ? JSON.parse(text) : null) as T;
    },
  };
}
