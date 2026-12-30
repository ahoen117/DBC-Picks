import { useState } from 'react'
import { Card, DriverName, ErrorText, Loaded } from '../components/ui.tsx'
import { rpc, type Driver } from '../lib/db.ts'
import { formatDateTime, matchesDriver } from '../lib/format.ts'
import { useAction, useQuery, useReloadOn } from '../lib/hooks.ts'
import { href, navigate } from '../lib/router.ts'
import { useApp } from '../lib/session.ts'
import { Countdown } from './Countdown.tsx'
import { canPick, useLeague } from './data.ts'

export function PickDriver() {
  const l = useLeague()
  const { client } = useApp()
  const race = l.current
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<Driver | null>(null)
  const action = useAction()
  const available = useQuery(`available:${race?.league_race_id}`, async () =>
    race ? rpc(client, 'get_available_drivers', { p_league_race_id: race.league_race_id }) : [],
  )
  useReloadOn(l.version, available.reload)

  if (!race) {
    return (
      <Card title="Pick a driver">
        <p>There's no race to pick for right now.</p>
      </Card>
    )
  }

  const mine = l.turns.find((t) => t.member_id === l.me.id)
  const myPick = (l.picksByRace.get(race.league_race_id) ?? []).find((p) => p.member_id === l.me.id)
  const playing = l.players.some((p) => p.id === l.me.id)

  if (myPick) {
    return (
      <Card title="Your pick is in">
        <p>{race.race_name}</p>
        <p className="big-text">
          <DriverName driver={l.driverById.get(myPick.driver_id)} />
        </p>
        <p className="hint">Picks are final. Ask your commissioner if it needs to change.</p>
        <a className="button" href={href(...l.base, 'home')}>
          Back to league home
        </a>
      </Card>
    )
  }

  if (!playing || (race.status !== 'scheduled' && !mine)) {
    return (
      <Card title="Pick a driver">
        <p>You aren't playing in {race.race_name}.</p>
      </Card>
    )
  }

  if (race.status === 'locked') {
    return (
      <Card title="Picks are locked">
        <p>Picks for {race.race_name} are closed.</p>
      </Card>
    )
  }

  const pickable = canPick(l)
  const drivers = available.data ?? []
  const choice = selected && drivers.some((d) => d.id === selected.id) ? selected : null

  async function confirm() {
    if (!choice || !race) return
    const ok = await action.run(() => rpc(client, 'submit_pick', { p_league_race_id: race.league_race_id, p_driver_id: choice.id }))
    setSelected(null)
    l.reload()
    if (ok) navigate(...l.base, 'home')
  }

  return (
    <div className="pick-screen">
      <Card className={pickable ? 'highlight' : undefined}>
        <h2>{race.race_name}</h2>
        {pickable && mine?.status === 'active' && mine.expires_at && (
          <p>
            You have <Countdown until={mine.expires_at} className="inline-countdown" /> to pick.
          </p>
        )}
        {pickable && mine?.status === 'skipped' && <p>Your turn ran out. You can still pick until {formatDateTime(race.locks_at)}.</p>}
        {!pickable && (
          <p>
            {!l.isLive
              ? 'This season is not active.'
              : race.status === 'scheduled'
                ? "The draft hasn't opened yet. Here's who you can pick."
                : "It's not your turn yet. Here's who you can pick."}
          </p>
        )}
        <p className="hint">Drivers already taken this week or used by you in {race.segment_name} are hidden.</p>
      </Card>

      <div className="search-bar">
        <input type="search" aria-label="Search drivers" placeholder="Search drivers, car number, or team" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      <ErrorText>{action.error}</ErrorText>

      <Loaded query={available}>
        {(all) => {
          const shown = all.filter((d) => matchesDriver(d, search))
          if (all.length === 0) return <Card><p>No drivers are available.</p></Card>
          if (shown.length === 0) return <p className="hint">No available drivers match “{search}”.</p>
          return (
            <ul className="driver-list">
              {shown.map((d) => (
                <li key={d.id}>
                  <button
                    type="button"
                    className="driver-option"
                    aria-pressed={choice?.id === d.id}
                    disabled={!pickable || action.busy}
                    onClick={() => {
                      action.clear()
                      setSelected(d)
                    }}
                  >
                    <span className="car-badge">{d.car_number ?? '–'}</span>
                    <span className="grow">
                      <strong>{d.full_name}</strong>
                      {d.team && <span className="hint">{d.team}</span>}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )
        }}
      </Loaded>

      {choice && pickable && (
        <div className="confirm-bar" role="region" aria-label="Confirm pick">
          <p>
            Pick <strong>{choice.full_name}</strong>? This pick is final.
          </p>
          <div className="actions">
            <button type="button" onClick={() => setSelected(null)} disabled={action.busy}>
              Cancel
            </button>
            <button type="button" className="primary" onClick={() => void confirm()} disabled={action.busy}>
              {action.busy ? 'Saving…' : 'Confirm pick'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
