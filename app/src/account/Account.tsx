import { useState } from 'react'
import { Badge, Card, Check, ConfirmButton, Feedback, Field, Form, Loaded } from '../components/ui.tsx'
import { loadEmailPreferences, saveEmailPreferences, type EmailPreferences } from '../lib/automation.ts'
import { rpc } from '../lib/db.ts'
import { useAction, useQuery } from '../lib/hooks.ts'
import { useApp, type Membership } from '../lib/session.ts'

const emailOptions: [keyof EmailPreferences, string, string][] = [
  ['turn_expiring', 'Turn expiring', 'A reminder before your turn runs out.'],
  ['skipped', 'Skipped turn', 'When your turn runs out and you can still pick.'],
  ['lock_reminder', 'Lock reminder', 'Before picks lock, if you have no pick.'],
  ['results', 'Results', 'When race results are in.'],
]

export function Account() {
  const { client, userId, email, profile, memberships, refresh } = useApp()
  const [name, setName] = useState(profile.display_name)
  const action = useAction(refresh)
  const prefs = useQuery(`email-prefs:${userId}`, () => loadEmailPreferences(client, userId))

  return (
    <>
      <h1 className="page-title">Account</h1>
      <Card title="Profile" aside={profile.is_site_admin && <Badge tone="accent">Site admin</Badge>}>
        <p className="hint">{email}</p>
        <Form onSubmit={() => void action.run(() => rpc(client, 'update_profile', { p_display_name: name }), 'Name saved.')}>
          <Field label="Display name" hint="Used when you join or create a league.">
            <input required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Feedback action={action} />
          <button type="submit" disabled={action.busy}>
            Save name
          </button>
        </Form>
      </Card>

      <Card title="Email notifications">
        <Loaded query={prefs}>
          {(value) =>
            value ? (
              <EmailForm initial={value} />
            ) : (
              <p>Email preferences aren't available yet. You'll be able to choose which emails you get here.</p>
            )
          }
        </Loaded>
      </Card>

      {memberships.length > 0 && (
        <Card title="Your league memberships">
          <ul className="list divided">
            {memberships.map((m) => (
              <MembershipRow key={m.member_id} membership={m} />
            ))}
          </ul>
        </Card>
      )}

      <button type="button" onClick={() => void client.auth.signOut()}>
        Sign out
      </button>
    </>
  )
}

function EmailForm({ initial }: { initial: EmailPreferences }) {
  const { client } = useApp()
  const [prefs, setPrefs] = useState(initial)
  const [unavailable, setUnavailable] = useState(false)
  const action = useAction()

  if (unavailable) return <p>Email preferences can't be changed yet. Check back later.</p>

  return (
    <Form
      onSubmit={() =>
        void action.run(async () => {
          if (!(await saveEmailPreferences(client, prefs))) setUnavailable(true)
        }, 'Email preferences saved.')
      }
    >
      <p className="hint">You'll always get an email when it's your turn. Choose the others.</p>
      {emailOptions.map(([key, label, hint]) => (
        <Check key={key} label={label} hint={hint} checked={prefs[key]} onChange={(v) => setPrefs({ ...prefs, [key]: v })} />
      ))}
      <Feedback action={action} />
      <button type="submit" className="primary" disabled={action.busy}>
        Save email preferences
      </button>
    </Form>
  )
}

function MembershipRow({ membership }: { membership: Membership }) {
  const { client, refresh } = useApp()
  const [name, setName] = useState(membership.display_name)
  const action = useAction(refresh)
  return (
    <li className="stack">
      <strong>{membership.league_name}</strong>
      <Form className="inline-form" onSubmit={() => void action.run(() => rpc(client, 'rename_member', { p_member_id: membership.member_id, p_display_name: name }), 'Saved.')}>
        <input aria-label={`Your name in ${membership.league_name}`} required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
        <button type="submit" disabled={action.busy}>
          Rename
        </button>
      </Form>
      <Feedback action={action} />
      <ConfirmButton
        confirm={`Leave ${membership.league_name}? You'll need a new invite to rejoin.`}
        disabled={action.busy}
        onConfirm={() => void action.run(() => rpc(client, 'remove_member', { p_member_id: membership.member_id }))}
      >
        Leave league
      </ConfirmButton>
    </li>
  )
}
