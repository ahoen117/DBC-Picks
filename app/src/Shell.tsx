import { lazy, Suspense } from 'react'
import { Account } from './account/Account.tsx'
import { InviteCard } from './account/InviteCard.tsx'
import { Leagues } from './account/Leagues.tsx'
import { Card, Loaded, Loading } from './components/ui.tsx'
import { League } from './league/League.tsx'
import { unwrap } from './lib/db.ts'
import { useQuery } from './lib/hooks.ts'
import { clearInvite } from './lib/invite.ts'
import { href, navigate, useRoute } from './lib/router.ts'
import { SessionContext, type Membership } from './lib/session.ts'
import type { DbClient } from './lib/supabase.ts'

const Admin = lazy(() => import('./admin/Admin.tsx').then((m) => ({ default: m.Admin })))

type Props = {
  client: DbClient
  userId: string
  email: string | undefined
  invite: string | null
  onInviteDone: () => void
}

export function Shell({ client, userId, email, invite, onInviteDone }: Props) {
  const route = useRoute()
  const query = useQuery(`session:${userId}`, async () => {
    const [profile, members] = await Promise.all([
      unwrap(client.from('profiles').select('*').eq('id', userId).single()),
      unwrap(
        client
          .from('members')
          .select('id, league_id, role, display_name, leagues(name, archived_at)')
          .eq('user_id', userId)
          .eq('status', 'active')
          .order('joined_at'),
      ),
    ])
    const memberships: Membership[] = members
      .filter((m) => !m.leagues.archived_at)
      .map((m) => ({ member_id: m.id, league_id: m.league_id, league_name: m.leagues.name, display_name: m.display_name, role: m.role }))
    return { profile, memberships }
  })

  const [page, ...rest] = route
  const isAdmin = query.data?.profile.is_site_admin ?? false

  return (
    <div className="shell">
      <header className="topbar">
        <div className="topbar-inner">
          <a className="brand" href={href()}>
            Stock Car Picks
          </a>
          <nav className="topnav" aria-label="Main">
            <a href={href()} aria-current={!page ? 'page' : undefined}>
              Leagues
            </a>
            {isAdmin && (
              <a href={href('admin')} aria-current={page === 'admin' ? 'page' : undefined}>
                Admin
              </a>
            )}
            <a href={href('account')} aria-current={page === 'account' ? 'page' : undefined}>
              Account
            </a>
          </nav>
        </div>
      </header>
      <main className={`content ${page === 'league' || page === 'admin' ? 'wide' : 'narrow'}`}>
        <Loaded query={query}>
          {({ profile, memberships }) => (
            <SessionContext.Provider value={{ client, userId, email, profile, memberships, refresh: query.reload }}>
              {invite && (
                <InviteCard
                  token={invite}
                  onDone={(leagueId) => {
                    clearInvite()
                    onInviteDone()
                    if (leagueId) {
                      query.reload()
                      navigate('league', leagueId)
                    }
                  }}
                />
              )}
              {!page && <Leagues />}
              {page === 'account' && <Account />}
              {page === 'league' && rest[0] && <League key={rest[0]} leagueId={rest[0]} path={rest.slice(1)} />}
              {page === 'admin' &&
                (isAdmin ? (
                  <Suspense fallback={<Loading />}>
                    <Admin path={rest} />
                  </Suspense>
                ) : (
                  <Card title="Site admin only">
                    <p>This page is for site admins.</p>
                  </Card>
                ))}
              {page && !['account', 'league', 'admin'].includes(page) && (
                <Card title="Page not found">
                  <a href={href()}>Back to your leagues</a>
                </Card>
              )}
            </SessionContext.Provider>
          )}
        </Loaded>
      </main>
    </div>
  )
}
