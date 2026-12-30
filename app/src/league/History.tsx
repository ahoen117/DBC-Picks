import { useState } from 'react'
import { Badge, Card, DriverName, Loaded } from '../components/ui.tsx'
import { unwrap } from '../lib/db.ts'
import { formatDate, leagueRaceStatus, ordinal, raceKinds, signed } from '../lib/format.ts'
import { useQuery } from '../lib/hooks.ts'
import { useApp } from '../lib/session.ts'
import { useLeague, type LeagueRace, type Score } from './data.ts'

function sortScores(scores: Score[]): Score[] {
  return [...scores].sort(
    (a, b) => (b.points ?? 0) - (a.points ?? 0) || (a.finish_position ?? 999) - (b.finish_position ?? 999),
  )
}

export function RaceResults({ race }: { race: LeagueRace }) {
  const l = useLeague()
  const scores = sortScores(l.scoresByRace.get(race.league_race_id) ?? [])
  const picks = new Map((l.picksByRace.get(race.league_race_id) ?? []).map((p) => [p.member_id, p]))
  const adjustments = l.adjustments.filter((a) => a.league_race_id === race.league_race_id)
  if (scores.length === 0) return <p>No scores for this race.</p>
  return (
    <>
      <table className="table results">
        <thead>
          <tr>
            <th scope="col">Player</th>
            <th scope="col">Driver</th>
            <th scope="col" className="num-cell">Finish</th>
            <th scope="col" className="num-cell">Pts</th>
          </tr>
        </thead>
        <tbody>
          {scores.map((s) => {
            const pick = picks.get(s.member_id)
            return (
              <tr key={s.member_id} className={s.member_id === l.me.id ? 'me' : undefined}>
                <td>{l.memberName(s.member_id)}</td>
                <td>
                  {s.driver_id ? <DriverName driver={l.driverById.get(s.driver_id)} /> : <span className="hint">No pick</span>}
                  {pick?.driver_returned && <span className="hint block">Driver returned</span>}
                </td>
                <td className="num-cell">
                  {s.outcome === 'finished' && s.finish_position ? ordinal(s.finish_position) : s.outcome === 'did_not_race' ? 'DNR' : '–'}
                </td>
                <td className="num-cell strong">
                  {s.points}
                  {s.bonus_points > 0 && <span className="bonus" title="Includes winner bonus">★</span>}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {adjustments.map((a) => (
        <p key={a.id} className="hint">
          {l.memberName(a.member_id)} {signed(a.points)}: {a.reason}
        </p>
      ))}
    </>
  )
}

function FullField({ raceId }: { raceId: string }) {
  const { client } = useApp()
  const l = useLeague()
  const query = useQuery(`field:${raceId}`, () =>
    unwrap(client.from('race_results').select('*').eq('race_id', raceId).order('finish_position', { nullsFirst: false })),
  )
  return (
    <Loaded query={query}>
      {(rows) => (
        <ol className="field-list">
          {rows.map((r) => (
            <li key={r.driver_id}>
              <span className="num">{r.did_race ? (r.finish_position ?? '–') : 'DNR'}</span>
              <DriverName driver={l.driverById.get(r.driver_id)} />
            </li>
          ))}
        </ol>
      )}
    </Loaded>
  )
}

function PastRace({ race, initiallyOpen }: { race: LeagueRace; initiallyOpen: boolean }) {
  const l = useLeague()
  const [open, setOpen] = useState(initiallyOpen)
  const [field, setField] = useState(false)
  const scores = sortScores(l.scoresByRace.get(race.league_race_id) ?? [])
  const top = scores[0]
  const mine = scores.find((s) => s.member_id === l.me.id)
  return (
    <li className="card past-race">
      <button type="button" className="past-race-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="grow">
          <strong>{race.race_name}</strong>
          <span className="hint block">
            {formatDate(race.race_date)}
            {top && top.outcome === 'finished' ? ` · Top: ${l.memberName(top.member_id)}` : ''}
          </span>
        </span>
        {mine && <Badge tone="accent">You: {mine.points}</Badge>}
        <span className="chevron" aria-hidden="true">{open ? '−' : '+'}</span>
      </button>
      {open && (
        <div className="stack">
          <RaceResults race={race} />
          <button type="button" className="link" onClick={() => setField(!field)}>
            {field ? 'Hide full race results' : 'Show full race results'}
          </button>
          {field && <FullField raceId={race.race_id} />}
        </div>
      )}
    </li>
  )
}

export function History() {
  const l = useLeague()
  const [view, setView] = useState<'results' | 'schedule'>('results')
  const past = l.schedule.filter((r) => r.status === 'scored').reverse()

  return (
    <div className="stack-lg">
      <div className="segmented" role="group" aria-label="View">
        <button type="button" aria-pressed={view === 'results'} onClick={() => setView('results')}>
          Results
        </button>
        <button type="button" aria-pressed={view === 'schedule'} onClick={() => setView('schedule')}>
          Schedule
        </button>
      </div>
      {view === 'results' ? (
        past.length === 0 ? (
          <Card title="Race results">
            <p>No races have been scored yet this season.</p>
          </Card>
        ) : (
          <ul className="list">
            {past.map((r, i) => (
              <PastRace key={r.league_race_id} race={r} initiallyOpen={i === 0} />
            ))}
          </ul>
        )
      ) : (
        <Card title={`${l.season.year} schedule`}>
          <ul className="list divided">
            {l.schedule
              .filter((r) => r.is_enabled)
              .map((r) => (
                <li key={r.league_race_id} className="row">
                  <span className="grow">
                    <strong>{r.race_name}</strong>
                    <span className="hint block">
                      {formatDate(r.race_date)} · {r.segment_name}
                      {r.kind !== 'points' ? ` · ${raceKinds[r.kind] ?? r.kind}` : ''}
                    </span>
                  </span>
                  <Badge tone={r.status === 'drafting' ? 'accent' : r.status === 'scored' ? 'good' : 'neutral'}>
                    {leagueRaceStatus[r.status] ?? r.status}
                  </Badge>
                </li>
              ))}
          </ul>
        </Card>
      )}
    </div>
  )
}
