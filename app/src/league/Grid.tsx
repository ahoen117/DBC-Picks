import { useState } from 'react'
import { Card, Check, Field } from '../components/ui.tsx'
import { unwrap } from '../lib/db.ts'
import { driverLabel, matchesDriver } from '../lib/format.ts'
import { useQuery } from '../lib/hooks.ts'
import { useApp } from '../lib/session.ts'
import { useLeague } from './data.ts'

export function Grid() {
  const l = useLeague()
  const { client } = useApp()
  const used = l.picks.filter((p) => !p.driver_returned)
  const lastUsedSegment = [...l.segments].reverse().find((s) => used.some((p) => p.segment_id === s.id))
  const fallback = l.current?.segment_id ?? lastUsedSegment?.id ?? l.segments[0]?.id ?? ''
  const [segmentChoice, setSegmentChoice] = useState<string | null>(null)
  const [highlightChoice, setHighlightChoice] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [usedOnly, setUsedOnly] = useState(false)
  const [unusedOnly, setUnusedOnly] = useState(false)

  const segment = l.segments.find((s) => s.id === segmentChoice) ?? l.segments.find((s) => s.id === fallback)
  const segmentRaces = l.schedule.filter((r) => r.segment_id === segment?.id && r.is_enabled)
  const currentHere = l.current && l.current.segment_id === segment?.id ? l.current : undefined
  const pickedRaces = segmentRaces.filter((r) => l.picksByRace.has(r.league_race_id))
  const highlight = highlightChoice ?? currentHere?.league_race_id ?? ''

  // The roster for the grid comes from the current race, or the segment's latest race.
  const rosterRace = currentHere ?? pickedRaces[pickedRaces.length - 1] ?? segmentRaces[0]
  const entries = useQuery(`grid-entries:${rosterRace?.race_id ?? ''}`, async () =>
    rosterRace ? unwrap(client.from('race_entries').select('driver_id, is_eligible').eq('race_id', rosterRace.race_id)) : [],
  )

  const segmentPicks = used.filter((p) => p.segment_id === segment?.id)
  const cells = new Map(segmentPicks.map((p) => [`${p.member_id}:${p.driver_id}`, p]))
  const usedDrivers = new Set(segmentPicks.map((p) => p.driver_id))

  const roster = new Set<string>(usedDrivers)
  const entryRows = entries.data ?? []
  if (entryRows.length > 0) {
    for (const e of entryRows) if (e.is_eligible) roster.add(e.driver_id)
  } else if (l.season.status !== 'completed') {
    for (const d of l.drivers) if (d.is_active) roster.add(d.id)
  } else {
    // A finished season without entries shows the drivers that season's players used.
    for (const p of l.picks) roster.add(p.driver_id)
  }

  const playerIds = new Set(l.players.map((p) => p.id))
  for (const p of segmentPicks) playerIds.add(p.member_id)
  const players = [...playerIds].sort((a, b) => l.memberName(a).localeCompare(l.memberName(b)))

  const drivers = l.drivers
    .filter(
      (d) =>
        roster.has(d.id) &&
        (!usedOnly || usedDrivers.has(d.id)) &&
        (!unusedOnly || !usedDrivers.has(d.id)) &&
        matchesDriver(d, search),
    )
    .sort((a, b) => driverLabel(a).localeCompare(driverLabel(b)))

  if (!segment) {
    return (
      <Card title="Driver grid">
        <p>No segments yet.</p>
      </Card>
    )
  }

  return (
    <Card title="Driver grid">
      <div className="grid-controls">
        {l.segments.length > 1 && (
          <Field label="Segment">
            <select
              value={segment.id}
              onChange={(e) => {
                setSegmentChoice(e.target.value)
                setHighlightChoice(null)
              }}
            >
              {l.segments.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label="Highlight race">
          <select value={highlight} onChange={(e) => setHighlightChoice(e.target.value)}>
            <option value="">None</option>
            {currentHere && !pickedRaces.includes(currentHere) && <option value={currentHere.league_race_id}>{currentHere.race_name} (current)</option>}
            {[...pickedRaces].reverse().map((r) => (
              <option key={r.league_race_id} value={r.league_race_id}>
                {r.race_name}
                {r.league_race_id === currentHere?.league_race_id ? ' (current)' : ''}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Find a driver">
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Driver name" />
        </Field>
        <Check
          label="Only used drivers"
          checked={usedOnly}
          onChange={(value) => {
            setUsedOnly(value)
            if (value) setUnusedOnly(false)
          }}
        />
        <Check
          label="Only unused drivers"
          checked={unusedOnly}
          onChange={(value) => {
            setUnusedOnly(value)
            if (value) setUsedOnly(false)
          }}
        />
      </div>
      <div className="legend">
        <span>
          <i className="swatch used" /> Used
        </span>
        <span>
          <i className="swatch current" /> {currentHere && highlight === currentHere.league_race_id ? 'Current pick' : 'Highlighted race'}
        </span>
      </div>
      <div className="grid-wrap" tabIndex={0} role="region" aria-label="Driver by player grid">
        <table className="pick-grid">
          <thead>
            <tr>
              <th scope="col">Driver</th>
              {players.map((id) => (
                <th key={id} scope="col" className={id === l.me.id ? 'me' : undefined}>
                  {l.memberName(id)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {drivers.map((d) => (
              <tr key={d.id}>
                <th scope="row" title={d.full_name}>
                  {driverLabel(d)}
                </th>
                {players.map((id) => {
                  const pick = cells.get(`${id}:${d.id}`)
                  if (!pick) return <td key={id} />
                  const isCurrent = pick.league_race_id === highlight
                  const race = l.raceById.get(pick.league_race_id)
                  return (
                    <td key={id} className={isCurrent ? 'current' : 'used'} title={`${l.memberName(id)} · ${race?.race_name ?? ''}`}>
                      {isCurrent ? '★' : race?.round_number ? `R${race.round_number}` : '✓'}
                      <span className="sr-only">
                        {isCurrent ? 'Highlighted pick' : 'Used'} in {race?.race_name}
                      </span>
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
        {drivers.length === 0 && <p className="hint pad">No drivers to show.</p>}
      </div>
    </Card>
  )
}
