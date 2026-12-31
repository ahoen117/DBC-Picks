const KEY = 'stock-car-picks.invite'

// Keeps an invite token from ?invite= across the sign-in redirect.
export function captureInvite(): string | null {
  const params = new URLSearchParams(window.location.search)
  const token = params.get('invite')
  if (token) {
    localStorage.setItem(KEY, token)
    params.delete('invite')
    const rest = params.toString()
    window.history.replaceState(null, '', window.location.pathname + (rest ? `?${rest}` : '') + window.location.hash)
  }
  return localStorage.getItem(KEY)
}

export function clearInvite() {
  localStorage.removeItem(KEY)
}

export function inviteUrl(token: string) {
  return `${window.location.origin}/?invite=${encodeURIComponent(token)}`
}
