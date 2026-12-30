import { useState } from 'react'
import { Badge, Card, Feedback, Field, Form } from '../components/ui.tsx'
import { rpc, unwrap } from '../lib/db.ts'
import { useAction, useQuery } from '../lib/hooks.ts'
import { href, navigate } from '../lib/router.ts'
import { useApp } from '../lib/session.ts'

export function Leagues() {
  const { client, profile, memberships, refresh } = useApp()
  const canCreate = profile.can_create_leagues || profile.is_site_admin
  const seasons = useQuery(`seasons:${canCreate}`, async () =>
    canCreate ? unwrap(client.from('seasons').select('*').order('year', { ascending: false })) : [],
  )
  const action = useAction()
  const [name, setName] = useState('')
  const [seasonId, setSeasonId] = useState('')
  const chosen = seasonId || seasons.data?.[0]?.id || ''

  return (
    <>
      <h1 className="page-title">Your leagues</h1>
      {memberships.length === 0 ? (
        <Card>
          <p>You haven't joined a league yet. Ask your commissioner for an invite link.</p>
        </Card>
      ) : (
        <ul className="list">
          {memberships.map((m) => (
            <li key={m.league_id}>
              <a className="card league-link" href={href('league', m.league_id)}>
                <span className="grow">
                  <strong>{m.league_name}</strong>
                  <span className="hint">Playing as {m.display_name}</span>
                </span>
                {m.role === 'commissioner' && <Badge tone="accent">Commissioner</Badge>}
                <span aria-hidden="true" className="chevron">
                  ›
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}

      {canCreate && (
        <Card title="Create a league">
          <Form
            onSubmit={() =>
              void action.run(async () => {
                const league = await rpc(client, 'create_league', { p_name: name, p_season_id: chosen || undefined })
                refresh()
                navigate('league', league.id)
              })
            }
          >
            <Field label="League name">
              <input required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            {seasons.data && seasons.data.length > 0 && (
              <Field label="Season">
                <select value={chosen} onChange={(e) => setSeasonId(e.target.value)}>
                  {seasons.data.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            {seasons.data?.length === 0 && <p className="hint">No seasons are set up yet. You can add one to the league later.</p>}
            <Feedback action={action} />
            <button type="submit" className="primary" disabled={action.busy}>
              Create league
            </button>
          </Form>
        </Card>
      )}
    </>
  )
}
