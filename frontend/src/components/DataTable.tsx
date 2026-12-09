import { useMemo, useState, type ReactNode } from 'react'

export type Column<T> = {
  key: string
  label: string
  align?: 'left' | 'right'
  render?: (row: T) => ReactNode
  sortValue?: (row: T) => number | string | null | undefined
  className?: string
}

type Props<T> = {
  rows: T[]
  columns: Column<T>[]
  rowKey: (row: T) => string
  defaultSort?: { key: string; desc: boolean }
  maxHeight?: number
  onRowClick?: (row: T) => void
  empty?: string
}

export function DataTable<T>({ rows, columns, rowKey, defaultSort, maxHeight = 520, onRowClick, empty }: Props<T>) {
  const [sort, setSort] = useState(defaultSort ?? null)

  const sorted = useMemo(() => {
    if (!sort) return rows
    const col = columns.find((c) => c.key === sort.key)
    const get = col?.sortValue ?? ((r: T) => (r as Record<string, unknown>)[sort.key] as number | string | null)
    return [...rows].sort((a, b) => {
      const va = get(a)
      const vb = get(b)
      if (va == null && vb == null) return 0
      if (va == null) return 1
      if (vb == null) return -1
      const c = va < vb ? -1 : va > vb ? 1 : 0
      return sort.desc ? -c : c
    })
  }, [rows, columns, sort])

  if (rows.length === 0) return <p className="px-1 py-6 text-sm text-muted">{empty ?? '데이터가 없습니다.'}</p>

  return (
    <div className="overflow-auto rounded-lg border border-line" style={{ maxHeight }}>
      <table className="w-full border-collapse text-sm">
        <thead className="sticky top-0 z-10 bg-surface-2">
          <tr>
            {columns.map((c) => {
              const active = sort?.key === c.key
              return (
                <th
                  key={c.key}
                  scope="col"
                  className={`whitespace-nowrap border-b border-line px-3 py-2 font-medium text-ink-2 ${c.align === 'right' ? 'text-right' : 'text-left'}`}
                  aria-sort={active ? (sort!.desc ? 'descending' : 'ascending') : 'none'}
                >
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 hover:text-ink"
                    onClick={() => setSort({ key: c.key, desc: active ? !sort!.desc : true })}
                  >
                    {c.label}
                    <span className="w-2 text-[10px] text-muted">{active ? (sort!.desc ? '▼' : '▲') : ''}</span>
                  </button>
                </th>
              )
            })}
          </tr>
        </thead>
        <tbody>
          {sorted.map((r) => (
            <tr
              key={rowKey(r)}
              className={`border-b border-line last:border-b-0 ${onRowClick ? 'cursor-pointer hover:bg-surface-2' : ''}`}
              onClick={onRowClick ? () => onRowClick(r) : undefined}
            >
              {columns.map((c) => (
                <td
                  key={c.key}
                  className={`px-3 py-1.5 align-top ${c.align === 'right' ? 'num text-right whitespace-nowrap' : ''} ${c.className ?? ''}`}
                >
                  {c.render ? c.render(r) : String((r as Record<string, unknown>)[c.key] ?? '—')}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
