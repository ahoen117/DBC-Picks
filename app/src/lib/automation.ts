import { DbError, isMissing, untyped } from './db.ts'
import type { DbClient } from './supabase.ts'

export type EmailPreferences = {
  turn_expiring: boolean
  skipped: boolean
  lock_reminder: boolean
  results: boolean
}

export type JobHealth = {
  job_name: string
  last_run_at: string | null
  last_status: string | null
  last_error: string | null
}

// Both loaders return null when the automation objects are not installed.
export async function loadEmailPreferences(client: DbClient, userId: string): Promise<EmailPreferences | null> {
  const { data, error } = await untyped(client)
    .from('email_preferences')
    .select('user_id, turn_expiring, skipped, lock_reminder, results')
    .eq('user_id', userId)
    .maybeSingle()
  if (isMissing(error)) return null
  if (error) throw new DbError(error.message, error.code)
  const row = (data ?? {}) as Partial<Record<keyof EmailPreferences, boolean | null>>
  return {
    turn_expiring: row.turn_expiring ?? true,
    skipped: row.skipped ?? true,
    lock_reminder: row.lock_reminder ?? true,
    results: row.results ?? true,
  }
}

export async function saveEmailPreferences(client: DbClient, prefs: EmailPreferences): Promise<boolean> {
  const { error } = await untyped(client).rpc('set_email_preferences', {
    p_turn_expiring: prefs.turn_expiring,
    p_skipped: prefs.skipped,
    p_lock_reminder: prefs.lock_reminder,
    p_results: prefs.results,
  })
  if (isMissing(error)) return false
  if (error) throw new DbError(error.message, error.code)
  return true
}

export async function loadJobHealth(client: DbClient): Promise<JobHealth[] | null> {
  const { data, error } = await untyped(client)
    .from('job_health')
    .select('job_name, last_run_at, last_status, last_error')
    .order('job_name')
  if (isMissing(error)) return null
  if (error) throw new DbError(error.message, error.code)
  return (data ?? []) as JobHealth[]
}
