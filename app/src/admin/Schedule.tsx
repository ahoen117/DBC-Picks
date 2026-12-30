import { useState } from 'react'
import { Card, Disclosure, Feedback, Field, Form, Loaded } from '../components/ui.tsx'
import { rpc, unwrap, type Season } from '../lib/db.ts'
import { raceWhen } from '../lib/format.ts'
import { useAction, useQuery } from '../lib/hooks.ts'
import { href, navigate } from '../lib/router.ts'
import { useApp } from '../lib/session.ts'
import { RaceEditor } from './RaceEditor.tsx'
import { RaceBadges, RaceForm } from './RaceForm.tsx'

export function Schedule({ path }: { path: string[] }) {
  const { client } = useApp()
  const seasons = useQuery('admin-seasons', () => unwrap(client.from('seasons').select('*').order('year', { ascending: false })))
  const [seasonParam, raceParam] = path

  return (
    <Loaded query={seasons}>
      {(list) => {
        const season = list.find((s) => s.id === seasonParam) ?? list[0]
        return (
          <div className="stack-lg">
            {season && !raceParam && (
              <Card>
                <Field label="Season">
                  <select value={season.id} onChange={(e) => navigate('admin', 'schedule', e.target.value)}>
                    {list.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Disclosure summary="Add or rename a season">
                  <SeasonForm onSaved={(s) => {
                    seasons.reload()
                    navigate('admin', 'schedule', s.id)
                  }} />
                </Disclosure>
              </Card>
            )}
            {!season && (
              <Card title="Add a season">
                <SeasonForm onSaved={seasons.reload} />
              </Card>
            )}
            {season && <SeasonRaces key={season.id} season={season} raceId={raceParam} />}
          </div>
        )
      }}
    </Loaded>
  )
}

function SeasonForm({ onSaved }: { onSaved: (season: Season) => void }) {
  const { client } = useApp()
  const [year, setYear] = useState(() => String(new Date().getFullYear()))
  const [name, setName] = useState('')
  const action = useAction()
  return (
    <Form
      onSubmit={() =>
        void action.run(async () => {
          const season = await rpc(client, 'admin_upsert_season', { p_year: Number(year), p_name: name.trim() || undefined })
          setName('')
          onSaved(season)
        }, 'Season saved.')
      }
    >
      <div className="form-grid">
        <Field label="Year">
          <input type="number" required min={1949} max={2200} value={year} onChange={(e) => setYear(e.target.value)} />
        </Field>
        <Field label="Season name">
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder={year} />
        </Field>
      </div>
      <Feedback action={action} />
      <button type="submit" disabled={action.busy}>
        Save season
      </button>
    </Form>
  )
}

function SeasonRaces({ season, raceId }: { season: Season; raceId?: string }) {
  const { client } = useApp()
  const query = useQuery(`admin-races:${season.id}`, () => unwrap(client.from('races').select('*').eq('season_id', season.id).order('sequence')))
  const action = useAction(query.reload)

  return (
    <Loaded query={query}>
      {(races) => {
        if (raceId) {
          const race = races.find((r) => r.id === raceId)
          if (!race) {
            return (
              <Card title="Race not found">
                <a href={href('admin', 'schedule', season.id)}>Back to schedule</a>
              </Card>
            )
          }
          return <RaceEditor key={race.id} race={race} onChange={query.reload} />
        }
        const move = (i: number, step: number) => {
          const ids = races.map((r) => r.id)
          ;[ids[i], ids[i + step]] = [ids[i + step], ids[i]]
          void action.run(() => rpc(client, 'admin_reorder_races', { p_season_id: season.id, p_race_ids: ids }))
        }
        const nextSeq = (races[races.length - 1]?.sequence ?? 0) + 1
        return (
          <div className="columns">
            <Card title={`${season.name} schedule`} aside={<span className="hint">{`${races.length} races`}</span>}>
              <Feedback action={action} />
              {races.length === 0 && <p>No races yet.</p>}
              <ol className="list divided">
                {races.map((r, i) => (
                  <li key={r.id} className="row">
                    <a className="grow race-link" href={href('admin', 'schedule', season.id, r.id)}>
                      <strong>{r.name}</strong>
                      <span className="hint block">{raceWhen(r)}</span>
                      <span className="badges">
                        <RaceBadges race={r} />
                      </span>
                    </a>
                    <span className="nowrap">
                      <button type="button" className="icon" aria-label={`Move ${r.name} up`} disabled={i === 0 || action.busy} onClick={() => move(i, -1)}>
                        ↑
                      </button>
                      <button type="button" className="icon" aria-label={`Move ${r.name} down`} disabled={i === races.length - 1 || action.busy} onClick={() => move(i, 1)}>
                        ↓
                      </button>
                    </span>
                  </li>
                ))}
              </ol>
            </Card>
            <Card title="Add a race">
              <RaceForm key={nextSeq} seasonId={season.id} sequence={nextSeq} onSaved={query.reload} />
            </Card>
          </div>
        )
      }}
    </Loaded>
  )
}
