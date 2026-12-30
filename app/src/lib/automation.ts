import { rpc, unwrap, type Row, type View } from './db.ts'
import type { DbClient } from './supabase.ts'

export type EmailPreferences = Omit<Row<'email_preferences'>, 'user_id'>
export type JobHealth = View<'job_health'>

export async function loadEmailPreferences(client: DbClient, userId: string): Promise<EmailPreferences> {
  const row = await unwrap(
    client.from('email_preferences').select('turn_expiring, skipped, lock_reminder, results').eq('user_id', userId).maybeSingle(),
  )
  return row ?? { turn_expiring: true, skipped: true, lock_reminder: true, results: true }
}

export async function saveEmailPreferences(client: DbClient, prefs: EmailPreferences): Promise<void> {
  await rpc(client, 'set_email_preferences', {
    p_turn_expiring: prefs.turn_expiring,
    p_skipped: prefs.skipped,
    p_lock_reminder: prefs.lock_reminder,
    p_results: prefs.results,
  })
}

export function loadJobHealth(client: DbClient): Promise<JobHealth[]> {
  return unwrap(client.from('job_health').select('job_name, last_run_at, last_status, last_error').order('job_name'))
}
