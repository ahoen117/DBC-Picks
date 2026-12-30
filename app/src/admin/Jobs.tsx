import { Badge, Card, Loaded } from '../components/ui.tsx'
import { loadJobHealth, type JobHealth } from '../lib/automation.ts'
import { unwrap } from '../lib/db.ts'
import { formatStamp } from '../lib/format.ts'
import { usePolling, useQuery } from '../lib/hooks.ts'
import { useApp } from '../lib/session.ts'

function tone(status: string | null) {
  const s = (status ?? '').toLowerCase()
  if (['succeeded', 'success', 'ok', 'healthy'].includes(s)) return 'good' as const
  if (['failed', 'error', 'late'].includes(s)) return 'bad' as const
  if (['running', 'stale', 'warning'].includes(s)) return 'warn' as const
  return 'neutral' as const
}

export function Jobs() {
  const { client } = useApp()
  const query = useQuery('job-health', async () => {
    const health = await loadJobHealth(client)
    if (health) return { installed: true, jobs: health }
    // Fall back to the raw job log until the health view exists.
    const runs = await unwrap(client.from('job_runs').select('job_name, status, started_at, error').order('started_at', { ascending: false }).limit(500))
    const latest = new Map<string, JobHealth>()
    for (const r of runs) {
      if (!latest.has(r.job_name)) latest.set(r.job_name, { job_name: r.job_name, last_run_at: r.started_at, last_status: r.status, last_error: r.error })
    }
    return { installed: false, jobs: [...latest.values()].sort((a, b) => a.job_name.localeCompare(b.job_name)) }
  })
  usePolling(query.reload, 60000)

  return (
    <Card
      title="Job health"
      aside={
        <button type="button" onClick={query.reload}>
          Refresh
        </button>
      }
    >
      <Loaded query={query}>
        {({ installed, jobs }) => (
          <>
            {!installed && <p className="notice">Job health reporting isn't set up yet.{jobs.length > 0 ? ' Showing the latest recorded runs.' : ''}</p>}
            {jobs.length === 0 && <p>No jobs have run yet.</p>}
            <ul className="list divided">
              {jobs.map((j) => (
                <li key={j.job_name} className="stack">
                  <div className="row">
                    <span className="grow">
                      <strong>{j.job_name}</strong>
                      <span className="hint block">Last run: {formatStamp(j.last_run_at)}</span>
                    </span>
                    <Badge tone={tone(j.last_status)}>{j.last_status ?? 'unknown'}</Badge>
                  </div>
                  {j.last_error && <pre className="job-error">{j.last_error}</pre>}
                </li>
              ))}
            </ul>
          </>
        )}
      </Loaded>
    </Card>
  )
}
