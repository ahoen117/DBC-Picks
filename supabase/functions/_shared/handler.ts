import { type Db, dbFromEnv } from "./db.ts";
import type { Env } from "./race-data.ts";
import type { SyncReport } from "./sync.ts";

export type Job = (body: Record<string, unknown>, db: Db, env: Env) => Promise<SyncReport>;

function sameSecret(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

// Runs a scheduled job for callers that know CRON_SECRET and records the outcome in job_runs.
export function jobHandler(
  jobName: (body: Record<string, unknown>) => string,
  job: Job,
  env: Env,
  db?: Db,
): (req: Request) => Promise<Response> {
  return async (req) => {
    const secret = env("CRON_SECRET");
    if (!secret || !sameSecret(req.headers.get("x-cron-secret") ?? "", secret)) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (req.method !== "POST") return Response.json({ error: "Use POST" }, { status: 405 });

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const client = db ?? dbFromEnv(env);
    const runId = typeof body.job_run_id === "number"
      ? body.job_run_id
      : await client.rpc<number>("start_job_run", { p_job_name: jobName(body) });

    let details: Record<string, unknown> = {};
    let error: string | null = null;
    try {
      const report = await job(body, client, env);
      details = report.details;
      if (report.errors.length) error = report.errors.join("\n");
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
    await client.rpc("finish_job_run", { p_id: runId, p_details: details, p_error: error });
    return Response.json({ ok: error === null, details, error }, { status: error ? 500 : 200 });
  };
}
