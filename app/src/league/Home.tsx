import { Badge, Card, DriverName } from '../components/ui.tsx'
import { formatDateTime, formatMinutes, leagueRaceStatus, raceWhen } from '../lib/format.ts'
import { href } from '../lib/router.ts'
import { Countdown } from './Countdown.tsx'
import { canPick, defaultSeason, needsInitialOrder, useLeague, type LeagueRace, type Turn } from './data.ts'
import { RaceResults } from './History.tsx'
import { StandingsTable } from './Standings.tsx'

export function TurnBadge({ turn }: { turn: Turn }) {
  switch (turn.status) {
    case 'active':
      return <Badge tone="accent">On the clock</Badge>
    case 'skipped':
      return <Badge tone="warn">Skipped</Badge>
    case 'missed':
      return <Badge tone="bad">No pick</Badge>
    case 'picked':
      return null
    default:
      return <Badge>Waiting</Badge>
  }
}

export function Home() {
  const l = useLeague()
  const scored = l.schedule.filter((r) => r.status === 'scored')
  const last = scored[scored.length - 1]

  if (l.season.status === 'completed') {
    const fallback = defaultSeason(l.seasons)
    const latest = fallback?.status === 'active' ? fallback : undefined
    return (
      <div className="columns">
        <div className="stack-lg">
          <Card className="hero">
            <p className="eyebrow">{l.season.year} season</p>
            <h2 className="hero-title">Final results</h2>
            {l.standings[0] && (
              <p>
                {l.standings
                  .filter((s) => s.rank === 1)
                  .map((s) => s.display_name)
                  .join(' and ')}{' '}
                finished on top with {l.standings[0].total_points} points.
              </p>
            )}
            <p className="hint">{scored.length} races played.</p>
            {latest && (
              <a className="button" href={href('league', l.league.id, latest.id, 'home')}>
                Go to {latest.year}
              </a>
            )}
          </Card>
          <Card title="Final standings">
            <StandingsTable />
          </Card>
        </div>
        <div className="stack-lg">
          {last && (
            <Card title={`Last race: ${last.race_name}`} aside={<a href={href(...l.base, 'history')}>All results</a>}>
              <RaceResults race={last} />
            </Card>
          )}
          <Rules />
        </div>
      </div>
    )
  }

  const race = l.current
  const next = race ? l.schedule.find((r) => r.is_enabled && r.status === 'scheduled' && r.sequence > race.sequence) : undefined

  return (
    <div className="columns">
      <div className="stack-lg">
        {race ? <TurnCard race={race} /> : <NoRace played={scored.length} />}
        {race && <PicksCard race={race} />}
      </div>
      <div className="stack-lg">
        {race && (
          <Card title={race.status === 'scheduled' ? 'Next race' : 'This race'}>
            <RaceSummary race={race} />
            {next && (
              <div className="subsection">
                <p className="eyebrow">Up next</p>
                <RaceSummary race={next} />
              </div>
            )}
          </Card>
        )}
        {last && (
          <Card title={`Last race: ${last.race_name}`} aside={<a href={href(...l.base, 'history')}>All results</a>}>
            <RaceResults race={last} />
          </Card>
        )}
        {l.standings.length > 0 && scored.length > 0 && (
          <Card title="Standings" aside={<a href={href(...l.base, 'standings')}>See all</a>}>
            <StandingsTable limit={5} />
          </Card>
        )}
        <Rules />
      </div>
    </div>
  )
}

function RaceSummary({ race }: { race: LeagueRace }) {
  return (
    <div className="race-summary">
      <strong>{race.race_name}</strong>
      {race.track && <span className="hint">{race.track}</span>}
      <span className="hint">{raceWhen(race)}</span>
      <span className="hint">
        {race.round_number ? `Round ${race.round_number} · ` : ''}
        {race.segment_name}
        {race.race_status === 'postponed' ? ' · Postponed' : ''}
      </span>
    </div>
  )
}

function NoRace({ played }: { played: number }) {
  const l = useLeague()
  return (
    <Card className="hero">
      <p className="eyebrow">{l.season.year} season</p>
      <h2 className="hero-title">{played ? 'No more races scheduled' : 'No races scheduled yet'}</h2>
      <p>
        {played
          ? 'Every race this season has been played.'
          : 'Drafts will show up here once the schedule is available.'}
      </p>
    </Card>
  )
}

function TurnCard({ race }: { race: LeagueRace }) {
  const l = useLeague()
  const active = l.turns.find((t) => t.status === 'active')
  const mine = l.turns.find((t) => t.member_id === l.me.id)
  const picks = l.picksByRace.get(race.league_race_id) ?? []
  const myPick = picks.find((p) => p.member_id === l.me.id)
  const pickable = canPick(l)

  if (race.status === 'scheduled') {
    const waitingForOrder = needsInitialOrder(l)
    return (
      <Card className="hero">
        <p className="eyebrow">Next race</p>
        <h2 className="hero-title">{race.race_name}</h2>
        <p>{raceWhen(race)}</p>
        <p>
          {!l.isLive
            ? 'Drafts open once this season is active.'
            : waitingForOrder
              ? 'Waiting for the commissioner to set the pick order.'
              : !race.locks_at
                ? 'The draft opens once a start time is announced.'
                : race.draft_opens_at
                  ? `The draft opens ${formatDateTime(race.draft_opens_at)}.`
                  : 'The draft opens shortly.'}
        </p>
        {l.isCommissioner && l.isLive && (
          <a className="button primary" href={href(...l.base, 'manage', 'order')}>
            {waitingForOrder ? 'Set pick order' : 'Manage draft'}
          </a>
        )}
      </Card>
    )
  }

  if (race.status === 'locked') {
    return (
      <Card className="hero">
        <p className="eyebrow">{race.race_name}</p>
        <h2 className="hero-title">Picks are locked</h2>
        <p>Waiting for race results. Scores and the next draft follow automatically.</p>
        {myPick && (
          <p>
            Your pick: <DriverName driver={l.driverById.get(myPick.driver_id)} />
          </p>
        )}
      </Card>
    )
  }

  const ahead = mine && active ? l.turns.filter((t) => t.status === 'waiting' && t.turn_order < mine.turn_order).length + 1 : 0
  const myTurn = active?.member_id === l.me.id

  return (
    <Card className={`hero ${pickable ? 'hero-active' : ''}`}>
      <p className="eyebrow">{race.race_name}</p>
      {active ? (
        <>
          <h2 className="hero-title">{myTurn ? "It's your turn" : `${l.memberName(active.member_id)} is picking`}</h2>
          {active.expires_at && (
            <div className="countdown-block">
              <Countdown until={active.expires_at} />
              <span className="hint">left in this turn</span>
            </div>
          )}
        </>
      ) : (
        <h2 className="hero-title">{picks.length >= l.turns.length ? 'Everyone has picked' : 'The draft order is done'}</h2>
      )}

      {mine?.status === 'skipped' && <p>Your turn ran out, but you can still take any open driver until picks lock.</p>}
      {mine?.status === 'waiting' && ahead > 0 && (
        <p>
          You're up in {ahead} {ahead === 1 ? 'turn' : 'turns'}.
        </p>
      )}
      {myPick && (
        <p>
          Your pick: <DriverName driver={l.driverById.get(myPick.driver_id)} />
        </p>
      )}
      {!mine && <p>You aren't playing in this race.</p>}

      {pickable ? (
        <a className="button primary big" href={href(...l.base, 'pick')}>
          Pick a driver
        </a>
      ) : (
        mine?.status === 'waiting' && (
          <a className="button" href={href(...l.base, 'pick')}>
            See available drivers
          </a>
        )
      )}
      {race.locks_at && (
        <p className="hint">
          Picks lock {formatDateTime(race.locks_at)} (<Countdown until={race.locks_at} className="inline-countdown" />)
        </p>
      )}
    </Card>
  )
}

function PicksCard({ race }: { race: LeagueRace }) {
  const l = useLeague()
  const picks = new Map((l.picksByRace.get(race.league_race_id) ?? []).map((p) => [p.member_id, p]))

  if (race.status === 'scheduled') {
    return (
      <Card title="Pick order" aside={<Badge>{leagueRaceStatus[race.status]}</Badge>}>
        {l.order.length === 0 ? (
          <p>No players yet.</p>
        ) : (
          <ol className="turns">
            {l.order.map((id, i) => (
              <li key={id} className={id === l.me.id ? 'me' : undefined}>
                <span className="num">{i + 1}</span>
                <span className="grow">{l.memberName(id)}</span>
              </li>
            ))}
          </ol>
        )}
      </Card>
    )
  }

  return (
    <Card title="Current picks" aside={<span className="hint">{`${picks.size} of ${l.turns.length} picked`}</span>}>
      <ol className="turns">
        {l.turns.map((t, i) => {
          const pick = picks.get(t.member_id)
          return (
            <li key={t.member_id} className={`${t.member_id === l.me.id ? 'me' : ''} ${t.status === 'active' ? 'active' : ''}`}>
              <span className="num">{i + 1}</span>
              <span className="grow turn-player">
                <span>{l.memberName(t.member_id)}</span>
                {pick && (
                  <span className="turn-pick">
                    <DriverName driver={l.driverById.get(pick.driver_id)} />
                  </span>
                )}
              </span>
              <TurnBadge turn={t} />
            </li>
          )
        })}
      </ol>
    </Card>
  )
}

function Rules() {
  const l = useLeague()
  return (
    <Card title="League rules">
      <dl className="facts">
        <dt>Turn limit</dt>
        <dd>{formatMinutes(l.season.turn_limit_minutes)}</dd>
        <dt>Winner bonus</dt>
        <dd>{l.season.winner_bonus} pt</dd>
        <dt>Driver who doesn't race</dt>
        <dd>{l.season.return_driver_if_not_raced ? 'Returned' : 'Used up'}</dd>
        <dt>Segments</dt>
        <dd>{l.segments.map((s) => s.name).join(', ')}</dd>
      </dl>
      <p className="hint">Use each driver once per segment. The best finisher gets one point fewer than the number of players.</p>
    </Card>
  )
}
