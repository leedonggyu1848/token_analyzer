import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { api, type SessionRow } from '../api'
import { DataTable, type Column } from '../components/DataTable'
import { FilterBar } from '../components/FilterBar'
import { ErrorBox, Fade, Loading } from '../components/ui'
import { useFilters } from '../filters'
import { dateTime, dur, fullNum, num, truncate, usd } from '../format'

export function Sessions() {
  const [f] = useFilters()
  const { search } = useLocation()
  const navigate = useNavigate()
  const q = useQuery({ queryKey: ['sessions', f], queryFn: () => api.sessions(f), placeholderData: keepPreviousData })

  const columns: Column<SessionRow>[] = [
    {
      key: 'title',
      label: '세션',
      sortValue: (r) => r.title ?? '',
      render: (r) => (
        <Link to={{ pathname: `/sessions/${r.session_id}`, search }} className="block max-w-md" onClick={(e) => e.stopPropagation()}>
          <span className="font-medium text-ink hover:underline">{truncate(r.title, 60) || r.session_id.slice(0, 8)}</span>
          <span className="block text-xs text-muted">
            {r.project ?? '—'}
            {r.git_branch ? ` · ${r.git_branch}` : ''}
          </span>
        </Link>
      ),
    },
    { key: 'started_at', label: '시작', render: (r) => <span className="whitespace-nowrap text-ink-2">{dateTime(r.started_at)}</span> },
    { key: 'duration_ms', label: '경과', align: 'right', render: (r) => dur(r.duration_ms) },
    {
      key: 'turns', label: '턴', align: 'right',
      render: (r) => (
        <span title="사용자 턴 (+ 백그라운드 작업 알림으로 시작된 자동 턴)">
          {r.turns}
          {r.system_turns > 0 && <span className="ml-1 text-xs text-muted">+{r.system_turns}</span>}
        </span>
      ),
    },
    { key: 'api_calls', label: 'API 호출', align: 'right', render: (r) => fullNum(r.api_calls) },
    { key: 'total_tokens', label: '총 토큰', align: 'right', render: (r) => num(r.total_tokens) },
    { key: 'output_tokens', label: 'Output', align: 'right', render: (r) => num(r.output_tokens) },
    {
      key: 'tool_calls',
      label: '도구',
      align: 'right',
      render: (r) => (
        <>
          {fullNum(r.tool_calls)}
          {r.tool_errors > 0 && <span className="ml-1 text-xs text-critical" title="오류난 도구 호출">({r.tool_errors}✕)</span>}
        </>
      ),
    },
    { key: 'subagents', label: '서브에이전트', align: 'right' },
    { key: 'cost_usd', label: '비용', align: 'right', render: (r) => usd(r.cost_usd) },
  ]

  if (q.error) return <ErrorBox error={q.error} />
  return (
    <>
      <FilterBar />
      {!q.data ? (
        <Loading />
      ) : (
        <Fade busy={q.isFetching}>
          <p className="mb-2 text-xs text-ink-2">{q.data.length}개 세션 · 행을 누르면 상세 분석으로 이동합니다</p>
          <DataTable
            rows={q.data}
            columns={columns}
            rowKey={(r) => r.session_id}
            defaultSort={{ key: 'started_at', desc: true }}
            maxHeight={720}
            onRowClick={(r) => navigate({ pathname: `/sessions/${r.session_id}`, search })}
          />
        </Fade>
      )}
    </>
  )
}
