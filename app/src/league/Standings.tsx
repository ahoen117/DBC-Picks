import { Card } from '../components/ui.tsx'
import { signed } from '../lib/format.ts'
import { useLeague } from './data.ts'

export function StandingsTable({ limit }: { limit?: number }) {
  const l = useLeague()
  const rows = limit ? l.standings.slice(0, limit) : l.standings
  const leader = l.standings[0]?.total_points ?? 0
  const wins = new Map<string, number>()
  for (const s of l.scores) {
    if (s.finish_position === 1 && s.outcome === 'finished') wins.set(s.member_id, (wins.get(s.member_id) ?? 0) + 1)
  }
  if (rows.length === 0) return <p>No players yet.</p>
  return (
    <table className="table standings">
      <thead>
        <tr>
          <th scope="col">#</th>
          <th scope="col">Player</th>
          {!limit && <th scope="col" className="num-cell" title="Race winners picked">Wins</th>}
          {!limit && <th scope="col" className="num-cell">Back</th>}
          <th scope="col" className="num-cell">Points</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((s) => (
          <tr key={s.member_id} className={s.member_id === l.me.id ? 'me' : undefined}>
            <td className="rank">{s.rank}</td>
            <td>
              {s.display_name}
              {!limit && s.adjustment_points !== 0 && <span className="hint block">Includes {signed(s.adjustment_points)} adjustment</span>}
            </td>
            {!limit && <td className="num-cell">{wins.get(s.member_id) ?? 0}</td>}
            {!limit && <td className="num-cell">{leader === s.total_points ? '–' : leader - s.total_points}</td>}
            <td className="num-cell strong">{s.total_points}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export function Standings() {
  const l = useLeague()
  const played = l.schedule.filter((r) => r.status === 'scored').length
  const total = l.schedule.filter((r) => r.is_enabled && r.status !== 'cancelled').length
  return (
    <div className="columns">
      <Card
        title={`${l.season.year} standings`}
        aside={<span className="hint">{l.season.status === 'completed' ? `${played} races` : `${played} of ${total} races`}</span>}
      >
        <StandingsTable />
      </Card>
      <Card title="Point adjustments">
        {l.adjustments.length === 0 ? (
          <p>No adjustments this season.</p>
        ) : (
          <ul className="list divided">
            {l.adjustments.map((a) => (
              <li key={a.id} className="row">
                <span className="grow">
                  <strong>{l.memberName(a.member_id)}</strong>
                  <span className="hint block">
                    {a.reason}
                    {a.league_race_id ? ` · ${l.raceById.get(a.league_race_id)?.race_name ?? ''}` : ''}
                  </span>
                </span>
                <strong>{signed(a.points)}</strong>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  )
}
