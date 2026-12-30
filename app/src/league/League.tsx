import { lazy, Suspense, useMemo } from 'react'
import { StartSeason } from '../commissioner/StartSeason.tsx'
import { Badge, Card, Loaded, Loading } from '../components/ui.tsx'
import { seasonStatus } from '../lib/format.ts'
import { usePolling, useQuery } from '../lib/hooks.ts'
import { href, navigate } from '../lib/router.ts'
import { useApp } from '../lib/session.ts'
import { buildLeague, canPick, defaultSeason, LeagueContext, loadLeague, loadSeason } from './data.ts'
import { Grid } from './Grid.tsx'
import { History } from './History.tsx'
import { Home } from './Home.tsx'
import { PickDriver } from './PickDriver.tsx'
import { Standings } from './Standings.tsx'

const Commissioner = lazy(() => import('../commissioner/Commissioner.tsx').then((m) => ({ default: m.Commissioner })))

export function League({ leagueId, path }: { leagueId: string; path: string[] }) {
  const { client, userId, refresh } = useApp()
  const [seasonParam, tabParam, sub] = path
  const infoQuery = useQuery(`league:${leagueId}`, () => loadLeague(client, leagueId, userId))
  const info = infoQuery.data
  const season = info ? (info.seasons.find((s) => s.id === seasonParam) ?? defaultSeason(info.seasons)) : undefined
  const target = info && seasonParam && !info.seasons.some((s) => s.id === seasonParam) ? seasonParam : season?.id
  const query = useQuery(`season:${target ?? 'none'}`, async () => {
    if (!target) return null
    // Re-read the league so rules, names, and members stay current.
    const fresh = await loadLeague(client, leagueId, userId)
    if (!fresh) return null
    const latest = fresh.seasons.find((s) => s.id === target) ?? defaultSeason(fresh.seasons)
    if (!latest) return null
    return { info: fresh, data: await loadSeason(client, latest) }
  })
  usePolling(query.reload, 30000, query.data?.data.season.status === 'active')

  const value = useMemo(
    () => (query.data ? buildLeague(query.data.info, query.data.data, query.reload) : null),
    [query.data, query.reload],
  )

  const missing = (
    <Card title="League not found">
      <p>This league doesn't exist or you're no longer a member.</p>
      <a href={href()} onClick={refresh}>
        Back to your leagues
      </a>
    </Card>
  )

  if (info === undefined) return <Loaded query={infoQuery}>{() => null}</Loaded>
  if (info === null) return missing
  if (!target) {
    return (
      <>
        <h1 className="page-title">{info.league.name}</h1>
        <Card title="No season yet">
          <p>{info.me.role === 'commissioner' ? 'Start a season to begin playing.' : 'Your commissioner has not started a season yet.'}</p>
          {info.me.role === 'commissioner' && <StartSeason leagueId={info.league.id} existing={[]} />}
        </Card>
      </>
    )
  }

  return (
    <Loaded query={query}>
      {() => {
        if (!value) return missing
        const l = value
        const tabs: [string, string, string][] = [
          ['home', 'Home', '◉'],
          ...(l.season.status === 'completed' ? [] : ([['pick', 'Pick', '✎']] as [string, string, string][])),
          ['standings', 'Standings', '≡'],
          ['history', 'Results', '✓'],
          ['grid', 'Grid', '▦'],
          ...(l.isCommissioner ? ([['manage', 'Manage', '⚙']] as [string, string, string][]) : []),
        ]
        const tab = tabs.some(([id]) => id === tabParam) ? tabParam : 'home'
        const pickable = canPick(l)

        return (
          <LeagueContext.Provider value={l}>
            <div className="league-head">
              <div className="grow">
                <h1 className="page-title">{l.league.name}</h1>
                {l.season.status !== 'active' && (
                  <Badge tone={l.season.status === 'completed' ? 'neutral' : 'warn'}>
                    {l.season.year} · {seasonStatus[l.season.status] ?? l.season.status}
                  </Badge>
                )}
              </div>
              <label className="season-picker">
                <span className="sr-only">Season</span>
                <select
                  value={l.season.id}
                  onChange={(e) => navigate('league', l.league.id, e.target.value, tab)}
                >
                  {l.seasons.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.year}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <nav className="league-nav" aria-label="League">
              {tabs.map(([id, text, icon]) => (
                <a key={id} href={href(...l.base, id)} aria-current={id === tab ? 'page' : undefined}>
                  <span className="nav-icon" aria-hidden="true">
                    {icon}
                  </span>
                  <span>{text}</span>
                  {id === 'pick' && pickable && <span className="dot" aria-label="Your turn" />}
                </a>
              ))}
            </nav>
            {query.error && <p className="hint">Couldn't refresh: {query.error}</p>}
            <div className="league-body" key={l.season.id}>
              {tab === 'home' && <Home />}
              {tab === 'pick' && <PickDriver />}
              {tab === 'standings' && <Standings />}
              {tab === 'history' && <History />}
              {tab === 'grid' && <Grid />}
              {tab === 'manage' && (
                <Suspense fallback={<Loading />}>
                  <Commissioner section={sub} />
                </Suspense>
              )}
            </div>
          </LeagueContext.Provider>
        )
      }}
    </Loaded>
  )
}
