import { useState } from 'react'
import { Account } from './account/Account.tsx'
import { SignIn } from './auth/SignIn.tsx'
import { takeRedirectError, useSession } from './auth/useSession.ts'
import { captureInvite } from './lib/invite.ts'
import { supabase, type DbClient } from './lib/supabase.ts'

const initialInvite = captureInvite()
const redirectError = takeRedirectError()

export default function App() {
  return (
    <div className="shell">
      <header className="topbar">
        <h1>DBC Picks</h1>
      </header>
      <main className="content">
        {supabase ? (
          <SignedInGate client={supabase} />
        ) : (
          <section className="card">
            <h2>Setup needed</h2>
            <p>Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY to connect this site.</p>
          </section>
        )}
      </main>
    </div>
  )
}

function SignedInGate({ client }: { client: DbClient }) {
  const { session, loading } = useSession(client)
  const [invite, setInvite] = useState(initialInvite)

  if (loading) return <p className="hint">Loading…</p>
  if (!session) {
    return (
      <SignIn
        client={client}
        initialError={redirectError}
        notice={invite ? 'Sign in to accept your league invite.' : undefined}
      />
    )
  }
  return (
    <Account
      key={session.user.id}
      client={client}
      userId={session.user.id}
      email={session.user.email}
      invite={invite}
      onInviteDone={() => setInvite(null)}
    />
  )
}
