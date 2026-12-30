const dateTime = new Intl.DateTimeFormat(undefined, {
  weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
})
const dateOnly = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
const shortDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' })
const stamp = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

export function formatDateTime(iso: string | null | undefined): string {
  return iso ? dateTime.format(new Date(iso)) : 'Time TBA'
}

export function formatDate(date: string): string {
  return dateOnly.format(new Date(`${date}T00:00:00Z`))
}

export function formatShortDate(date: string): string {
  return shortDate.format(new Date(`${date}T00:00:00Z`))
}

export function formatStamp(iso: string | null | undefined): string {
  return iso ? stamp.format(new Date(iso)) : 'Never'
}

export function raceWhen(race: { starts_at: string | null; race_date: string }): string {
  return race.starts_at ? formatDateTime(race.starts_at) : `${formatDate(race.race_date)} · time TBA`
}

export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const d = Math.floor(total / 86400)
  const h = Math.floor((total % 86400) / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  if (d > 0) return `${d}d ${h}h ${pad(m)}m`
  if (h > 0) return `${h}h ${pad(m)}m ${pad(s)}s`
  return `${m}m ${pad(s)}s`
}

export function formatMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (!h) return `${m} min`
  return m ? `${h} hr ${m} min` : `${h} hr`
}

export function signed(n: number): string {
  return n > 0 ? `+${n}` : String(n)
}

export function ordinal(n: number): string {
  const mod100 = n % 100
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`
  return `${n}${({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th'}`
}

export function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000)
  return local.toISOString().slice(0, 16)
}

export function fromLocalInput(value: string): string | undefined {
  return value ? new Date(value).toISOString() : undefined
}

export const raceKinds: Record<string, string> = {
  points: 'Points race',
  all_star: 'All-Star',
  all_star_open: 'All-Star Open',
  clash: 'Clash',
  duel: 'Duel',
  exhibition: 'Exhibition',
}

export const leagueRaceStatus: Record<string, string> = {
  scheduled: 'Upcoming',
  drafting: 'Drafting',
  locked: 'Locked',
  scored: 'Final',
  cancelled: 'Not played',
}

export const seasonStatus: Record<string, string> = {
  setup: 'Setting up',
  active: 'Active',
  inactive: 'Paused',
  completed: 'Completed',
}

export function normalize(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
}

export function matchesDriver(driver: { full_name: string; short_name: string | null; car_number: string | null; team: string | null }, query: string): boolean {
  const q = normalize(query.trim())
  if (!q) return true
  const hay = normalize([driver.full_name, driver.short_name, driver.car_number && `#${driver.car_number}`, driver.team].filter(Boolean).join(' '))
  return q.split(/\s+/).every((part) => hay.includes(part))
}

export function driverLabel(driver: { full_name: string; short_name: string | null } | undefined): string {
  if (!driver) return 'Unknown driver'
  return driver.short_name || driver.full_name
}
