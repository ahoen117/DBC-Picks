import { supabase } from './lib/supabase.ts'

export default function App() {
  return (
    <div className="shell">
      <header className="topbar">
        <h1>DBC Picks</h1>
      </header>
      <main className="content">
        <section className="card">
          <h2>2027 season</h2>
          <p>The new picks league site is being built. League home, drafting, and standings will live here.</p>
          <p className="status" data-ready={supabase !== null}>
            {supabase ? 'Supabase configured' : 'Supabase not configured'}
          </p>
        </section>
      </main>
    </div>
  )
}
