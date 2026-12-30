import { useState } from 'react'
import { Badge, Card, ConfirmButton, DriverName, Feedback, Field, Form, Loaded } from '../components/ui.tsx'
import { useLeague, type LeagueRace, type Pick } from '../league/data.ts'
import { rpc, unwrap } from '../lib/db.ts'
import { formatShortDate, leagueRaceStatus } from '../lib/format.ts'
import { useAction, useQuery, useReloadOn } from '../lib/hooks.ts'
import { useApp } from '../lib/session.ts'

export function Picks() {
  const l = useLeague()
  const races = l.schedule.filter((r) => ['drafting', 'locked', 'scored'].includes(r.status)).reverse()
  const [choice, setChoice] = useState('')
  const race = races.find((r) => r.league_race_id === choice) ?? races[0]

  if (!race) {
    return (
      <Card title="Picks">
        <p>Open a draft before entering picks.</p>
      </Card>
    )
  }

  return (
    <div className="stack-lg">
      <Card>
        <Field label="Race">
          <select value={race.league_race_id} onChange={(e) => setChoice(e.target.value)}>
            {races.map((r) => (
              <option key={r.league_race_id} value={r.league_race_id}>
                {formatShortDate(r.race_date)} · {r.race_name} ({leagueRaceStatus[r.status]})
              </option>
            ))}
          </select>
        </Field>
      </Card>
      <RacePicks key={race.league_race_id} race={race} />
    </div>
  )
}

function RacePicks({ race }: { race: LeagueRace }) {
  const l = useLeague()
  const { client } = useApp()
  const turns = useQuery(`turns:${race.league_race_id}`, () =>
    unwrap(client.from('draft_turns').select('member_id, turn_order').eq('league_race_id', race.league_race_id).order('turn_order')),
  )
  useReloadOn(l.version, turns.reload)
  const picks = new Map((l.picksByRace.get(race.league_race_id) ?? []).map((p) => [p.member_id, p]))
  const [editing, setEditing] = useState<string | null>(null)
  const action = useAction(l.reload)
  const isLatest = !l.schedule.some((r) => r.sequence > race.sequence && ['drafting', 'locked', 'scored'].includes(r.status))

  return (
    <div className="columns">
      <Card title="Enter or fix picks">
        {race.status === 'scored' && <p className="hint">Changing a pick rescores this race.</p>}
        <Loaded query={turns}>
          {(rows) => {
            const ids = rows.map((t) => t.member_id)
            for (const p of l.players) if (!ids.includes(p.id)) ids.push(p.id)
            return (
              <ul className="list divided">
                {ids.map((id) => {
                  const pick = picks.get(id)
                  return (
                    <li key={id} className="stack">
                      <div className="row">
                        <span className="grow">
                          <strong>{l.memberName(id)}</strong>
                          <span className="block">{pick ? <DriverName driver={l.driverById.get(pick.driver_id)} /> : <span className="hint">No pick</span>}</span>
                        </span>
                        <button type="button" aria-label={`Edit pick for ${l.memberName(id)}`} onClick={() => setEditing(editing === id ? null : id)}>
                          {editing === id ? 'Close' : pick ? 'Change' : 'Enter'}
                        </button>
                      </div>
                      {editing === id && <PickEditor race={race} memberId={id} pick={pick} onDone={() => setEditing(null)} />}
                    </li>
                  )
                })}
              </ul>
            )
          }}
        </Loaded>
      </Card>
      <div className="stack-lg">
        <Card title="Give a driver back">
          <p className="hint">A returned driver can be picked again by that player in {race.segment_name}.</p>
          {picks.size === 0 ? (
            <p>No picks in this race yet.</p>
          ) : (
            <ul className="list divided">
              {[...picks.values()].map((p) => (
                <ReturnRow key={p.id} pick={p} />
              ))}
            </ul>
          )}
        </Card>
        <Card title="Race tools">
          <Feedback action={action} />
          <div className="actions">
            {race.results_finalized_at && race.status !== 'drafting' && (
              <button type="button" disabled={action.busy} onClick={() => void action.run(() => rpc(client, 'rescore_league_race', { p_league_race_id: race.league_race_id }), 'Race rescored.')}>
                Rescore race
              </button>
            )}
            {isLatest && (
              <ConfirmButton
                disabled={action.busy}
                confirm={`Reset ${race.race_name}? This deletes its turns, picks, and scores.`}
                onConfirm={() => void action.run(() => rpc(client, 'reset_league_race', { p_league_race_id: race.league_race_id }))}
              >
                Reset race
              </ConfirmButton>
            )}
          </div>
          {!isLatest && !race.results_finalized_at && <p className="hint">No tools available for this race.</p>}
        </Card>
      </div>
    </div>
  )
}

function PickEditor({ race, memberId, pick, onDone }: { race: LeagueRace; memberId: string; pick?: Pick; onDone: () => void }) {
  const l = useLeague()
  const { client } = useApp()
  const drivers = useQuery(`avail:${race.league_race_id}:${memberId}`, () =>
    rpc(client, 'get_available_drivers', { p_league_race_id: race.league_race_id, p_member_id: memberId }),
  )
  const [driver, setDriver] = useState(pick?.driver_id ?? '')
  const action = useAction(() => {
    l.reload()
    onDone()
  })
  const save = (id?: string) =>
    action.run(() => rpc(client, 'commissioner_set_pick', { p_league_race_id: race.league_race_id, p_member_id: memberId, p_driver_id: id }))

  return (
    <div className="panel stack">
      <Loaded query={drivers}>
        {(rows) => (
          <Form onSubmit={() => void save(driver)}>
            <Field label={`Driver for ${l.memberName(memberId)}`}>
              <select required value={driver} onChange={(e) => setDriver(e.target.value)}>
                <option value="">Choose a driver</option>
                {rows.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.full_name}
                    {d.car_number ? ` (#${d.car_number})` : ''}
                  </option>
                ))}
              </select>
            </Field>
            <Feedback action={action} />
            <div className="actions">
              <button type="submit" className="primary" disabled={action.busy || !driver}>
                Save pick
              </button>
              {pick && (
                <ConfirmButton confirm={`Clear ${l.memberName(memberId)}'s pick?`} disabled={action.busy} onConfirm={() => void save(undefined)}>
                  Clear pick
                </ConfirmButton>
              )}
            </div>
          </Form>
        )}
      </Loaded>
    </div>
  )
}

function reasonText(reason: string | null): string {
  if (!reason) return ''
  if (reason === 'did_not_race') return "Didn't race"
  if (reason === 'race_cancelled') return 'Race cancelled'
  if (reason === 'commissioner') return 'By commissioner'
  if (reason === 'commissioner_kept') return 'Kept by commissioner'
  return reason.replace(/^commissioner: /, '')
}

function ReturnRow({ pick }: { pick: Pick }) {
  const l = useLeague()
  const { client } = useApp()
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const action = useAction(() => {
    setOpen(false)
    setReason('')
    l.reload()
  })
  return (
    <li className="stack">
      <div className="row">
        <span className="grow">
          <strong>{l.memberName(pick.member_id)}</strong>
          <span className="block">
            <DriverName driver={l.driverById.get(pick.driver_id)} />
          </span>
          {pick.driver_returned && (
            <span className="badges">
              <Badge tone="good">Returned</Badge>
              <span className="hint">{reasonText(pick.driver_returned_reason)}</span>
            </span>
          )}
        </span>
        {pick.driver_returned ? (
          <button type="button" disabled={action.busy} onClick={() => void action.run(() => rpc(client, 'set_driver_returned', { p_pick_id: pick.id, p_returned: false }))}>
            Undo
          </button>
        ) : (
          <button type="button" aria-label={`Give back ${l.memberName(pick.member_id)}'s driver`} onClick={() => setOpen(!open)}>
            {open ? 'Cancel' : 'Give back'}
          </button>
        )}
      </div>
      {open && !pick.driver_returned && (
        <Form className="inline-form" onSubmit={() => void action.run(() => rpc(client, 'set_driver_returned', { p_pick_id: pick.id, p_returned: true, p_reason: reason.trim() || undefined }))}>
          <input aria-label="Reason" placeholder="Reason (optional)" value={reason} onChange={(e) => setReason(e.target.value)} />
          <button type="submit" className="primary" disabled={action.busy}>
            Return
          </button>
        </Form>
      )}
      <Feedback action={action} />
    </li>
  )
}
