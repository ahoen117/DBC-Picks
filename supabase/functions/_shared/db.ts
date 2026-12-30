import type { Fetch } from "./provider.ts";
import type { Env } from "./race-data.ts";

export interface Db {
  rpc<T>(name: string, args?: Record<string, unknown>): Promise<T>;
}

export function dbFromEnv(env: Env, fetcher: Fetch = fetch): Db {
  const url = env("SUPABASE_URL");
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set");
  return {
    async rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
      const res = await fetcher(`${url}/rest/v1/rpc/${name}`, {
        method: "POST",
        headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify(args),
        signal: AbortSignal.timeout(60000),
      });
      const text = await res.text();
      if (!res.ok) throw new Error(`${name} failed with ${res.status}: ${text.slice(0, 300)}`);
      return (text ? JSON.parse(text) : null) as T;
    },
  };
}
