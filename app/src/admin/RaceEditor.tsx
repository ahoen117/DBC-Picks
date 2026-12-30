import { useState } from 'react'
import { Badge, Card, Check, ConfirmButton, DriverName, Feedback, Field, Loaded } from '../components/ui.tsx'
import { byId, fetchAll, rpc, unwrap, type Driver, type Race, type Row } from '../lib/db.ts'
import { matchesDriver, raceWhen } from '../lib/format.ts'
import { useAction, useQuery } from '../lib/hooks.ts'
import { href } from '../lib/router.ts'
import { useApp } from '../lib/session.ts'
import { RaceBadges, RaceForm } from './RaceForm.tsx'

type Entry = Row<'race_entries'>
type Result = Row<'race_results'>

export function RaceEditor({ race, onChange }: { race: Race; onChange: () => void }) {
  const { client } = useApp()
  const query = useQuery(`race-editor:${race.id}`, async () => {
    const [drivers, entries, results] = await Promise.all([
      fetchAll((a, b) => client.from('drivers').select('*').order('full_name').order('id').range(a, b)),
      unwrap(client.from('race_entries').select('*').eq('race_id', race.id)),
      unwrap(client.from('race_results').select('*').eq('race_id', race.id).order('finish_position', { nullsFirst: false })),
    ])
    return { drivers, entries, results }
  })
  const [tab, setTab] = useState<'details' | 'entries' | 'results'>('details')

  return (
    <div className="stack-lg">
      <a href={href('admin', 'schedule', race.season_id)}>‹ Back to schedule</a>
      <Card title={race.name}>
        <p className="hint">{raceWhen(race)}</p>
        <span className="badges">
          <RaceBadges race={race} />
        </span>
        <div className="segmented" role="group" aria-label="Race sections">
          {([['details', 'Details'], ['entries', 'Entries'], ['results', 'Results']] as const).map(([id, text]) => (
            <button key={id} type="button" aria-pressed={tab === id} onClick={() => setTab(id)}>
              {text}
            </button>
          ))}
        </div>
      </Card>
      {tab === 'details' && (
        <Card title="Race details">
          <RaceForm key={race.status} seasonId={race.season_id} sequence={race.sequence} race={race} onSaved={onChange} />
        </Card>
      )}
      {tab === 'entries' && <Loaded query={query}>{(d) => <Entries race={race} drivers={d.drivers} entries={d.entries} onChange={query.reload} />}</Loaded>}
      {tab === 'results' && (
        <Loaded query={query}>
          {(d) => (
            <Results
              race={race}
              drivers={d.drivers}
              entries={d.entries}
              results={d.results}
              onChange={() => {
                query.reload()
                onChange()
              }}
            />
          )}
        </Loaded>
      )}
    </div>
  )
}

function eligibleIds(drivers: Driver[], entries: Entry[]): Set<string> {
  if (entries.length === 0) return new Set(drivers.filter((d) => d.is_active).map((d) => d.id))
  return new Set(entries.filter((e) => e.is_eligible).map((e) => e.driver_id))
}

function Entries({ race, drivers, entries, onChange }: { race: Race; drivers: Driver[]; entries: Entry[]; onChange: () => void }) {
  const { client } = useApp()
  const [search, setSearch] = useState('')
  const [all, setAll] = useState(false)
  const action = useAction(onChange)
  const eligible = eligibleIds(drivers, entries)
  const entryBy = new Map(entries.map((e) => [e.driver_id, e]))
  const shown = drivers.filter((d) => (all || search || d.is_active || entryBy.has(d.id)) && matchesDriver(d, search))

  return (
    <Card title="Race entries" aside={<span className="hint">{`${eligible.size} eligible`}</span>}>
      <p className="hint">
        {entries.length === 0 ? 'This race uses the default roster of active drivers. ' : ''}
        Changes here are kept when the roster syncs.
      </p>
      <input type="search" aria-label="Search entries" placeholder="Search drivers" value={search} onChange={(e) => setSearch(e.target.value)} />
      <Check label="Show inactive drivers" checked={all} onChange={setAll} />
      <Feedback action={action} />
      <ul className="list divided">
        {shown.map((d) => (
          <li key={d.id} className="row">
            <Check
              label={<DriverName driver={d} />}
              checked={eligible.has(d.id)}
              disabled={action.busy}
              onChange={(v) => void action.run(() => rpc(client, 'admin_set_race_entry', { p_race_id: race.id, p_driver_id: d.id, p_is_eligible: v }))}
            />
            {entryBy.get(d.id)?.source === 'admin' && <Badge>Manual</Badge>}
          </li>
        ))}
      </ul>
    </Card>
  )
}

type Line = { driver_id: string; position: string; did_race: boolean; status: string | null; car_number: string | null }

function Results({ race, drivers, entries, results, onChange }: { race: Race; drivers: Driver[]; entries: Entry[]; results: Result[]; onChange: () => void }) {
  const { client } = useApp()
  const driverBy = byId(drivers)
  const [lines, setLines] = useState<Line[]>(() =>
    results.length
      ? results.map((r) => ({ driver_id: r.driver_id, position: r.finish_position ? String(r.finish_position) : '', did_race: r.did_race, status: r.status, car_number: r.car_number }))
      : [...eligibleIds(drivers, entries)]
          .map((id) => driverBy.get(id))
          .filter((d): d is Driver => Boolean(d))
          .sort((a, b) => a.full_name.localeCompare(b.full_name))
          .map((d) => ({ driver_id: d.id, position: '', did_race: true, status: null, car_number: d.car_number })),
  )
  const [adding, setAdding] = useState('')
  const [outcome, setOutcome] = useState<string | null>(null)
  const action = useAction(onChange)
  const update = (id: string, patch: Partial<Line>) => setLines(lines.map((l) => (l.driver_id === id ? { ...l, ...patch } : l)))
  const included = lines.filter((l) => !l.did_race || l.position !== '')
  const missing = lines.length - included.length
  const available = drivers.filter((d) => !lines.some((l) => l.driver_id === d.id))

  function save() {
    setOutcome(null)
    void action.run(async () => {
      const res = (await rpc(client, 'admin_set_race_results', {
        p_race_id: race.id,
        p_results: included.map((l) => ({
          driver_id: l.driver_id,
          finish_position: l.did_race && l.position ? Number(l.position) : null,
          did_race: l.did_race,
          status: l.status,
          car_number: l.car_number,
        })),
      })) as { scored?: number; errors?: { error: string }[] }
      const errors = res.errors ?? []
      setOutcome(`Results saved. Scored ${res.scored ?? 0} league${res.scored === 1 ? '' : 's'}.${errors.length ? ` ${errors.length} failed: ${errors.map((e) => e.error).join('; ')}` : ''}`)
    })
  }

  return (
    <Card title="Race results">
      <p className="hint">
        Enter finishing positions for the whole field. Saving scores every league and locks these results against automatic updates. A driver left blank counts as not racing.
      </p>
      {race.results_locked && (
        <ConfirmButton
          danger={false}
          confirm="Let automatic updates change these results again?"
          disabled={action.busy}
          onConfirm={() => void action.run(() => rpc(client, 'admin_unlock_race_results', { p_race_id: race.id }), 'Results unlocked.')}
        >
          Unlock results
        </ConfirmButton>
      )}
      <ul className="list divided result-lines">
        {lines.map((l) => {
          const d = driverBy.get(l.driver_id)
          const name = d?.full_name ?? 'driver'
          return (
            <li key={l.driver_id} className="result-line">
              <input
                type="number"
                min={1}
                inputMode="numeric"
                aria-label={`Finish for ${name}`}
                placeholder="–"
                value={l.position}
                disabled={!l.did_race}
                onChange={(e) => update(l.driver_id, { position: e.target.value })}
              />
              <span className="grow">
                <DriverName driver={d} />
              </span>
              <Check label={<span>DNR<span className="sr-only"> for {name}</span></span>} checked={!l.did_race} onChange={(v) => update(l.driver_id, { did_race: !v })} />
            </li>
          )
        })}
      </ul>
      <Field label="Add a driver to the results">
        <select
          value={adding}
          onChange={(e) => {
            const d = driverBy.get(e.target.value)
            if (d) setLines([...lines, { driver_id: d.id, position: '', did_race: true, status: null, car_number: d.car_number }])
            setAdding('')
          }}
        >
          <option value="">Choose a driver</option>
          {available.map((d) => (
            <option key={d.id} value={d.id}>
              {d.full_name}
            </option>
          ))}
        </select>
      </Field>
      <Feedback action={action} />
      {outcome && <p className="success" role="status">{outcome}</p>}
      <ConfirmButton
        danger={false}
        disabled={action.busy || included.length === 0}
        confirm={`Save ${included.length} results for ${race.name} and score every league?${missing ? ` ${missing} drivers have no position and will count as not racing.` : ''}`}
        onConfirm={save}
      >
        Save results
      </ConfirmButton>
    </Card>
  )
}
