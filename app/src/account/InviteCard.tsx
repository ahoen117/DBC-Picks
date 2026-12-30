import { useState } from 'react'
import { Card, ErrorText, Field, Form } from '../components/ui.tsx'
import { rpc } from '../lib/db.ts'
import { useAction, useQuery } from '../lib/hooks.ts'
import { useApp } from '../lib/session.ts'

export function InviteCard({ token, onDone }: { token: string; onDone: (leagueId?: string) => void }) {
  const { client, profile } = useApp()
  const query = useQuery(`invite:${token}`, async () => (await rpc(client, 'get_invite', { p_token: token }))[0])
  const action = useAction()
  const [name, setName] = useState(profile.display_name)
  const preview = query.data

  return (
    <Card title="League invite" className="highlight">
      <ErrorText>{query.error ?? action.error}</ErrorText>
      {query.loading && <p>Checking your invite…</p>}
      {preview && preview.already_member && (
        <>
          <p>You're already in {preview.league_name}.</p>
          <button type="button" className="primary" onClick={() => onDone(preview.league_id)}>
            Open league
          </button>
        </>
      )}
      {preview && !preview.already_member && (
        <Form
          onSubmit={() =>
            void action.run(async () => {
              const member = await rpc(client, 'accept_invite', {
                p_token: token,
                p_display_name: preview.claim_display_name ? undefined : name,
              })
              onDone(member.league_id)
            })
          }
        >
          <p>
            Join <strong>{preview.league_name}</strong>
            {preview.claim_display_name ? ` as ${preview.claim_display_name}` : ''}
            {preview.role === 'commissioner' ? ' as a commissioner' : ''}.
          </p>
          {!preview.claim_display_name && (
            <Field label="Your name in this league">
              <input required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
          )}
          <button type="submit" className="primary" disabled={action.busy}>
            Accept invite
          </button>
        </Form>
      )}
      <button type="button" className="link" onClick={() => onDone()}>
        Dismiss
      </button>
    </Card>
  )
}
