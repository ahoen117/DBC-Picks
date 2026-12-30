import { useState } from 'react'
import { Card, Loaded } from '../components/ui.tsx'
import { useLeague, type LeagueValue } from '../league/data.ts'
import { unwrap, type Json, type Row } from '../lib/db.ts'
import { formatMinutes, formatStamp, signed } from '../lib/format.ts'
import { useQuery, useReloadOn } from '../lib/hooks.ts'
import { useApp } from '../lib/session.ts'

const labels: Record<string, string> = {
  'league.created': 'Created the league',
  'league.renamed': 'Renamed the league',
  'league_season.created': 'Started a season',
  'league_season.status_changed': 'Changed season status',
  'league_season.member_changed': 'Changed who plays this season',
  'member.added': 'Added a player',
  'member.renamed': 'Renamed a player',
  'member.role_changed': 'Changed a role',
  'member.removed': 'Removed a player',
  'member.left': 'Left the league',
  'invite.created': 'Created an invite',
  'invite.revoked': 'Revoked an invite',
  'invite.accepted': 'Joined with an invite',
  'rules.updated': 'Updated rules',
  'league_race.enabled_changed': 'Changed which races count',
  'league_race.reset': 'Reset a race',
  'league_race.rescored': 'Rescored a race',
  'segments.updated': 'Updated segments',
  'pick_order.initial_set': 'Set the first pick order',
  'pick_order.randomized': 'Randomized the first pick order',
  'pick_order.set': 'Changed a pick order',
  'draft.opened': 'Opened a draft',
  'draft.timing_changed': 'Changed draft timing',
  'pick.changed': 'Changed a pick',
  'pick.driver_returned': 'Changed a returned driver',
  'points.adjusted': 'Adjusted points',
  'points.adjustment_removed': 'Removed a point adjustment',
  'history.imported': 'Imported season history',
}

type Details = Record<string, Json | undefined>

function describe(l: LeagueValue, e: Row<'audit_log'>): string {
  const d = (e.details && typeof e.details === 'object' && !Array.isArray(e.details) ? e.details : {}) as Details
  const str = (v: Json | undefined) => (typeof v === 'string' ? v : '')
  const driver = (v: Json | undefined) => (typeof v === 'string' ? (l.driverById.get(v)?.full_name ?? 'a driver') : 'no pick')
  const member = (v: Json | undefined) => l.memberName(str(v))
  const names = (v: Json | undefined) => (Array.isArray(v) ? v.map(member).join(', ') : '')
  const target =
    e.target_type === 'league_race' && e.target_id
      ? l.raceById.get(e.target_id)?.race_name
      : e.target_type === 'member' && e.target_id
        ? l.memberName(e.target_id)
        : e.target_type === 'league_season'
          ? String(l.seasons.find((s) => s.id === e.target_id)?.year ?? '')
          : undefined
  let body = ''
  switch (e.action) {
    case 'pick.changed':
      body = `${member(d.member_id)}: ${driver(d.from)} → ${driver(d.to)}`
      break
    case 'pick.driver_returned':
      body = `${member(d.member_id)} · ${driver(d.driver_id)} ${d.returned ? 'returned' : 'no longer returned'}${d.reason ? ` (${str(d.reason)})` : ''}`
      break
    case 'points.adjusted':
    case 'points.adjustment_removed':
      body = `${member(d.member_id)} ${signed(Number(d.points))}: ${str(d.reason)}`
      break
    case 'pick_order.initial_set':
    case 'pick_order.randomized':
      body = names(d.order)
      break
    case 'pick_order.set':
      body = names(d.to)
      break
    case 'league_race.enabled_changed':
      body = d.is_enabled ? 'Now counts' : 'No longer counts'
      break
    case 'league_season.member_changed':
      body = d.playing ? 'Now playing' : 'Sitting out'
      break
    case 'rules.updated': {
      const from = (d.from ?? {}) as Details
      const to = (d.to ?? {}) as Details
      const parts: string[] = []
      if (from.winner_bonus !== to.winner_bonus) parts.push(`Winner bonus ${from.winner_bonus} → ${to.winner_bonus}`)
      if (from.turn_limit_minutes !== to.turn_limit_minutes) parts.push(`Turn limit ${formatMinutes(Number(from.turn_limit_minutes))} → ${formatMinutes(Number(to.turn_limit_minutes))}`)
      if (from.return_driver_if_not_raced !== to.return_driver_if_not_raced) parts.push(`Return non-racing drivers ${to.return_driver_if_not_raced ? 'on' : 'off'}`)
      body = parts.join('; ') || 'No changes'
      break
    }
    case 'segments.updated':
      body = Array.isArray(d.to) ? d.to.map((s) => str((s as Details).name)).join(', ') : ''
      break
    case 'draft.timing_changed': {
      const to = (d.to ?? {}) as Details
      body = `Opens ${to.draft_opens_at ? formatStamp(str(to.draft_opens_at)) : 'automatically'}, locks ${to.locks_at_override ? formatStamp(str(to.locks_at_override)) : 'at race start'}`
      break
    }
    case 'invite.created':
      body = `${str(d.role)} invite, ${d.max_uses} use${d.max_uses === 1 ? '' : 's'}${d.claim_member_id ? ` for ${member(d.claim_member_id)}` : ''}`
      break
    case 'member.added':
    case 'member.removed':
    case 'member.left':
      return str(d.display_name)
    case 'league.created':
      return str(d.name)
    default:
      if (typeof d.from === 'string' || typeof d.to === 'string') body = `${str(d.from)} → ${str(d.to)}`
  }
  return [target, body].filter(Boolean).join(' · ')
}

export function AuditLog() {
  const l = useLeague()
  const { client } = useApp()
  const [limit, setLimit] = useState(50)
  const query = useQuery(`audit:${l.league.id}`, () =>
    unwrap(client.from('audit_log').select('*').eq('league_id', l.league.id).order('created_at', { ascending: false }).order('id', { ascending: false }).limit(500)),
  )
  useReloadOn(l.version, query.reload)
  const actor = (id: string | null) => (id ? (l.members.find((m) => m.user_id === id)?.display_name ?? 'Site admin') : 'System')

  return (
    <Card title="Change log">
      <Loaded query={query}>
        {(rows) => (
          <>
            {rows.length === 0 && <p>No changes yet.</p>}
            <ul className="list divided">
              {rows.slice(0, limit).map((e) => (
                <li key={e.id}>
                  <strong>{labels[e.action] ?? e.action}</strong>
                  <span className="block">{describe(l, e)}</span>
                  <span className="hint block">
                    {actor(e.actor_user_id)} · {formatStamp(e.created_at)}
                  </span>
                </li>
              ))}
            </ul>
            {rows.length > limit && (
              <button type="button" onClick={() => setLimit(limit + 50)}>
                Show more
              </button>
            )}
          </>
        )}
      </Loaded>
    </Card>
  )
}
