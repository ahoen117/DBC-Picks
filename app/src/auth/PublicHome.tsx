import { Card } from '../components/ui.tsx'
import { href } from '../lib/router.ts'

export function PublicHome({ invite }: { invite: boolean }) {
  return (
    <div className="stack-lg">
      <Card className="hero">
        <p className="eyebrow">Stock Car Picks</p>
        <h1 className="hero-title">Pick a driver each race</h1>
        <p>Play a season of stock-car picks with your league. Join with an invite from your commissioner.</p>
        {invite && <p>Sign in to accept your league invite.</p>}
        <a className="button primary big" href={href('signin')}>
          Sign in
        </a>
      </Card>

      <Card title="Default rules">
        <dl className="facts">
          <dt>Turn limit</dt>
          <dd>12 hours</dd>
          <dt>Winner bonus</dt>
          <dd>1 pt</dd>
          <dt>Driver who doesn't race</dt>
          <dd>Returned</dd>
          <dt>Segments</dt>
          <dd>Regular season, Playoffs</dd>
        </dl>
        <p className="hint">These numbers are the defaults for a new league season. A commissioner can change the turn limit, the winner bonus, whether a driver who does not race is returned, and the segments.</p>
      </Card>

      <Card title="How picks work">
        <ul className="rule-list">
          <li>Each player picks one driver per race. Only one player in the league can take a given driver that week.</li>
          <li>Use each driver once per segment. The default segments are Regular season and Playoffs. A commissioner can change segments for a league.</li>
          <li>The best finisher gets one point fewer than the number of players, counting down to 0. Picking the race winner adds the winner bonus, 1 point by default.</li>
          <li>Next week's pick order is this week's finish in reverse. The commissioner sets or randomizes the first race.</li>
          <li>Each turn has a time limit, 12 hours by default. A skipped player can still take an open driver until picks lock. Picks lock at the scheduled race start. A player with no pick gets 0.</li>
          <li>If a picked driver does not race, that driver is returned by default.</li>
        </ul>
        <p className="hint">Joining a league stays invite-only. After you sign in, ask your commissioner for an invite link if you do not have one yet.</p>
      </Card>
    </div>
  )
}
