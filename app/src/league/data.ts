import { createContext, useContext } from 'react'
import { byId, fetchAll, groupBy, rpc, unwrap, type Driver, type Member, type Row, type View } from '../lib/db.ts'
import type { DbClient } from '../lib/supabase.ts'

export type LeagueRace = View<'league_schedule'>
export type Turn = Row<'draft_turns'>
export type Pick = Row<'picks'>
export type Score = Row<'scores'>
export type Adjustment = Row<'point_adjustments'>
export type Segment = Row<'segments'>
export type Standing = { member_id: string; display_name: string; score_points: number; adjustment_points: number; total_points: number; rank: number }
export type LeagueSeason = Row<'league_seasons'> & { year: number; season_name: string }

export type LeagueInfo = {
  league: Row<'leagues'>
  members: Member[]
  me: Member
  seasons: LeagueSeason[]
}

export async function loadLeague(client: DbClient, leagueId: string, userId: string): Promise<LeagueInfo | null> {
  const [league, members, seasons] = await Promise.all([
    unwrap(client.from('leagues').select('*').eq('id', leagueId).maybeSingle()),
    unwrap(client.from('members').select('*').eq('league_id', leagueId).order('joined_at').order('display_name')),
    unwrap(client.from('league_seasons').select('*, seasons(year, name)').eq('league_id', leagueId)),
  ])
  const me = members.find((m) => m.user_id === userId && m.status === 'active')
  if (!league || !me) return null
  return {
    league,
    members,
    me,
    seasons: seasons
      .map(({ seasons: s, ...ls }) => ({ ...ls, year: s.year, season_name: s.name }))
      .sort((a, b) => b.year - a.year),
  }
}

// Seasons are newest first. Prefer the active season closest to this year.
export function defaultSeason(seasons: LeagueSeason[]): LeagueSeason | undefined {
  const year = new Date().getFullYear()
  const active = seasons.filter((s) => s.status === 'active')
  return active.find((s) => s.year <= year) ?? active[active.length - 1] ?? seasons[0]
}

export function currentRace(schedule: LeagueRace[], now: number): LeagueRace | undefined {
  const enabled = schedule.filter((r) => r.is_enabled)
  const live = enabled.find((r) => r.status === 'drafting' || r.status === 'locked')
  if (live) return live
  // Skip races that already passed but that the engine has not cancelled yet.
  return enabled.find((r) => r.status === 'scheduled' && !hasPassed(r, now))
}

export function hasPassed(race: LeagueRace, now: number): boolean {
  if (race.results_finalized_at) return true
  if (race.locks_at) return Date.parse(race.locks_at) <= now
  return Date.parse(`${race.race_date}T00:00:00Z`) < now - 2 * 86400000
}

export type SeasonData = {
  season: LeagueSeason
  seasonMembers: Row<'league_season_members'>[]
  segments: Segment[]
  schedule: LeagueRace[]
  picks: Pick[]
  scores: Score[]
  adjustments: Adjustment[]
  standings: Standing[]
  drivers: Driver[]
  turns: Turn[]
  order: string[]
  current: LeagueRace | undefined
  clockOffset: number
  version: number
}

export async function loadSeason(client: DbClient, season: LeagueSeason): Promise<SeasonData> {
  const id = season.id
  const started = Date.now()
  const [seasonMembers, segments, schedule, picks, scores, adjustments, standings, drivers, gameTime] = await Promise.all([
    unwrap(client.from('league_season_members').select('*').eq('league_season_id', id).order('joined_at')),
    unwrap(client.from('segments').select('*').eq('league_season_id', id).order('position')),
    unwrap(client.from('league_schedule').select('*').eq('league_season_id', id).order('sequence')),
    fetchAll((a, b) => client.from('picks').select('*').eq('league_season_id', id).order('picked_at').order('id').range(a, b)),
    fetchAll((a, b) => client.from('scores').select('*').eq('league_season_id', id).order('league_race_id').order('member_id').range(a, b)),
    unwrap(client.from('point_adjustments').select('*').eq('league_season_id', id).order('created_at', { ascending: false })),
    unwrap(client.from('standings').select('*').eq('league_season_id', id).order('rank').order('display_name')),
    fetchAll((a, b) => client.from('drivers').select('*').order('full_name').order('id').range(a, b)),
    rpc(client, 'get_game_time'),
  ])
  const now = Date.parse(gameTime)
  const clockOffset = now - (started + Date.now()) / 2
  const current = season.status === 'completed' ? undefined : currentRace(schedule, now)
  let turns: Turn[] = []
  let order: string[] = []
  if (current) {
    ;[turns, order] = await Promise.all([
      unwrap(client.from('draft_turns').select('*').eq('league_race_id', current.league_race_id).order('turn_order')),
      rpc(client, 'get_pick_order', { p_league_race_id: current.league_race_id }),
    ])
  }
  return {
    season,
    seasonMembers,
    segments,
    schedule,
    picks,
    scores,
    adjustments,
    standings: standings.map((s) => ({ ...s, member_id: s.member_id ?? '', rank: s.rank ?? 0 })),
    drivers,
    turns,
    order: order ?? [],
    current,
    clockOffset,
    version: Date.now(),
  }
}

export type LeagueValue = LeagueInfo &
  SeasonData & {
    memberById: Map<string, Member>
    driverById: Map<string, Driver>
    raceById: Map<string, LeagueRace>
    picksByRace: Map<string, Pick[]>
    scoresByRace: Map<string, Score[]>
    players: Member[]
    isCommissioner: boolean
    isLive: boolean
    base: string[]
    memberName: (id: string | null | undefined) => string
    reload: () => void
  }

export function buildLeague(info: LeagueInfo, data: SeasonData, reload: () => void): LeagueValue {
  const memberById = byId(info.members)
  const players = data.seasonMembers
    .map((sm) => memberById.get(sm.member_id))
    .filter((m): m is Member => m?.status === 'active')
    .sort((a, b) => a.display_name.localeCompare(b.display_name))
  return {
    ...info,
    ...data,
    memberById,
    driverById: byId(data.drivers),
    raceById: new Map(data.schedule.map((r) => [r.league_race_id, r])),
    picksByRace: groupBy(data.picks, (p) => p.league_race_id),
    scoresByRace: groupBy(data.scores, (s) => s.league_race_id),
    players,
    isCommissioner: info.me.role === 'commissioner',
    isLive: data.season.status === 'active',
    base: ['league', info.league.id, data.season.id],
    memberName: (id) => (id && memberById.get(id)?.display_name) || 'Unknown player',
    reload,
  }
}

export const LeagueContext = createContext<LeagueValue | null>(null)

export function useLeague(): LeagueValue {
  const value = useContext(LeagueContext)
  if (!value) throw new Error('useLeague needs a league')
  return value
}

export function canPick(l: LeagueValue): boolean {
  if (!l.isLive || l.current?.status !== 'drafting') return false
  const turn = l.turns.find((t) => t.member_id === l.me.id)
  return turn?.status === 'active' || turn?.status === 'skipped'
}

export function needsInitialOrder(l: LeagueValue): boolean {
  return (
    !l.schedule.some((r) => r.status === 'scored' || r.opened_at) &&
    !l.seasonMembers.some((m) => m.initial_pick_order !== null) &&
    !l.current?.order_is_manual
  )
}
