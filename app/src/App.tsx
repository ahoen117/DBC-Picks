import { useEffect, useState, type ReactNode } from 'react'
import { PublicHome } from './auth/PublicHome.tsx'
import { SignIn } from './auth/SignIn.tsx'
import { takeRedirectError, useSession } from './auth/useSession.ts'
import { Loading } from './components/ui.tsx'
import { captureInvite } from './lib/invite.ts'
import { href, navigate, useRoute } from './lib/router.ts'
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

function PublicShell({ children, signIn }: { children: ReactNode; signIn?: boolean }) {
  return (
    <div className="shell">
      <header className="topbar">
        <div className="topbar-inner">
          <a className="brand" href={href()}>
            Stock Car Picks
          </a>
          <a className="button public-signin" href={href('signin')} aria-current={signIn ? 'page' : undefined}>
            Sign in
          </a>
        </div>
      </header>
      <main className="content narrow">{children}</main>
    </div>
  )
}

function SignedInGate({ client }: { client: DbClient }) {
  const { session, loading } = useSession(client)
  const [invite, setInvite] = useState(initialInvite)
  const route = useRoute()

  useEffect(() => {
    if (session && route[0] === 'signin') navigate()
  }, [session, route])

  if (loading) {
    return (
      <Plain>
        <Loading />
      </Plain>
    )
  }
  if (!session) {
    const notice = invite ? 'Sign in to accept your league invite.' : undefined
    const showSignIn = route[0] === 'signin' || Boolean(redirectError)
    return (
      <PublicShell signIn={showSignIn}>
        {showSignIn ? <SignIn client={client} initialError={redirectError} notice={notice} /> : <PublicHome invite={Boolean(invite)} />}
      </PublicShell>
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
