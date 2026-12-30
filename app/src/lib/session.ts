import { createContext, useContext } from 'react'
import type { Profile } from './db.ts'
import type { DbClient } from './supabase.ts'

export type Membership = {
  member_id: string
  league_id: string
  league_name: string
  display_name: string
  role: string
}

export type SessionValue = {
  client: DbClient
  userId: string
  email: string | undefined
  profile: Profile
  memberships: Membership[]
  refresh: () => void
}

export const SessionContext = createContext<SessionValue | null>(null)

export function useApp(): SessionValue {
  const value = useContext(SessionContext)
  if (!value) throw new Error('useApp needs a signed-in session')
  return value
}
