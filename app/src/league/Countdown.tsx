import { useEffect } from 'react'
import { formatDuration } from '../lib/format.ts'
import { useNow } from '../lib/hooks.ts'
import { useLeague } from './data.ts'

export function Countdown({ until, className = 'countdown' }: { until: string; className?: string }) {
  const { clockOffset, reload, isLive } = useLeague()
  const now = useNow(clockOffset)
  const left = Date.parse(until) - now
  const expired = left <= 0

  // The engine advances turns on its next tick, so keep checking until it catches up.
  useEffect(() => {
    if (!expired || !isLive) return
    reload()
    const id = window.setInterval(reload, 10000)
    return () => window.clearInterval(id)
  }, [expired, isLive, reload])

  return (
    <span className={`${className} ${left < 3600000 ? 'urgent' : ''}`} role="timer">
      {expired ? 'Time is up' : formatDuration(left)}
    </span>
  )
}
