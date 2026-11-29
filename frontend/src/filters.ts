import { useCallback, useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { Filters } from './api'

const KEYS = ['start', 'end', 'project', 'model'] as const

/** 필터는 URL 쿼리에 둔다 → 페이지를 옮겨도, 링크를 공유해도 같은 범위를 본다. */
export function useFilters(): [Filters, (patch: Partial<Filters>) => void] {
  const [params, setParams] = useSearchParams()
  const filters = useMemo(() => {
    const f: Filters = {}
    for (const k of KEYS) {
      const v = params.get(k)
      if (v) f[k] = v
    }
    return f
  }, [params])

  const update = useCallback(
    (patch: Partial<Filters>) => {
      setParams((prev) => {
        const next = new URLSearchParams(prev)
        for (const [k, v] of Object.entries(patch)) {
          if (v) next.set(k, v)
          else next.delete(k)
        }
        return next
      })
    },
    [setParams],
  )
  return [filters, update]
}

export function daysAgo(n: number): string {
  const d = new Date()
  d.setDate(d.getDate() - n + 1)
  return toDateInput(d)
}

export function toDateInput(d: Date): string {
  const p = (x: number) => String(x).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}
