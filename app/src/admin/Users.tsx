import { useState } from 'react'
import { Badge, Card, Check, Feedback, Loaded } from '../components/ui.tsx'
import { rpc } from '../lib/db.ts'
import { formatStamp, normalize } from '../lib/format.ts'
import { useAction, useQuery } from '../lib/hooks.ts'
import { useApp } from '../lib/session.ts'

export function Users() {
  const { client } = useApp()
  const query = useQuery('admin-users', () => rpc(client, 'admin_list_users'))
  const action = useAction(query.reload)
  const [search, setSearch] = useState('')

  return (
    <Card title="Who can create leagues">
      <p className="hint">Approve a user to let them create their own league. Everyone else joins with an invite.</p>
      <input type="search" aria-label="Search users" placeholder="Search by name or email" value={search} onChange={(e) => setSearch(e.target.value)} />
      <Feedback action={action} />
      <Loaded query={query}>
        {(users) => {
          const q = normalize(search.trim())
          const shown = users.filter((u) => !q || normalize(`${u.display_name} ${u.email ?? ''}`).includes(q))
          return (
            <ul className="list divided">
              {shown.map((u) => (
                <li key={u.id} className="row">
                  <span className="grow">
                    <strong>{u.display_name}</strong>
                    <span className="hint block">{u.email}</span>
                    <span className="hint block">Joined {formatStamp(u.created_at)}</span>
                  </span>
                  {u.is_site_admin ? (
                    <Badge tone="accent">Site admin</Badge>
                  ) : (
                    <Check
                      label={<span>Can create leagues<span className="sr-only"> for {u.display_name}</span></span>}
                      checked={u.can_create_leagues}
                      disabled={action.busy}
                      onChange={(v) => void action.run(() => rpc(client, 'admin_set_can_create_leagues', { p_user_id: u.id, p_allowed: v }))}
                    />
                  )}
                </li>
              ))}
              {shown.length === 0 && <li className="hint">No users found.</li>}
            </ul>
          )
        }}
      </Loaded>
    </Card>
  )
}
