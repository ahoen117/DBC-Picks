import { useState } from 'react'
import { Card, ConfirmButton, Feedback, Field, Form } from '../components/ui.tsx'
import { useLeague } from '../league/data.ts'
import { rpc } from '../lib/db.ts'
import { formatStamp, signed } from '../lib/format.ts'
import { useAction } from '../lib/hooks.ts'
import { useApp } from '../lib/session.ts'

export function Points() {
  const l = useLeague()
  const { client } = useApp()
  const [member, setMember] = useState('')
  const [points, setPoints] = useState('')
  const [reason, setReason] = useState('')
  const [race, setRace] = useState('')
  const add = useAction(l.reload)
  const remove = useAction(l.reload)
  const members = l.seasonMembers.map((s) => s.member_id).sort((a, b) => l.memberName(a).localeCompare(l.memberName(b)))
  const races = l.schedule.filter((r) => r.is_enabled && r.status !== 'cancelled').reverse()

  return (
    <div className="columns">
      <Card title="Adjust points">
        <Form
          onSubmit={() =>
            void add.run(async () => {
              await rpc(client, 'add_point_adjustment', {
                p_league_season_id: l.season.id,
                p_member_id: member,
                p_points: Number(points),
                p_reason: reason,
                p_league_race_id: race || undefined,
              })
              setPoints('')
              setReason('')
            }, 'Adjustment saved.')
          }
        >
          <Field label="Player">
            <select required value={member} onChange={(e) => setMember(e.target.value)}>
              <option value="">Choose a player</option>
              {members.map((id) => (
                <option key={id} value={id}>
                  {l.memberName(id)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Points" hint="Use a minus sign to take points away.">
            <input type="number" required min={-1000} max={1000} step={1} value={points} onChange={(e) => setPoints(e.target.value)} />
          </Field>
          <Field label="Reason">
            <input required maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <Field label="Race (optional)">
            <select value={race} onChange={(e) => setRace(e.target.value)}>
              <option value="">Whole season</option>
              {races.map((r) => (
                <option key={r.league_race_id} value={r.league_race_id}>
                  {r.race_name}
                </option>
              ))}
            </select>
          </Field>
          <Feedback action={add} />
          <button type="submit" className="primary" disabled={add.busy}>
            Save adjustment
          </button>
        </Form>
      </Card>
      <Card title="Adjustments">
        <Feedback action={remove} />
        {l.adjustments.length === 0 ? (
          <p>No adjustments this season.</p>
        ) : (
          <ul className="list divided">
            {l.adjustments.map((a) => (
              <li key={a.id} className="row">
                <span className="grow">
                  <strong>
                    {l.memberName(a.member_id)} {signed(a.points)}
                  </strong>
                  <span className="hint block">{a.reason}</span>
                  <span className="hint block">
                    {a.league_race_id ? `${l.raceById.get(a.league_race_id)?.race_name} · ` : ''}
                    {formatStamp(a.created_at)}
                  </span>
                </span>
                <ConfirmButton
                  confirm="Remove this adjustment?"
                  disabled={remove.busy}
                  onConfirm={() => void remove.run(() => rpc(client, 'remove_point_adjustment', { p_adjustment_id: a.id }), 'Adjustment removed.')}
                >
                  Remove
                </ConfirmButton>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  )
}
