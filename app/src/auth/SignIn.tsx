import { useEffect, useState, type FormEvent } from 'react'
import { Check } from '../components/ui.tsx'
import { readKeepSignedIn, supabaseKey, supabaseUrl, writeKeepSignedIn, type DbClient } from '../lib/supabase.ts'

type Props = {
  client: DbClient
  initialError?: string | null
  notice?: string
}

export function SignIn({ client, initialError, notice }: Props) {
  const [email, setEmail] = useState('')
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(initialError ?? null)
  const [googleEnabled, setGoogleEnabled] = useState<boolean | null>(null)
  const [keepSignedIn, setKeepSignedIn] = useState(readKeepSignedIn)

  useEffect(() => {
    let active = true
    fetch(`${supabaseUrl}/auth/v1/settings`, { headers: { apikey: supabaseKey ?? '' } })
      .then((res) => (res.ok ? res.json() : null))
      .then((settings: { external?: { google?: boolean } } | null) => {
        if (active && settings) setGoogleEnabled(Boolean(settings.external?.google))
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [])

  const redirectTo = window.location.origin + window.location.pathname

  function rememberChoice(value: boolean) {
    setKeepSignedIn(value)
    writeKeepSignedIn(value)
  }

  async function sendLink(event: FormEvent) {
    event.preventDefault()
    const address = email.trim()
    writeKeepSignedIn(keepSignedIn)
    setBusy(true)
    setError(null)
    const { error } = await client.auth.signInWithOtp({
      email: address,
      options: { emailRedirectTo: redirectTo, shouldCreateUser: true },
    })
    setBusy(false)
    if (error) setError(error.message)
    else setSentTo(address)
  }

  async function verifyCode(event: FormEvent) {
    event.preventDefault()
    if (!sentTo) return
    writeKeepSignedIn(keepSignedIn)
    setBusy(true)
    setError(null)
    const { error } = await client.auth.verifyOtp({ email: sentTo, token: code.trim(), type: 'email' })
    setBusy(false)
    if (error) setError(error.message)
  }

  async function signInWithGoogle() {
    writeKeepSignedIn(keepSignedIn)
    setBusy(true)
    setError(null)
    const { error } = await client.auth.signInWithOAuth({ provider: 'google', options: { redirectTo } })
    if (error) {
      setBusy(false)
      setError(error.message)
    }
  }

  return (
    <section className="card">
      <h2>Sign in</h2>
      {notice && <p>{notice}</p>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      <Check
        label="Keep me signed in"
        hint="Leave this off to sign out when this tab closes."
        checked={keepSignedIn}
        onChange={rememberChoice}
      />

      {sentTo ? (
        <>
          <p role="status">
            We sent a sign-in link to <strong>{sentTo}</strong>. Open it on this device, or enter the code from the email.
          </p>
          <form className="stack" onSubmit={verifyCode}>
            <label className="field">
              <span>Code</span>
              <input
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6,10}"
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </label>
            <button type="submit" className="primary" disabled={busy}>
              Sign in with code
            </button>
          </form>
          <button
            type="button"
            className="link"
            onClick={() => {
              setSentTo(null)
              setCode('')
              setError(null)
            }}
          >
            Use a different email
          </button>
        </>
      ) : (
        <>
          <form className="stack" onSubmit={sendLink}>
            <label className="field">
              <span>Email</span>
              <input
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </label>
            <button type="submit" className="primary" disabled={busy}>
              Email me a sign-in link
            </button>
          </form>
          <div className="divider">or</div>
          <button type="button" onClick={signInWithGoogle} disabled={busy || googleEnabled === false}>
            Continue with Google
          </button>
          {googleEnabled === false && <p className="hint">Google sign-in isn't set up for this site yet.</p>}
        </>
      )}
    </section>
  )
}
