import { useState, type ReactNode } from 'react'
import { pct } from '../format'
import { DataTable, type Column } from './DataTable'

export function Card({ title, subtitle, actions, children, className = '' }: {
  title?: string
  subtitle?: string
  actions?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section className={`rounded-xl border border-line bg-surface p-4 ${className}`}>
      {(title || actions) && (
        <header className="mb-3 flex flex-wrap items-start justify-between gap-2">
          <div>
            {title && <h2 className="text-sm font-semibold text-ink">{title}</h2>}
            {subtitle && <p className="mt-0.5 text-xs text-ink-2">{subtitle}</p>}
          </div>
          {actions}
        </header>
      )}
      {children}
    </section>
  )
}

/** 모든 차트는 같은 데이터를 표로도 볼 수 있다 (툴팁이 값을 가두지 않도록). */
export function ChartCard<T>({ title, subtitle, children, table, className }: {
  title: string
  subtitle?: string
  children: ReactNode
  table: { columns: Column<T>[]; rows: T[]; rowKey: (r: T) => string }
  className?: string
}) {
  const [view, setView] = useState<'chart' | 'table'>('chart')
  const toggle = (
    <div className="flex rounded-md border border-line p-0.5 text-xs" role="tablist">
      {(['chart', 'table'] as const).map((v) => (
        <button
          key={v}
          role="tab"
          aria-selected={view === v}
          className={`rounded px-2 py-0.5 ${view === v ? 'bg-surface-2 font-medium text-ink' : 'text-ink-2 hover:text-ink'}`}
          onClick={() => setView(v)}
        >
          {v === 'chart' ? '차트' : '표'}
        </button>
      ))}
    </div>
  )
  return (
    <Card title={title} subtitle={subtitle} actions={toggle} className={className}>
      {view === 'chart' ? children : <DataTable {...table} maxHeight={360} />}
    </Card>
  )
}

export function StatTile({ label, value, sub }: { label: string; value: string; sub?: ReactNode }) {
  return (
    <div className="rounded-xl border border-line bg-surface px-4 py-3">
      <div className="text-xs text-ink-2">{label}</div>
      <div className="mt-1 text-2xl font-semibold text-ink">{value}</div>
      {sub && <div className="mt-0.5 text-xs text-muted">{sub}</div>}
    </div>
  )
}

// ink: 블록 안 글자색. 노란색 계열 위에서는 흰색 대신 거의 검은색을 쓴다.
export type Part = { label: string; value: number; color: string; display: string; ink?: string }

/** 전체를 부분으로 나눈 막대 (28px). 너무 좁은 블록은 숫자를 싣지 않고 범례/hover 로 넘긴다. */
export function SegmentedBar({ parts, label }: { parts: Part[]; label: string }) {
  const total = parts.reduce((s, p) => s + p.value, 0)
  if (total <= 0) return <p className="text-sm text-muted">데이터가 없습니다.</p>
  return (
    <div>
      <div className="flex h-7 w-full gap-0.5" role="img" aria-label={label}>
        {parts.filter((p) => p.value > 0).map((p) => {
          const share = p.value / total
          const text = pct(share, share < 0.1 ? 1 : 0)
          return (
            <div
              key={p.label}
              className="flex min-w-[3px] items-center overflow-hidden rounded px-2 text-xs font-medium"
              style={{ flexGrow: share, flexBasis: 0, background: p.color, color: p.ink ?? '#ffffff' }}
              title={`${p.label}: ${p.display} (${text})`}
            >
              {share >= 0.08 && <span className="whitespace-nowrap">{text}</span>}
            </div>
          )
        })}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs">
        {parts.map((p) => (
          <li key={p.label} className="flex items-center gap-1.5">
            <span className="inline-block size-2.5 rounded-sm" style={{ background: p.color }} />
            <span className="text-ink-2">{p.label}</span>
            <span className="num font-medium text-ink">{p.display}</span>
            <span className="num text-muted">{pct(p.value / total, 1)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function Loading() {
  return <p className="py-10 text-center text-sm text-muted">불러오는 중…</p>
}

export function ErrorBox({ error }: { error: unknown }) {
  return (
    <p className="rounded-lg border border-line bg-surface p-4 text-sm text-critical">
      데이터를 불러오지 못했습니다: {error instanceof Error ? error.message : String(error)}
    </p>
  )
}

/** 재조회 중에는 이전 화면을 흐리게 유지한다 (스켈레톤 깜빡임 없음). */
export function Fade({ busy, children }: { busy: boolean; children: ReactNode }) {
  return <div className={`transition-opacity ${busy ? 'opacity-50' : ''}`}>{children}</div>
}
