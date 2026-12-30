import { useState } from 'react'
import { Badge, Card, Check, Feedback, Field, Form, Loaded } from '../components/ui.tsx'
import { fetchAll, rpc, type Driver } from '../lib/db.ts'
import { matchesDriver } from '../lib/format.ts'
import { useAction, useQuery } from '../lib/hooks.ts'
import { useApp } from '../lib/session.ts'

export function Roster() {
  const { client } = useApp()
  const query = useQuery('admin-drivers', () => fetchAll((a, b) => client.from('drivers').select('*').order('full_name').order('id').range(a, b)))
  const [search, setSearch] = useState('')
  const [showInactive, setShowInactive] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)

  return (
    <div className="columns">
      <Card title="Drivers" aside={query.data && <span className="hint">{`${query.data.filter((d) => d.is_active).length} active`}</span>}>
        <input type="search" aria-label="Search roster" placeholder="Search roster" value={search} onChange={(e) => setSearch(e.target.value)} />
        <Check label="Show inactive drivers" checked={showInactive} onChange={setShowInactive} />
        <Loaded query={query}>
          {(drivers) => {
            const shown = drivers.filter((d) => (showInactive || d.is_active) && matchesDriver(d, search))
            if (shown.length === 0) return <p>No drivers found.</p>
            return (
              <ul className="list divided">
                {shown.map((d) => (
                  <li key={d.id} className="stack">
                    <div className="row">
                      <span className="car-badge">{d.car_number ?? '–'}</span>
                      <span className="grow">
                        <strong>{d.full_name}</strong>
                        {d.team && <span className="hint block">{d.team}</span>}
                        {!d.is_active && <Badge>Inactive</Badge>}
                      </span>
                      <button type="button" aria-label={`Edit ${d.full_name}`} onClick={() => setEditing(editing === d.id ? null : d.id)}>
                        {editing === d.id ? 'Close' : 'Edit'}
                      </button>
                    </div>
                    {editing === d.id && (
                      <div className="panel">
                        <DriverForm
                          driver={d}
                          onSaved={() => {
                            setEditing(null)
                            query.reload()
                          }}
                        />
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )
          }}
        </Loaded>
      </Card>
      <Card title="Add a driver">
        <DriverForm onSaved={query.reload} />
      </Card>
    </div>
  )
}

function DriverForm({ driver, onSaved }: { driver?: Driver; onSaved: () => void }) {
  const { client } = useApp()
  const [full, setFull] = useState(driver?.full_name ?? '')
  const [short, setShort] = useState(driver?.short_name ?? '')
  const [car, setCar] = useState(driver?.car_number ?? '')
  const [team, setTeam] = useState(driver?.team ?? '')
  const [active, setActive] = useState(driver?.is_active ?? true)
  const action = useAction(onSaved)

  return (
    <Form
      onSubmit={() =>
        void action.run(async () => {
          await rpc(client, 'admin_upsert_driver', {
            p_full_name: full,
            p_driver_id: driver?.id,
            p_short_name: short.trim() || undefined,
            p_car_number: car.trim() || undefined,
            p_team: team.trim() || undefined,
            p_is_active: active,
          })
          if (!driver) {
            setFull('')
            setShort('')
            setCar('')
            setTeam('')
          }
        }, 'Driver saved.')
      }
    >
      <Field label="Full name">
        <input required maxLength={80} value={full} onChange={(e) => setFull(e.target.value)} />
      </Field>
      <div className="form-grid">
        <Field label="Short name">
          <input value={short} onChange={(e) => setShort(e.target.value)} placeholder="Last name" />
        </Field>
        <Field label="Car number">
          <input value={car} onChange={(e) => setCar(e.target.value)} />
        </Field>
      </div>
      <Field label="Team">
        <input value={team} onChange={(e) => setTeam(e.target.value)} />
      </Field>
      <Check label="Active on the default roster" hint="Saving keeps these details when the roster syncs." checked={active} onChange={setActive} />
      <Feedback action={action} />
      <button type="submit" className="primary" disabled={action.busy}>
        {driver ? 'Save driver' : 'Add driver'}
      </button>
    </Form>
  )
}
