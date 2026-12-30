import { useState } from 'react'
import { Badge, Card, Check, ConfirmButton, CopyField, Feedback, Field, Form, Loaded } from '../components/ui.tsx'
import { useLeague } from '../league/data.ts'
import { rpc, unwrap, type Member } from '../lib/db.ts'
import { formatStamp } from '../lib/format.ts'
import { useAction, useQuery, useReloadOn } from '../lib/hooks.ts'
import { inviteUrl } from '../lib/invite.ts'
import { useApp } from '../lib/session.ts'

export function People() {
  const l = useLeague()
  const { client } = useApp()
  const [name, setName] = useState('')
  const add = useAction(l.reload)
  const active = l.members.filter((m) => m.status === 'active').sort((a, b) => a.display_name.localeCompare(b.display_name))

  return (
    <div className="columns">
      <div className="stack-lg">
        <Invites />
      </div>
      <div className="stack-lg">
        <Card title="Players" aside={<span className="hint">{`${l.players.length} playing in ${l.season.year}`}</span>}>
          <ul className="list divided">
            {active.map((m) => (
              <MemberRow key={m.id} member={m} />
            ))}
          </ul>
        </Card>
        <Card title="Add a player without an account">
          <Form
            onSubmit={() =>
              void add.run(async () => {
                await rpc(client, 'add_placeholder_member', { p_league_id: l.league.id, p_display_name: name })
                setName('')
              }, 'Player added.')
            }
          >
            <p className="hint">You enter their picks until they claim the spot with an invite.</p>
            <Field label="Player name">
              <input required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Feedback action={add} />
            <button type="submit" disabled={add.busy}>
              Add player
            </button>
          </Form>
        </Card>
      </div>
    </div>
  )
}

function MemberRow({ member }: { member: Member }) {
  const l = useLeague()
  const { client, refresh } = useApp()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState(member.display_name)
  const action = useAction(() => {
    l.reload()
    if (member.id === l.me.id) refresh()
  })
  const playing = l.seasonMembers.some((s) => s.member_id === member.id)
  const isMe = member.id === l.me.id

  return (
    <li className="stack">
      <div className="row">
        <span className="grow">
          <strong>{member.display_name}</strong>
          {isMe && <span className="hint"> (you)</span>}
          <span className="badges">
            {member.role === 'commissioner' && <Badge tone="accent">Commissioner</Badge>}
            {!member.user_id && <Badge tone="warn">No account</Badge>}
            {!playing && <Badge>Sitting out</Badge>}
          </span>
        </span>
        <button type="button" aria-expanded={open} aria-label={`Edit ${member.display_name}`} onClick={() => setOpen(!open)}>
          {open ? 'Done' : 'Edit'}
        </button>
      </div>
      {open && (
        <div className="stack panel">
          <Form className="inline-form" onSubmit={() => void action.run(() => rpc(client, 'rename_member', { p_member_id: member.id, p_display_name: name }), 'Renamed.')}>
            <input aria-label="Player name" required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
            <button type="submit" disabled={action.busy}>
              Rename
            </button>
          </Form>
          <Check
            label={`Plays in ${l.season.year}`}
            checked={playing}
            disabled={action.busy}
            onChange={(v) => void action.run(() => rpc(client, 'set_season_member', { p_league_season_id: l.season.id, p_member_id: member.id, p_playing: v }))}
          />
          <div className="actions">
            {member.user_id && (
              <ConfirmButton
                danger={false}
                disabled={action.busy}
                confirm={member.role === 'commissioner' ? `Make ${member.display_name} a regular member?` : `Make ${member.display_name} a commissioner?`}
                onConfirm={() =>
                  void action.run(() =>
                    rpc(client, 'set_member_role', { p_member_id: member.id, p_role: member.role === 'commissioner' ? 'member' : 'commissioner' }),
                  )
                }
              >
                {member.role === 'commissioner' ? 'Remove commissioner' : 'Make commissioner'}
              </ConfirmButton>
            )}
            {!isMe && (
              <ConfirmButton
                disabled={action.busy}
                confirm={`Remove ${member.display_name} from the league? Their past scores stay.`}
                onConfirm={() => void action.run(() => rpc(client, 'remove_member', { p_member_id: member.id }))}
              >
                Remove from league
              </ConfirmButton>
            )}
          </div>
        </div>
      )}
      <Feedback action={action} />
    </li>
  )
}

function Invites() {
  const l = useLeague()
  const { client } = useApp()
  const invites = useQuery(`invites:${l.league.id}`, async () => {
    const rows = await unwrap(
      client
        .from('invites')
        .select('id, role, claim_member_id, email, max_uses, use_count, expires_at, revoked_at, created_at')
        .eq('league_id', l.league.id)
        .is('revoked_at', null)
        .gt('expires_at', new Date().toISOString())
        .order('created_at', { ascending: false }),
    )
    return rows.filter((i) => i.use_count < i.max_uses)
  })
  useReloadOn(l.version, invites.reload)
  const action = useAction(invites.reload)
  const [role, setRole] = useState('member')
  const [uses, setUses] = useState('1')
  const [hours, setHours] = useState('168')
  const [email, setEmail] = useState('')
  const [claim, setClaim] = useState('')
  const [link, setLink] = useState<string | null>(null)
  const unclaimed = l.members.filter((m) => m.status === 'active' && !m.user_id)
  const claimId = unclaimed.some((m) => m.id === claim) ? claim : ''
  const single = role === 'commissioner' || Boolean(claimId)

  return (
    <Card title="Invite links">
      <Form
        onSubmit={() =>
          void action.run(async () => {
            const [invite] = await rpc(client, 'create_invite', {
              p_league_id: l.league.id,
              p_role: role,
              p_max_uses: single ? 1 : Number(uses),
              p_expires_in_hours: Number(hours),
              p_email: email.trim() || undefined,
              p_claim_member_id: claimId || undefined,
            })
            setLink(inviteUrl(invite.token))
            setEmail('')
            setClaim('')
          })
        }
      >
        {unclaimed.length > 0 && (
          <Field label="Who is it for?">
            <select value={claimId} onChange={(e) => setClaim(e.target.value)}>
              <option value="">A new player</option>
              {unclaimed.map((m) => (
                <option key={m.id} value={m.id}>
                  Claim {m.display_name}'s spot
                </option>
              ))}
            </select>
          </Field>
        )}
        <div className="form-grid">
          <Field label="Role">
            <select value={role} onChange={(e) => setRole(e.target.value)}>
              <option value="member">Member</option>
              <option value="commissioner">Commissioner</option>
            </select>
          </Field>
          <Field label="Expires after">
            <select value={hours} onChange={(e) => setHours(e.target.value)}>
              <option value="24">1 day</option>
              <option value="72">3 days</option>
              <option value="168">1 week</option>
              <option value="336">2 weeks</option>
              <option value="720">30 days</option>
            </select>
          </Field>
          {!single && (
            <Field label="Uses">
              <input type="number" min={1} max={100} required value={uses} onChange={(e) => setUses(e.target.value)} />
            </Field>
          )}
        </div>
        <Field label="Limit to email (optional)">
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Anyone with the link" />
        </Field>
        <button type="submit" className="primary" disabled={action.busy}>
          Create invite link
        </button>
      </Form>
      {link && (
        <div className="stack panel">
          <p className="success">Copy this link now. It won't be shown again.</p>
          <CopyField value={link} label="Invite link" />
        </div>
      )}
      <Feedback action={action} />
      <h3>Open invites</h3>
      <Loaded query={invites}>
        {(rows) =>
          rows.length === 0 ? (
            <p>No open invites.</p>
          ) : (
            <ul className="list divided">
              {rows.map((i) => (
                <li key={i.id} className="row">
                  <span className="grow">
                    <strong>{i.claim_member_id ? `Claim ${l.memberName(i.claim_member_id)}` : i.role === 'commissioner' ? 'Commissioner' : 'Member'}</strong>
                    <span className="hint block">
                      {i.use_count}/{i.max_uses} used · expires {formatStamp(i.expires_at)}
                      {i.email ? ` · ${i.email}` : ''}
                    </span>
                  </span>
                  <ConfirmButton
                    confirm="Revoke this invite link?"
                    disabled={action.busy}
                    onConfirm={() => void action.run(() => rpc(client, 'revoke_invite', { p_invite_id: i.id }), 'Invite revoked.')}
                  >
                    Revoke
                  </ConfirmButton>
                </li>
              ))}
            </ul>
          )
        }
      </Loaded>
    </Card>
  )
}
