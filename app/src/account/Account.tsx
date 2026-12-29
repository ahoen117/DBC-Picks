import { useEffect, useState, type FormEvent } from 'react'
import type { Database } from '../lib/database.types.ts'
import { clearInvite, inviteUrl } from '../lib/invite.ts'
import type { DbClient } from '../lib/supabase.ts'

type Tables = Database['public']['Tables']
type Profile = Pick<Tables['profiles']['Row'], 'display_name' | 'is_site_admin' | 'can_create_leagues'>
type Membership = Pick<Tables['members']['Row'], 'league_id' | 'role'> & { leagues: { name: string } }
type InvitePreview = Database['public']['Functions']['get_invite']['Returns'][number]

type Props = {
  client: DbClient
  userId: string
  email: string | undefined
  invite: string | null
  onInviteDone: () => void
}

export function Account({ client, userId, email, invite, onInviteDone }: Props) {
  const [profile, setProfile] = useState<Profile | null>(null)
  const [memberships, setMemberships] = useState<Membership[]>([])
  const [error, setError] = useState<string | null>(null)
  const [leagueName, setLeagueName] = useState('')
  const [busy, setBusy] = useState(false)
  const [links, setLinks] = useState<Record<string, string>>({})

  const [version, setVersion] = useState(0)
  const reload = () => setVersion((v) => v + 1)

  useEffect(() => {
    let active = true
    Promise.all([
      client.from('profiles').select('display_name, is_site_admin, can_create_leagues').eq('id', userId).single(),
      client
        .from('members')
        .select('league_id, role, leagues(name)')
        .eq('user_id', userId)
        .eq('status', 'active')
        .order('joined_at'),
    ]).then(([p, m]) => {
      if (!active) return
      if (p.error || m.error) {
        setError((p.error ?? m.error)!.message)
        return
      }
      setProfile(p.data)
      setMemberships(m.data)
    })
    return () => {
      active = false
    }
  }, [client, userId, version])

  async function createLeague(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    const { error } = await client.rpc('create_league', { p_name: leagueName })
    setBusy(false)
    if (error) return setError(error.message)
    setLeagueName('')
    reload()
  }

  async function createInvite(leagueId: string) {
    setError(null)
    const { data, error } = await client.rpc('create_invite', { p_league_id: leagueId })
    if (error) return setError(error.message)
    const token = data[0].token
    setLinks((prev) => ({ ...prev, [leagueId]: inviteUrl(token) }))
  }

  const canCreate = profile !== null && (profile.can_create_leagues || profile.is_site_admin)

  return (
    <>
      {invite && (
        <InviteCard
          client={client}
          token={invite}
          onDone={(accepted) => {
            clearInvite()
            onInviteDone()
            if (accepted) reload()
          }}
        />
      )}

      <section className="card">
        <div className="row">
          <div>
            <h2>{profile?.display_name ?? 'Your account'}</h2>
            <p className="hint">{email}</p>
          </div>
          <button type="button" onClick={() => void client.auth.signOut()}>
            Sign out
          </button>
        </div>
        {profile?.is_site_admin && <p className="status">Site admin</p>}
      </section>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      <section className="card">
        <h2>Your leagues</h2>
        {memberships.length === 0 && <p>You haven't joined a league yet. Ask your commissioner for an invite link.</p>}
        <ul className="list">
          {memberships.map((m) => (
            <li key={m.league_id} className="stack">
              <div className="row">
                <div>
                  <strong>{m.leagues.name}</strong>
                  <p className="hint">{m.role === 'commissioner' ? 'Commissioner' : 'Member'}</p>
                </div>
                {m.role === 'commissioner' && (
                  <button type="button" onClick={() => void createInvite(m.league_id)}>
                    Create invite link
                  </button>
                )}
              </div>
              {links[m.league_id] && (
                <input readOnly aria-label="Invite link" value={links[m.league_id]} onFocus={(e) => e.target.select()} />
              )}
            </li>
          ))}
        </ul>
      </section>

      {canCreate && (
        <section className="card">
          <h2>Create a league</h2>
          <form className="stack" onSubmit={createLeague}>
            <label className="field">
              <span>League name</span>
              <input required maxLength={80} value={leagueName} onChange={(e) => setLeagueName(e.target.value)} />
            </label>
            <button type="submit" className="primary" disabled={busy}>
              Create league
            </button>
          </form>
        </section>
      )}
    </>
  )
}

function InviteCard({ client, token, onDone }: { client: DbClient; token: string; onDone: (accepted: boolean) => void }) {
  const [preview, setPreview] = useState<InvitePreview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let active = true
    client.rpc('get_invite', { p_token: token }).then(({ data, error }) => {
      if (!active) return
      if (error) setError(error.message)
      else setPreview(data[0] ?? null)
    })
    return () => {
      active = false
    }
  }, [client, token])

  async function accept() {
    setBusy(true)
    setError(null)
    const { error } = await client.rpc('accept_invite', { p_token: token })
    setBusy(false)
    if (error) setError(error.message)
    else onDone(true)
  }

  return (
    <section className="card">
      <h2>League invite</h2>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!preview && !error && <p>Checking your invite…</p>}
      {preview &&
        (preview.already_member ? (
          <p>You're already in {preview.league_name}.</p>
        ) : (
          <>
            <p>
              Join <strong>{preview.league_name}</strong>
              {preview.claim_display_name ? ` as ${preview.claim_display_name}` : ''}
              {preview.role === 'commissioner' ? ' as a commissioner' : ''}.
            </p>
            <button type="button" className="primary" disabled={busy} onClick={() => void accept()}>
              Accept invite
            </button>
          </>
        ))}
      <button type="button" className="link" onClick={() => onDone(false)}>
        Dismiss
      </button>
    </section>
  )
}
