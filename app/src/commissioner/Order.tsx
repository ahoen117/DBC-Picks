import { useState } from 'react'
import { Badge, Card, ConfirmButton, Feedback, Field, Form, Loaded, OrderEditor } from '../components/ui.tsx'
import { hasPassed, useLeague, type LeagueRace, type Turn } from '../league/data.ts'
import { TurnBadge } from '../league/Home.tsx'
import { rpc, unwrap } from '../lib/db.ts'
import { formatDateTime, fromLocalInput, toLocalInput } from '../lib/format.ts'
import { useAction, useQuery, useReloadOn } from '../lib/hooks.ts'
import { useApp } from '../lib/session.ts'

export function Order() {
  const l = useLeague()
  const now = l.version + l.clockOffset
  const open = l.schedule.filter((r) => r.is_enabled && (r.status === 'drafting' || (r.status === 'scheduled' && !hasPassed(r, now))))
  const [choice, setChoice] = useState('')
  const race = open.find((r) => r.league_race_id === choice) ?? open[0]

  const started = l.schedule.filter((r) => ['drafting', 'locked', 'scored'].includes(r.status))
  const canSetInitial =
    started.length === 0 ||
    (started.length === 1 &&
      started[0].status === 'drafting' &&
      !l.picksByRace.has(started[0].league_race_id) &&
      l.turns.every((t) => t.status === 'waiting' || t.status === 'active'))

  return (
    <div className="columns">
      <div className="stack-lg">
        {canSetInitial && l.isLive && <InitialOrder />}
        {race ? (
          <Card title="Race pick order">
            <Field label="Race">
              <select value={race.league_race_id} onChange={(e) => setChoice(e.target.value)}>
                {open.map((r) => (
                  <option key={r.league_race_id} value={r.league_race_id}>
                    {r.race_name}
                    {r.status === 'drafting' ? ' (drafting)' : ''}
                  </option>
                ))}
              </select>
            </Field>
            <RaceOrder key={race.league_race_id} race={race} />
          </Card>
        ) : (
          <Card title="Race pick order">
            <p>No upcoming drafts to order.</p>
          </Card>
        )}
      </div>
      {race && (
        <div className="stack-lg">
          <Timing key={race.league_race_id} race={race} />
        </div>
      )}
    </div>
  )
}

function InitialOrder() {
  const l = useLeague()
  const { client } = useApp()
  const action = useAction(l.reload)
  const stored = l.seasonMembers
    .filter((s) => l.players.some((p) => p.id === s.member_id))
    .sort((a, b) => (a.initial_pick_order ?? 9999) - (b.initial_pick_order ?? 9999) || a.joined_at.localeCompare(b.joined_at) || l.memberName(a.member_id).localeCompare(l.memberName(b.member_id)))
    .map((s) => s.member_id)
  const [draft, setDraft] = useState<{ from: string; order: string[] } | null>(null)
  const key = stored.join()
  const order = draft?.from === key ? draft.order : stored
  const isSet = l.seasonMembers.some((s) => s.initial_pick_order !== null)

  return (
    <Card title="First race order" aside={isSet ? <Badge tone="good">Set</Badge> : <Badge tone="warn">Not set</Badge>}>
      <p className="hint">Saving or randomizing this order opens the first draft when the race has a start time.</p>
      <OrderEditor order={order} onChange={(o) => setDraft({ from: key, order: o })} name={l.memberName} />
      <Feedback action={action} />
      <div className="actions">
        <button
          type="button"
          className="primary"
          disabled={action.busy || order.length === 0}
          onClick={() => void action.run(() => rpc(client, 'set_initial_pick_order', { p_league_season_id: l.season.id, p_member_ids: order }), 'Pick order saved.')}
        >
          Save order
        </button>
        <ConfirmButton
          danger={false}
          disabled={action.busy || order.length === 0}
          confirm="Randomize the first race's pick order?"
          onConfirm={() => void action.run(() => rpc(client, 'randomize_initial_pick_order', { p_league_season_id: l.season.id }), 'Pick order randomized.')}
        >
          Randomize
        </ConfirmButton>
      </div>
    </Card>
  )
}

function RaceOrder({ race }: { race: LeagueRace }) {
  const l = useLeague()
  const { client } = useApp()
  const query = useQuery(`order:${race.league_race_id}`, async () => {
    const [order, turns] = await Promise.all([
      rpc(client, 'get_pick_order', { p_league_race_id: race.league_race_id }),
      unwrap(client.from('draft_turns').select('*').eq('league_race_id', race.league_race_id).order('turn_order')),
    ])
    return { order: order ?? [], turns }
  })
  useReloadOn(l.version, query.reload)
  const action = useAction(l.reload)
  const [draft, setDraft] = useState<{ from: string; order: string[] } | null>(null)

  return (
    <Loaded query={query}>
      {({ order: stored, turns }) => {
        const drafting = race.status === 'drafting'
        // A saved manual order can miss players who joined later.
        const base = drafting
          ? stored
          : [...stored.filter((id) => l.players.some((p) => p.id === id)), ...l.players.map((p) => p.id).filter((id) => !stored.includes(id))]
        const turnBy = new Map<string, Turn>(turns.map((t) => [t.member_id, t]))
        const key = base.join() + turns.map((t) => t.status).join()
        const order = draft?.from === key ? draft.order : base
        return (
          <div className="stack">
            <p className="hint">
              {drafting ? 'Only players still waiting can be moved.' : 'Saving sets a manual order for this race.'}
              {race.order_is_manual ? ' This race uses a manual order.' : ''}
            </p>
            <OrderEditor
              order={order}
              onChange={(o) => setDraft({ from: key, order: o })}
              name={l.memberName}
              locked={drafting ? (id) => turnBy.get(id)?.status !== 'waiting' : undefined}
              detail={drafting ? (id) => {
                const t = turnBy.get(id)
                return t && (t.status === 'picked' ? <Badge tone="good">Picked</Badge> : <TurnBadge turn={t} />)
              } : undefined}
            />
            <Feedback action={action} />
            <button
              type="button"
              className="primary"
              disabled={action.busy || order.length === 0}
              onClick={() => void action.run(() => rpc(client, 'set_pick_order', { p_league_race_id: race.league_race_id, p_member_ids: order }), 'Pick order saved.')}
            >
              Save race order
            </button>
          </div>
        )
      }}
    </Loaded>
  )
}

function Timing({ race }: { race: LeagueRace }) {
  const l = useLeague()
  const { client } = useApp()
  const action = useAction(l.reload)
  const [opens, setOpens] = useState(toLocalInput(race.draft_opens_at))
  const [locks, setLocks] = useState(toLocalInput(race.locks_at_override))
  const next = l.schedule.find((r) => r.is_enabled && ['scheduled', 'drafting', 'locked'].includes(r.status))
  const canOpen = l.isLive && race.status === 'scheduled' && next?.league_race_id === race.league_race_id

  return (
    <Card title="Draft timing">
      <p className="hint">
        {race.race_name} starts {race.starts_at ? formatDateTime(race.starts_at) : 'at a time not yet announced'}.
      </p>
      <Form
        onSubmit={() =>
          void action.run(
            () =>
              rpc(client, 'set_draft_timing', {
                p_league_race_id: race.league_race_id,
                p_draft_opens_at: fromLocalInput(opens),
                p_locks_at_override: fromLocalInput(locks),
              }),
            'Timing saved.',
          )
        }
      >
        {race.status === 'scheduled' && (
          <Field label="Don't open the draft before" hint="Leave empty to open as soon as possible.">
            <input type="datetime-local" value={opens} onChange={(e) => setOpens(e.target.value)} />
          </Field>
        )}
        <Field label="Lock picks at" hint="Leave empty to lock at the race start.">
          <input type="datetime-local" value={locks} onChange={(e) => setLocks(e.target.value)} />
        </Field>
        <Feedback action={action} />
        <button type="submit" disabled={action.busy}>
          Save timing
        </button>
      </Form>
      {canOpen && (
        <ConfirmButton
          danger={false}
          disabled={action.busy}
          confirm={`Open the draft for ${race.race_name} now?`}
          onConfirm={() => void action.run(() => rpc(client, 'open_draft', { p_league_race_id: race.league_race_id }), 'Draft opened.')}
        >
          Open draft now
        </ConfirmButton>
      )}
    </Card>
  )
}
