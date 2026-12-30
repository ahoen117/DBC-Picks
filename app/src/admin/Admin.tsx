import { Tabs } from '../components/ui.tsx'
import { Jobs } from './Jobs.tsx'
import { LeaguesAdmin } from './LeaguesAdmin.tsx'
import { Roster } from './Roster.tsx'
import { Schedule } from './Schedule.tsx'
import { Users } from './Users.tsx'

const tabs: [string, string][] = [
  ['users', 'Users'],
  ['schedule', 'Schedule'],
  ['roster', 'Roster'],
  ['leagues', 'Leagues'],
  ['jobs', 'Jobs'],
]

export function Admin({ path }: { path: string[] }) {
  const [tabParam, ...rest] = path
  const tab = tabs.some(([id]) => id === tabParam) ? tabParam : 'users'
  return (
    <>
      <h1 className="page-title">Site admin</h1>
      <Tabs tabs={tabs} active={tab} base={['admin']} label="Site admin" />
      {tab === 'users' && <Users />}
      {tab === 'schedule' && <Schedule path={rest} />}
      {tab === 'roster' && <Roster />}
      {tab === 'leagues' && <LeaguesAdmin />}
      {tab === 'jobs' && <Jobs />}
    </>
  )
}
