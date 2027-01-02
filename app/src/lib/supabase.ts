import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { Database } from './database.types.ts'

export type DbClient = SupabaseClient<Database>

export const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
export const supabaseKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY

const KEEP_SIGNED_IN_KEY = 'stock-car-picks.keep-signed-in'

export function readKeepSignedIn(): boolean {
  try {
    return localStorage.getItem(KEEP_SIGNED_IN_KEY) !== '0'
  } catch {
    return true
  }
}

export function writeKeepSignedIn(keep: boolean) {
  try {
    localStorage.setItem(KEEP_SIGNED_IN_KEY, keep ? '1' : '0')
  } catch {
    // Private mode can block storage. The checkbox still applies for this page.
  }
  if (!keep) clearLocalSessionKeys()
}

function isSessionKey(key: string) {
  return key.startsWith('sb-') && key.endsWith('-auth-token')
}

function clearLocalSessionKeys() {
  try {
    for (const key of Object.keys(localStorage)) {
      if (isSessionKey(key)) localStorage.removeItem(key)
    }
  } catch {
    // Ignore blocked storage.
  }
}

function sessionStore() {
  return readKeepSignedIn() ? localStorage : sessionStorage
}

function otherStore() {
  return readKeepSignedIn() ? sessionStorage : localStorage
}

// Remember-me is only where the browser keeps the session. Supabase Auth has no
// remember-me flag on sign-in.
const authStorage = {
  getItem(key: string) {
    try {
      if (readKeepSignedIn()) return localStorage.getItem(key)
      const fromTab = sessionStorage.getItem(key)
      if (fromTab != null) return fromTab
      // A saved session must not come back from localStorage when Keep me signed in is off.
      // Other auth keys, such as the PKCE verifier, can still be read during a redirect.
      if (isSessionKey(key)) {
        localStorage.removeItem(key)
        return null
      }
      return localStorage.getItem(key)
    } catch {
      return null
    }
  },
  setItem(key: string, value: string) {
    try {
      otherStore().removeItem(key)
      sessionStore().setItem(key, value)
    } catch {
      // Ignore blocked storage.
    }
  },
  removeItem(key: string) {
    try {
      localStorage.removeItem(key)
      sessionStorage.removeItem(key)
    } catch {
      // Ignore blocked storage.
    }
  },
}

if (!readKeepSignedIn()) clearLocalSessionKeys()

// Null until the environment is configured, so the scaffold still renders.
export const supabase: DbClient | null =
  supabaseUrl && supabaseKey
    ? createClient<Database>(supabaseUrl, supabaseKey, {
        auth: {
          flowType: 'pkce',
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
          storage: authStorage,
        },
      })
    : null
