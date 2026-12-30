import { Tabs } from '../components/ui.tsx'
import { useLeague } from '../league/data.ts'
import { AuditLog } from './AuditLog.tsx'
import { Order } from './Order.tsx'
import { People } from './People.tsx'
import { Picks } from './Picks.tsx'
import { Points } from './Points.tsx'
import { Settings } from './Settings.tsx'

const sections: [string, string][] = [
  ['people', 'Players'],
  ['order', 'Pick order'],
  ['picks', 'Picks'],
  ['points', 'Points'],
  ['settings', 'Settings'],
  ['log', 'Change log'],
]

export function Commissioner({ section }: { section?: string }) {
  const l = useLeague()
  const active = sections.some(([id]) => id === section) ? section! : 'people'
  return (
    <div className="stack-lg">
      <Tabs tabs={sections} active={active} base={[...l.base, 'manage']} label="Commissioner" />
      {l.season.status === 'completed' && active !== 'log' && (
        <p className="notice">You're editing the finished {l.season.year} season. Changes here rewrite its history.</p>
      )}
      {active === 'people' && <People />}
      {active === 'order' && <Order />}
      {active === 'picks' && <Picks />}
      {active === 'points' && <Points />}
      {active === 'settings' && <Settings />}
      {active === 'log' && <AuditLog />}
    </div>
  )
}
