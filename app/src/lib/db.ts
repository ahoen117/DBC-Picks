import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, Json } from './database.types.ts'
import type { DbClient } from './supabase.ts'

type Public = Database['public']
export type Row<T extends keyof Public['Tables']> = Public['Tables'][T]['Row']
export type View<T extends keyof Public['Views']> = Public['Views'][T]['Row']
export type Fn = keyof Public['Functions']
export type FnArgs<F extends Fn> = Public['Functions'][F]['Args']
export type FnResult<F extends Fn> = Public['Functions'][F]['Returns']
export type { Json }

export type Driver = Row<'drivers'>
export type Member = Row<'members'>
export type Profile = Row<'profiles'>
export type Season = Row<'seasons'>
export type Race = Row<'races'>

type Result<T> = { data: T | null; error: null } | { data: null; error: { message: string; code?: string } }

export class DbError extends Error {
  code: string | undefined
  constructor(message: string, code?: string) {
    super(message)
    this.code = code
  }
}

type Data<R> = R extends { error: null; data: infer D } ? D : never

export async function unwrap<R extends { data: unknown; error: { message: string; code?: string } | null }>(query: PromiseLike<R>): Promise<Data<R>> {
  const { data, error } = await query
  if (error) throw new DbError(error.message, error.code)
  return data as Data<R>
}

export function rpc<F extends Fn>(client: DbClient, name: F, args?: FnArgs<F>): Promise<FnResult<F>> {
  const call = client.rpc as unknown as (n: string, a?: unknown) => PromiseLike<Result<FnResult<F>>>
  return unwrap(call.call(client, name, args ?? {})) as Promise<FnResult<F>>
}

// Reads past the API's 1000-row page limit. The query needs a stable order.
export async function fetchAll<T>(page: (from: number, to: number) => PromiseLike<Result<T[]>>): Promise<T[]> {
  const size = 1000
  const rows: T[] = []
  for (let from = 0; ; from += size) {
    const batch = (await unwrap(page(from, from + size - 1))) as T[]
    rows.push(...batch)
    if (batch.length < size) return rows
  }
}

// For objects that the automation work adds and that may not exist yet.
export function untyped(client: DbClient): SupabaseClient {
  return client as unknown as SupabaseClient
}

export function isMissing(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false
  return ['PGRST205', 'PGRST202', '42P01', '42883'].includes(error.code ?? '') ||
    /could not find the (table|function)/i.test(error.message ?? '')
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  if (error && typeof error === 'object' && 'message' in error) return String(error.message)
  return 'Something went wrong. Try again.'
}

export function byId<T extends { id: string }>(rows: T[]): Map<string, T> {
  return new Map(rows.map((r) => [r.id, r]))
}

export function groupBy<T>(rows: T[], key: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>()
  for (const row of rows) {
    const k = key(row)
    const list = groups.get(k)
    if (list) list.push(row)
    else groups.set(k, [row])
  }
  return groups
}
