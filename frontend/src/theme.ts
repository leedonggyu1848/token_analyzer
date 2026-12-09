import { useEffect, useState } from 'react'

export type Tokens = {
  surface: string
  surface2: string
  ink: string
  ink2: string
  muted: string
  grid: string
  axis: string
  border: string
  series: [string, string, string, string]
  critical: string
}

function readTokens(): Tokens {
  const s = getComputedStyle(document.documentElement)
  const v = (name: string) => s.getPropertyValue(name).trim()
  return {
    surface: v('--surface'),
    surface2: v('--surface-2'),
    ink: v('--ink'),
    ink2: v('--ink-2'),
    muted: v('--muted'),
    grid: v('--grid'),
    axis: v('--axis'),
    border: v('--border'),
    series: [v('--series-1'), v('--series-2'), v('--series-3'), v('--series-4')],
    critical: v('--critical'),
  }
}

/** CSS 토큰을 읽고, OS 다크 모드가 바뀌면 다시 읽는다. */
export function useTokens(): Tokens {
  const [tokens, setTokens] = useState(readTokens)
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => setTokens(readTokens())
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])
  return tokens
}
