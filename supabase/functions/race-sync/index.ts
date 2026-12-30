import { jobHandler } from "../_shared/handler.ts";
import { raceDataFromEnv } from "../_shared/race-data.ts";
import { syncDaily, syncPendingResults } from "../_shared/sync.ts";

const env = (name: string) => Deno.env.get(name) || undefined;

Deno.serve(jobHandler(
  (body) => (body.mode === "results" ? "results_sync" : "schedule_sync"),
  async (body, db, env) => {
    const data = raceDataFromEnv(env);
    if (body.mode === "results") return syncPendingResults(db, data);
    if (body.mode === undefined || body.mode === "schedule") return syncDaily(db, data, env);
    throw new Error(`Unknown mode ${body.mode}`);
  },
  env,
));
