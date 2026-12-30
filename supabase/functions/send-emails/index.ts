import { sendPendingEmails } from "../_shared/email.ts";
import { jobHandler } from "../_shared/handler.ts";

const env = (name: string) => Deno.env.get(name) || undefined;

Deno.serve(jobHandler(() => "send_emails", (_body, db, env) => sendPendingEmails(db, env), env));
