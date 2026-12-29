import { useEffect, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import type { DbClient } from '../lib/supabase.ts'

export function useSession(client: DbClient) {
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    client.auth.getSession().then(({ data }) => {
      if (!active) return
      setSession(data.session)
      setLoading(false)
    })
    const { data } = client.auth.onAuthStateChange((_event, next) => {
      setSession(next)
      setLoading(false)
    })
    return () => {
      active = false
      data.subscription.unsubscribe()
    }
  }, [client])

  return { session, loading }
}

// Reads and clears an error that Supabase Auth put in the URL after a redirect.
export function takeRedirectError(): string | null {
  const query = new URLSearchParams(window.location.search)
  const hash = new URLSearchParams(window.location.hash.slice(1))
  const message = query.get('error_description') ?? hash.get('error_description') ?? query.get('error') ?? hash.get('error')
  if (!message) return null
  for (const key of ['error', 'error_code', 'error_description']) query.delete(key)
  const rest = query.toString()
  window.history.replaceState(null, '', window.location.pathname + (rest ? `?${rest}` : ''))
  return message
}
