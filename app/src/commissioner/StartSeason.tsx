import { useState } from 'react'
import { Feedback, Field, Form } from '../components/ui.tsx'
import { rpc, unwrap } from '../lib/db.ts'
import { useAction, useQuery } from '../lib/hooks.ts'
import { navigate } from '../lib/router.ts'
import { useApp } from '../lib/session.ts'

export function StartSeason({ leagueId, existing }: { leagueId: string; existing: string[] }) {
  const { client } = useApp()
  const seasons = useQuery('all-seasons', () => unwrap(client.from('seasons').select('*').order('year', { ascending: false })))
  const action = useAction()
  const [choice, setChoice] = useState('')
  const open = (seasons.data ?? []).filter((s) => !existing.includes(s.id))
  if (seasons.loading) return null
  if (open.length === 0) return <p className="hint">No other seasons are available to start.</p>
  const value = open.some((s) => s.id === choice) ? choice : open[0].id
  return (
    <Form
      onSubmit={() =>
        void action.run(async () => {
          const created = await rpc(client, 'create_league_season', { p_league_id: leagueId, p_season_id: value })
          navigate('league', leagueId, created.id, 'manage')
        })
      }
    >
      <Field label="Season">
        <select value={value} onChange={(e) => setChoice(e.target.value)}>
          {open.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </Field>
      <Feedback action={action} />
      <button type="submit" className="primary" disabled={action.busy}>
        Start season
      </button>
    </Form>
  )
}
