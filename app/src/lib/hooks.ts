import { useCallback, useEffect, useRef, useState } from 'react'
import { errorMessage } from './db.ts'

export type Query<T> = {
  data: T | undefined
  error: string | null
  loading: boolean
  reload: () => void
}

// Loads data whenever `key` changes. Keeps the previous data while reloading the same key.
export function useQuery<T>(key: string, load: () => Promise<T>): Query<T> {
  const [state, setState] = useState<{ key: string; data?: T; error: string | null } | null>(null)
  const [version, setVersion] = useState(0)
  const loader = useRef(load)

  useEffect(() => {
    loader.current = load
  })

  useEffect(() => {
    let active = true
    loader.current().then(
      (data) => {
        if (active) setState({ key, data, error: null })
      },
      (error: unknown) => {
        if (active) setState((prev) => ({ key, data: prev?.key === key ? prev.data : undefined, error: errorMessage(error) }))
      },
    )
    return () => {
      active = false
    }
  }, [key, version])

  const reload = useCallback(() => setVersion((v) => v + 1), [])
  const current = state?.key === key ? state : null
  return { data: current?.data, error: current?.error ?? null, loading: !current, reload }
}

// Reloads a query when a parent snapshot changes, keeping its current data on screen.
export function useReloadOn(version: number, reload: () => void) {
  const seen = useRef(version)
  useEffect(() => {
    if (seen.current === version) return
    seen.current = version
    reload()
  }, [version, reload])
}

export type Action = {
  busy: boolean
  error: string | null
  message: string | null
  run: (work: () => Promise<unknown>, success?: string) => Promise<boolean>
  clear: () => void
}

export function useAction(onDone?: () => void): Action {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const done = useRef(onDone)
  const running = useRef(false)

  useEffect(() => {
    done.current = onDone
  })

  const run = useCallback(async (work: () => Promise<unknown>, success?: string) => {
    if (running.current) return false
    running.current = true
    setBusy(true)
    setError(null)
    setMessage(null)
    try {
      await work()
      setMessage(success ?? null)
      done.current?.()
      return true
    } catch (err) {
      setError(errorMessage(err))
      return false
    } finally {
      running.current = false
      setBusy(false)
    }
  }, [])

  const clear = useCallback(() => {
    setError(null)
    setMessage(null)
  }, [])

  return { busy, error, message, run, clear }
}

// Calls `tick` on an interval while the page is visible and when it becomes visible again.
export function usePolling(tick: () => void, ms: number, enabled = true) {
  useEffect(() => {
    if (!enabled) return
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') tick()
    }, ms)
    const onVisible = () => {
      if (document.visibilityState === 'visible') tick()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [tick, ms, enabled])
}

export function useNow(offsetMs: number): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [])
  return now + offsetMs
}
