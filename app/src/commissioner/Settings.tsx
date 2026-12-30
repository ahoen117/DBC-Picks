import { useState } from 'react'
import { Badge, Card, Check, Feedback, Field, Form } from '../components/ui.tsx'
import { useLeague } from '../league/data.ts'
import { rpc } from '../lib/db.ts'
import { formatShortDate, leagueRaceStatus, raceKinds } from '../lib/format.ts'
import { useAction } from '../lib/hooks.ts'
import { useApp } from '../lib/session.ts'
import { StartSeason } from './StartSeason.tsx'

export function Settings() {
  const l = useLeague()
  return (
    <div className="columns">
      <div className="stack-lg">
        <LeagueName />
        <Rules />
        <Segments />
        <Card title="Start another season">
          <StartSeason leagueId={l.league.id} existing={l.seasons.map((s) => s.season_id)} />
        </Card>
      </div>
      <div className="stack-lg">
        <Races />
      </div>
    </div>
  )
}

function LeagueName() {
  const l = useLeague()
  const { client, refresh } = useApp()
  const [name, setName] = useState(l.league.name)
  const action = useAction(() => {
    l.reload()
    refresh()
  })
  return (
    <Card title="League name">
      <Form onSubmit={() => void action.run(() => rpc(client, 'rename_league', { p_league_id: l.league.id, p_name: name }), 'League renamed.')}>
        <Field label="Name">
          <input required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Feedback action={action} />
        <button type="submit" disabled={action.busy}>
          Save name
        </button>
      </Form>
    </Card>
  )
}

function Rules() {
  const l = useLeague()
  const { client } = useApp()
  const s = l.season
  const [bonus, setBonus] = useState(String(s.winner_bonus))
  const [hours, setHours] = useState(String(Math.floor(s.turn_limit_minutes / 60)))
  const [minutes, setMinutes] = useState(String(s.turn_limit_minutes % 60))
  const [returns, setReturns] = useState(s.return_driver_if_not_raced)
  const action = useAction(l.reload)

  return (
    <Card title={`${s.year} rules`}>
      <Form
        onSubmit={() =>
          void action.run(() => {
            const limit = Number(hours || 0) * 60 + Number(minutes || 0)
            if (limit < 1 || limit > 10080) return Promise.reject(new Error('Turn limit must be between 1 minute and 7 days.'))
            return rpc(client, 'update_league_rules', {
              p_league_season_id: s.id,
              p_winner_bonus: Number(bonus),
              p_turn_limit_minutes: limit,
              p_return_driver_if_not_raced: returns,
            })
          }, 'Rules saved.')
        }
      >
        <Field label="Winner bonus" hint="Extra points for picking the race winner.">
          <input type="number" required min={0} max={100} value={bonus} onChange={(e) => setBonus(e.target.value)} />
        </Field>
        <div className="form-grid">
          <Field label="Turn limit (hours)">
            <input type="number" min={0} max={168} value={hours} onChange={(e) => setHours(e.target.value)} />
          </Field>
          <Field label="Minutes">
            <input type="number" min={0} max={59} value={minutes} onChange={(e) => setMinutes(e.target.value)} />
          </Field>
        </div>
        <Check label="Return a driver who doesn't race" checked={returns} onChange={setReturns} />
        <p className="hint">Changing scoring rules rescores finished races.</p>
        <Feedback action={action} />
        <button type="submit" className="primary" disabled={action.busy}>
          Save rules
        </button>
      </Form>
    </Card>
  )
}

function Segments() {
  const l = useLeague()
  const { client } = useApp()
  const [rows, setRows] = useState(() => l.segments.map((s) => ({ name: s.name, start_race_id: s.start_race_id ?? '' })))
  const action = useAction(l.reload)
  const update = (i: number, patch: Partial<(typeof rows)[number]>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)))

  return (
    <Card title="Segments">
      <p className="hint">Each player can use a driver once per segment. Driver availability resets when a new segment starts.</p>
      <Form
        onSubmit={() =>
          void action.run(
            () =>
              rpc(client, 'set_segments', {
                p_league_season_id: l.season.id,
                p_segments: rows.map((r, i) => ({ name: r.name, start_race_id: i === 0 ? null : r.start_race_id })),
              }),
            'Segments saved.',
          )
        }
      >
        {rows.map((r, i) => (
          <div key={i} className="panel stack">
            <Field label={`Segment ${i + 1} name`}>
              <input required maxLength={60} value={r.name} onChange={(e) => update(i, { name: e.target.value })} />
            </Field>
            {i === 0 ? (
              <p className="hint">Starts with the season.</p>
            ) : (
              <>
                <Field label={`Segment ${i + 1} starts at`}>
                  <select required value={r.start_race_id} onChange={(e) => update(i, { start_race_id: e.target.value })}>
                    <option value="">Choose a race</option>
                    {l.schedule.slice(1).map((race) => (
                      <option key={race.race_id} value={race.race_id}>
                        {formatShortDate(race.race_date)} · {race.race_name}
                      </option>
                    ))}
                  </select>
                </Field>
                <button type="button" className="danger" onClick={() => setRows(rows.filter((_, j) => j !== i))}>
                  Remove segment
                </button>
              </>
            )}
          </div>
        ))}
        <Feedback action={action} />
        <div className="actions">
          <button type="button" disabled={rows.length >= 20} onClick={() => setRows([...rows, { name: '', start_race_id: '' }])}>
            Add segment
          </button>
          <button type="submit" className="primary" disabled={action.busy}>
            Save segments
          </button>
        </div>
      </Form>
    </Card>
  )
}

function Races() {
  const l = useLeague()
  const { client } = useApp()
  const action = useAction(l.reload)
  const count = l.schedule.filter((r) => r.is_enabled).length
  return (
    <Card title="Races that count" aside={<span className="hint">{`${count} on`}</span>}>
      <p className="hint">Turn on exhibitions like the All-Star race, or skip races your league won't play.</p>
      <Feedback action={action} />
      {l.schedule.length === 0 && <p>No races on the schedule yet.</p>}
      <ul className="list divided">
        {l.schedule.map((r) => (
          <li key={r.league_race_id} className="row">
            <Check
              label={r.race_name}
              hint={`${formatShortDate(r.race_date)} · ${r.segment_name}${r.kind !== 'points' ? ` · ${raceKinds[r.kind] ?? r.kind}` : ''}`}
              checked={r.is_enabled}
              disabled={r.status !== 'scheduled' || action.busy}
              onChange={(v) => void action.run(() => rpc(client, 'set_league_race_enabled', { p_league_race_id: r.league_race_id, p_enabled: v }))}
            />
            {r.status !== 'scheduled' && <Badge>{leagueRaceStatus[r.status]}</Badge>}
          </li>
        ))}
      </ul>
    </Card>
  )
}
