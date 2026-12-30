import { useState } from 'react'
import { Badge, Check, Feedback, Field, Form } from '../components/ui.tsx'
import { rpc, type Race } from '../lib/db.ts'
import { fromLocalInput, raceKinds, toLocalInput } from '../lib/format.ts'
import { useAction } from '../lib/hooks.ts'
import { useApp } from '../lib/session.ts'

const statuses: [string, string][] = [
  ['scheduled', 'Scheduled'],
  ['in_progress', 'In progress'],
  ['postponed', 'Postponed'],
  ['completed', 'Completed'],
  ['cancelled', 'Cancelled'],
]

export function RaceBadges({ race }: { race: Race }) {
  return (
    <>
      {race.round_number && <Badge>R{race.round_number}</Badge>}
      {race.kind !== 'points' && <Badge tone="accent">{raceKinds[race.kind] ?? race.kind}</Badge>}
      {race.is_playoff && <Badge>Playoffs</Badge>}
      {race.status !== 'scheduled' && <Badge tone={race.status === 'completed' ? 'good' : 'warn'}>{race.status.replace('_', ' ')}</Badge>}
      {race.schedule_locked && <Badge>Schedule locked</Badge>}
      {race.results_locked && <Badge>Results locked</Badge>}
    </>
  )
}

export function RaceForm({ seasonId, sequence, race, onSaved }: { seasonId: string; sequence: number; race?: Race; onSaved: () => void }) {
  const { client } = useApp()
  const [name, setName] = useState(race?.name ?? '')
  const [track, setTrack] = useState(race?.track ?? '')
  const [date, setDate] = useState(race?.race_date ?? '')
  const [starts, setStarts] = useState(toLocalInput(race?.starts_at))
  const [kind, setKind] = useState(race?.kind ?? 'points')
  const [round, setRound] = useState(race?.round_number ? String(race.round_number) : '')
  const [playoff, setPlayoff] = useState(race?.is_playoff ?? false)
  const [status, setStatus] = useState(race?.status ?? 'scheduled')
  const [locked, setLocked] = useState(true)
  const action = useAction(onSaved)

  return (
    <Form
      onSubmit={() =>
        void action.run(
          () =>
            rpc(client, 'admin_upsert_race', {
              p_season_id: seasonId,
              p_race_id: race?.id,
              p_name: name,
              p_sequence: race?.sequence ?? sequence,
              p_race_date: date,
              // Keep the stored time exactly when the field was not touched.
              p_starts_at: race && starts === toLocalInput(race.starts_at) ? (race.starts_at ?? undefined) : fromLocalInput(starts),
              p_track: track.trim() || undefined,
              p_kind: kind,
              p_round_number: round ? Number(round) : undefined,
              p_is_playoff: playoff,
              p_status: status,
              p_schedule_locked: locked,
            }),
          'Race saved.',
        )
      }
    >
      <Field label="Race name">
        <input required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="Track">
        <input value={track} onChange={(e) => setTrack(e.target.value)} />
      </Field>
      <div className="form-grid">
        <Field label="Date">
          <input type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label="Start time (your time zone)">
          <input type="datetime-local" value={starts} onChange={(e) => setStarts(e.target.value)} />
        </Field>
        <Field label="Type">
          <select value={kind} onChange={(e) => setKind(e.target.value)}>
            {Object.entries(raceKinds).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Round number">
          <input type="number" min={1} value={round} onChange={(e) => setRound(e.target.value)} />
        </Field>
        <Field label="Status">
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            {statuses.map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Check label="Playoff race" checked={playoff} onChange={setPlayoff} />
      <Check label="Lock schedule" hint="Stops automatic sync from overwriting this race's schedule." checked={locked} onChange={setLocked} />
      <Feedback action={action} />
      <button type="submit" className="primary" disabled={action.busy}>
        {race ? 'Save race' : 'Add race'}
      </button>
    </Form>
  )
}
