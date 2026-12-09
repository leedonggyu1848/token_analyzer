import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { api } from '../api'
import { dateTime } from '../format'

const NAV = [
  { to: '/', label: '개요' },
  { to: '/sessions', label: '세션' },
  { to: '/tools', label: '도구' },
  { to: '/agents', label: '에이전트' },
]

export function Layout() {
  const { search } = useLocation()
  const qc = useQueryClient()
  const status = useQuery({ queryKey: ['status'], queryFn: api.status, refetchInterval: 30_000 })
  const ingest = useMutation({
    mutationFn: api.ingest,
    onSuccess: () => qc.invalidateQueries(),
  })

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-20 border-b border-line bg-surface/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-2.5">
          <div className="flex items-center gap-2 font-semibold">
            <img src="/favicon.svg" alt="" className="size-5" />
            Token Analyzer
          </div>
          <nav className="flex gap-1 text-sm">
            {NAV.map((n) => (
              <NavLink
                key={n.to}
                to={{ pathname: n.to, search }}
                end={n.to === '/'}
                className={({ isActive }) =>
                  `rounded-md px-3 py-1.5 ${isActive ? 'bg-surface-2 font-medium text-ink' : 'text-ink-2 hover:text-ink'}`
                }
              >
                {n.label}
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-3 text-xs text-ink-2">
            {status.data?.last_ingest && (
              <span title={status.data.roots.join('\n')}>
                최근 수집 {dateTime(status.data.last_ingest_at)} · 파일 {status.data.last_ingest.files_seen}개
              </span>
            )}
            <button
              className="rounded-md border border-line px-2.5 py-1 text-ink hover:bg-surface-2 disabled:opacity-50"
              onClick={() => ingest.mutate()}
              disabled={ingest.isPending}
            >
              {ingest.isPending ? '수집 중…' : '지금 수집'}
            </button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-5">
        <Outlet />
      </main>
    </div>
  )
}
