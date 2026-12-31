import { useState, type ReactNode } from 'react'
import { SignIn } from './auth/SignIn.tsx'
import { takeRedirectError, useSession } from './auth/useSession.ts'
import { Loading } from './components/ui.tsx'
import { captureInvite } from './lib/invite.ts'
import { supabase, type DbClient } from './lib/supabase.ts'
import { Shell } from './Shell.tsx'

const initialInvite = captureInvite()
const redirectError = takeRedirectError()

export default function App() {
  if (!supabase) {
    return (
      <Plain>
        <section className="card">
          <h2>Setup needed</h2>
          <p>Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY to connect this site.</p>
        </section>
      </Plain>
    )
  }
  return <SignedInGate client={supabase} />
}

function Plain({ children }: { children: ReactNode }) {
  return (
    <div className="shell">
      <header className="topbar">
        <div className="topbar-inner">
          <span className="brand">Stock Car Picks</span>
        </div>
      </header>
      <main className="content narrow">{children}</main>
    </div>
  )
}

function SignedInGate({ client }: { client: DbClient }) {
  const { session, loading } = useSession(client)
  const [invite, setInvite] = useState(initialInvite)

  if (loading) {
    return (
      <Plain>
        <Loading />
      </Plain>
    )
  }
  if (!session) {
    return (
      <Plain>
        <SignIn client={client} initialError={redirectError} notice={invite ? 'Sign in to accept your league invite.' : undefined} />
      </Plain>
    )
  }
  return (
    <Shell
      key={session.user.id}
      client={client}
      userId={session.user.id}
      email={session.user.email}
      invite={invite}
      onInviteDone={() => setInvite(null)}
    />
  )
}
