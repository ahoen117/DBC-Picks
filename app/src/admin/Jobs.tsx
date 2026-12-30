import { Badge, Card, Loaded } from '../components/ui.tsx'
import { loadJobHealth } from '../lib/automation.ts'
import { formatStamp } from '../lib/format.ts'
import { usePolling, useQuery } from '../lib/hooks.ts'
import { useApp } from '../lib/session.ts'

const jobNames: Record<string, string> = {
  engine_tick: 'Draft clock',
  schedule_sync: 'Schedule and roster sync',
  results_sync: 'Results sync',
  send_emails: 'Email sending',
}

function tone(status: string | null) {
  if (status === 'succeeded') return 'good' as const
  if (status === 'failed') return 'bad' as const
  if (status === 'running') return 'warn' as const
  return 'neutral' as const
}

export function Jobs() {
  const { client } = useApp()
  const query = useQuery('job-health', () => loadJobHealth(client))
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
        {(jobs) => (
          <>
            {jobs.length === 0 && <p>No jobs have run yet.</p>}
            <ul className="list divided">
              {jobs.map((j) => (
                <li key={j.job_name} className="stack">
                  <div className="row">
                    <span className="grow">
                      <strong>{jobNames[j.job_name ?? ''] ?? j.job_name}</strong>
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
