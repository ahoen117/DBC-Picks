import { useEffect, useState } from 'react'

// Hash routes work on any static host and leave the auth redirect URL alone.
function read(): string[] {
  const hash = window.location.hash
  if (!hash.startsWith('#/')) return []
  return hash.slice(2).split('/').filter(Boolean).map(decodeURIComponent)
}

export function href(...parts: string[]): string {
  return '#/' + parts.map(encodeURIComponent).join('/')
}

export function navigate(...parts: string[]) {
  window.location.hash = href(...parts)
}

export function useRoute(): string[] {
  const [route, setRoute] = useState(read)
  useEffect(() => {
    const onChange = () => {
      setRoute(read())
      window.scrollTo(0, 0)
    }
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [])
  return route
}
