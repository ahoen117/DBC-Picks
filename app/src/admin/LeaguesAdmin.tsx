import { Card, Feedback, Loaded } from '../components/ui.tsx'
import { rpc } from '../lib/db.ts'
import { formatStamp, seasonStatus } from '../lib/format.ts'
import { useAction, useQuery } from '../lib/hooks.ts'
import { useApp } from '../lib/session.ts'

export function LeaguesAdmin() {
  const { client } = useApp()
  const query = useQuery('admin-leagues', async () => {
    const [leagues, seasons] = await Promise.all([rpc(client, 'admin_list_leagues'), rpc(client, 'admin_list_league_seasons')])
    return { leagues, seasons }
  })
  const action = useAction(query.reload)

  return (
    <Card title="Leagues">
      <Feedback action={action} />
      <Loaded query={query}>
        {({ leagues, seasons }) => (
          <ul className="list divided">
            {leagues.length === 0 && <li>No leagues yet.</li>}
            {leagues.map((league) => (
              <li key={league.id} className="stack">
                <span>
                  <strong>{league.name}</strong>
                  <span className="hint block">
                    {league.member_count} members · created {formatStamp(league.created_at)}
                  </span>
                </span>
                {seasons
                  .filter((s) => s.league_id === league.id)
                  .map((s) => (
                    <label key={s.league_season_id} className="row season-status">
                      <span>{s.year} season</span>
                      <select
                        aria-label={`${league.name} ${s.year} status`}
                        value={s.status}
                        disabled={action.busy}
                        onChange={(e) => {
                          const status = e.target.value
                          if (window.confirm(`Set ${league.name} ${s.year} to ${seasonStatus[status]}?`)) {
                            void action.run(() => rpc(client, 'admin_set_league_season_status', { p_league_season_id: s.league_season_id, p_status: status }), 'Season status saved.')
                          }
                        }}
                      >
                        {Object.entries(seasonStatus).map(([k, v]) => (
                          <option key={k} value={k}>
                            {v}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
              </li>
            ))}
          </ul>
        )}
      </Loaded>
    </Card>
  )
}
