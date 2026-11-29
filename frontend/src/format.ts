const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 })
const full = new Intl.NumberFormat('en')

/** 1,284 / 12.9K / 4.2M — 10,000 미만은 그대로 */
export function num(n: number | null | undefined): string {
  if (n == null || Number.isNaN(n)) return '—'
  return Math.abs(n) < 10_000 ? full.format(Math.round(n)) : compact.format(n)
}

export function fullNum(n: number | null | undefined): string {
  return n == null ? '—' : full.format(Math.round(n))
}

export function usd(n: number | null | undefined): string {
  if (n == null) return '—'
  if (n === 0) return '$0'
  if (n >= 1000) return `$${compact.format(n)}`
  if (n >= 100) return `$${Math.round(n)}`
  return `$${n.toFixed(n < 10 ? 2 : 1)}`
}

export function pct(n: number | null | undefined, digits = 1): string {
  return n == null ? '—' : `${(n * 100).toFixed(digits)}%`
}

export function dur(ms: number | null | undefined): string {
  if (ms == null || ms < 0) return '—'
  if (ms < 1000) return `${Math.round(ms)}ms`
  const s = ms / 1000
  if (s < 59.5) return `${s.toFixed(s < 9.95 ? 1 : 0)}s`
  const total = Math.round(s)
  const m = Math.floor(total / 60)
  if (m < 60) return `${m}m ${total % 60}s`
  const h = Math.floor(m / 60)
  return `${h}h ${m % 60}m`
}

export function dateTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  const d = new Date(iso)
  return d.toLocaleString('ko-KR', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
}

export function bytes(n: number | null | undefined): string {
  if (n == null) return '—'
  if (n < 1024) return `${n}B`
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)}KB`
  return `${(n / 1024 ** 2).toFixed(1)}MB`
}

/** 차트 툴팁은 HTML 문자열이므로 로그에서 온 텍스트는 반드시 이스케이프한다. */
export function esc(s: unknown): string {
  return String(s ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

/** mcp__playwright__browser_click → browser_click (서버 이름은 툴팁/표에서 보여 준다) */
export function shortTool(name: string): string {
  const parts = name.split('__')
  return name.startsWith('mcp__') && parts.length >= 3 ? parts.slice(2).join('__') : name
}

export function truncate(s: string | null | undefined, n: number): string {
  if (!s) return ''
  return s.length > n ? `${s.slice(0, n - 1)}…` : s
}
