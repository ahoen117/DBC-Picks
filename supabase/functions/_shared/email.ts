import type { Db } from "./db.ts";
import { type Fetch, sleep } from "./provider.ts";
import type { Env } from "./race-data.ts";
import type { SyncReport } from "./sync.ts";

export interface Notification {
  id: string;
  kind: string;
  email: string;
  display_name: string | null;
  payload: Record<string, unknown>;
  attempts: number;
}

export interface Email {
  subject: string;
  text: string;
  html: string;
}

const when = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  weekday: "short",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZoneName: "short",
});

function time(value: unknown): string {
  const d = new Date(String(value ?? ""));
  return Number.isNaN(d.getTime()) ? "soon" : when.format(d);
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

function resultLine(p: Record<string, unknown>): string {
  const points = Number(p.points ?? 0);
  const scored = `You scored ${points} point${points === 1 ? "" : "s"}.`;
  if (p.outcome === "no_pick") return `You didn't make a pick. ${scored}`;
  if (p.outcome === "did_not_race") return `${p.driver_name ?? "Your driver"} didn't race. ${scored}`;
  return `${p.driver_name ?? "Your driver"} finished ${p.finish_position}. ${scored}`;
}

export function renderEmail(n: Notification, siteUrl: string): Email {
  const p = n.payload ?? {};
  const league = String(p.league_name ?? "your league");
  const race = String(p.race_name ?? "the race");
  let subject: string;
  let body: string;
  switch (n.kind) {
    case "turn_started":
      subject = `Your turn to pick for ${race}`;
      body = `It's your turn in ${league}. Pick a driver for ${race} by ${time(p.expires_at)}.`;
      break;
    case "turn_expiring":
      subject = `Your turn ends soon for ${race}`;
      body = `Your turn in ${league} for ${race} ends at ${time(p.expires_at)}.`;
      break;
    case "skipped":
      subject = `You were skipped for ${race}`;
      body = `Your turn in ${league} ran out. You can still take any available driver for ${race} until ${time(p.locks_at)}.`;
      break;
    case "lock_reminder":
      subject = `Picks lock soon for ${race}`;
      body = `You don't have a pick in ${league} for ${race} yet. Picks lock at ${time(p.locks_at)}.`;
      break;
    case "results":
      subject = `Results are in for ${race}`;
      body = `${league}: ${resultLine(p)}`;
      break;
    case "late_results":
      subject = `Results are late for ${race}`;
      body = `Final results for ${race} haven't arrived. Leagues are waiting. You can enter the results by hand in site admin.`;
      break;
    case "job_failed":
      subject = `Job failed: ${p.job_name}`;
      body = `The ${p.job_name} job failed: ${p.error}`;
      break;
    default:
      throw new Error(`Unknown email kind ${n.kind}`);
  }
  const greeting = `Hi ${n.display_name || "there"},`;
  const optional = ["turn_expiring", "skipped", "lock_reminder", "results"].includes(n.kind);
  const footer = optional ? "You can turn off this email in your account settings." : "";
  const text = [greeting, body, siteUrl, footer].filter(Boolean).join("\n\n");
  const html = [
    `<p>${escapeHtml(greeting)}</p>`,
    `<p>${escapeHtml(body)}</p>`,
    siteUrl ? `<p><a href="${escapeHtml(siteUrl)}">Open Stock Car Picks</a></p>` : "",
    footer ? `<p style="color:#666;font-size:12px">${footer}</p>` : "",
  ].join("");
  return { subject, text, html };
}

export async function sendPendingEmails(db: Db, env: Env, fetcher: Fetch = fetch, spacingMs = 550): Promise<SyncReport> {
  const key = env("RESEND_API_KEY");
  const from = env("EMAIL_FROM");
  if (!key || !from) throw new Error("RESEND_API_KEY and EMAIL_FROM must be set");
  const siteUrl = env("SITE_URL") ?? "";

  const batch = await db.rpc<Notification[]>("claim_notifications", { p_limit: 40 });
  let sent = 0;
  const errors: string[] = [];
  for (const [i, n] of batch.entries()) {
    // Stay under Resend's default rate limit.
    if (i > 0 && spacingMs > 0) await sleep(spacingMs);
    let error: string | null = null;
    try {
      const email = renderEmail(n, siteUrl);
      const res = await fetcher("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
          "Idempotency-Key": `notification-${n.id}`,
        },
        body: JSON.stringify({ from, to: [n.email], ...email }),
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) error = `Resend returned ${res.status}: ${(await res.text()).slice(0, 200)}`;
      else await res.body?.cancel();
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
    await db.rpc("finish_notification", { p_id: n.id, p_error: error });
    if (error) errors.push(`${n.kind}: ${error}`);
    else sent++;
  }
  return { details: { claimed: batch.length, sent }, errors };
}
