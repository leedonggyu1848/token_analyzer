import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { api, type AgentRun, type AgentStats } from '../api'
import { rankedBars } from '../charts'
import { Chart } from '../components/Chart'
import { useTokens } from '../theme'
import { DataTable, type Column } from '../components/DataTable'
import { FilterBar } from '../components/FilterBar'
import { Card, ChartCard, ErrorBox, Fade, Loading, SegmentedBar, StatTile } from '../components/ui'
import { useFilters } from '../filters'
import { dateTime, dur, fullNum, num, pct, truncate } from '../format'

type ByType = AgentStats['by_type'][number]

export function Agents() {
  const [f] = useFilters()
  const { search } = useLocation()
  const t = useTokens()
  const q = useQuery({ queryKey: ['agents', f], queryFn: () => api.agents(f), placeholderData: keepPreviousData })
  const d = q.data

  const opt = useMemo(() => d && rankedBars(t, d.by_type.map((x) => ({
    label: x.agent_type, value: x.total_tokens,
    tip: [`${x.runs}회 실행 · 평균 ${num(x.avg_tokens)}`, `평균 ${dur(x.avg_ms)} · 도구 ${x.avg_tool_calls.toFixed(1)}회`],
  })), num, 170), [d, t])

  const typeCols: Column<ByType>[] = [
    { key: 'agent_type', label: '유형' },
    { key: 'runs', label: '실행', align: 'right' },
    { key: 'total_tokens', label: '총 토큰', align: 'right', render: (r) => num(r.total_tokens) },
    { key: 'avg_tokens', label: '평균 토큰', align: 'right', render: (r) => num(r.avg_tokens) },
    { key: 'avg_ms', label: '평균 소요', align: 'right', render: (r) => dur(r.avg_ms) },
    { key: 'p90_ms', label: 'p90 소요', align: 'right', render: (r) => dur(r.p90_ms) },
    { key: 'avg_tool_calls', label: '평균 도구 호출', align: 'right', render: (r) => r.avg_tool_calls.toFixed(1) },
  ]
  const runCols: Column<AgentRun>[] = [
    { key: 'agent_type', label: '유형' },
    { key: 'description', label: '설명', render: (r) => <span className="text-ink-2">{truncate(r.description, 60)}</span> },
    {
      key: 'title', label: '세션', render: (r) => (
        <Link className="text-ink-2 hover:text-ink hover:underline" to={{ pathname: `/sessions/${r.session_id}`, search }}>
          {truncate(r.title ?? r.session_id, 30)}
        </Link>
      ),
    },
    { key: 'started_at', label: '시작', render: (r) => <span className="whitespace-nowrap">{dateTime(r.started_at)}</span> },
    { key: 'duration_ms', label: '소요', align: 'right', render: (r) => dur(r.duration_ms) },
    { key: 'tool_calls', label: '도구', align: 'right' },
    { key: 'total_tokens', label: '총 토큰', align: 'right', render: (r) => num(r.total_tokens) },
    { key: 'model', label: '모델', render: (r) => <span className="text-xs text-ink-2">{r.model ?? '—'}</span> },
  ]

  if (q.error) return <ErrorBox error={q.error} />
  return (
    <>
      <FilterBar />
      {!d || !opt ? (
        <Loading />
      ) : (
        <Fade busy={q.isFetching}>
          {(() => {
            const all = d.split.main_tokens + d.split.subagent_tokens
            const runs = d.by_type.reduce((s, x) => s + x.runs, 0)
            return (
              <>
                <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                  <StatTile label="서브에이전트 실행" value={fullNum(runs)} sub={`${d.by_type.length}개 유형`} />
                  <StatTile label="서브에이전트 토큰" value={num(d.split.subagent_tokens)} sub={`전체의 ${pct(d.split.subagent_tokens / (all || 1))}`} />
                  <StatTile label="실행당 평균 토큰" value={num(runs ? d.split.subagent_tokens / runs : 0)} />
                  <StatTile label="메인 세션 토큰" value={num(d.split.main_tokens)} />
                </div>
                <Card title="메인 세션 vs 서브에이전트" className="mt-4">
                  <SegmentedBar
                    label="메인 세션과 서브에이전트의 토큰 비율"
                    parts={[
                      { label: '메인 세션', value: d.split.main_tokens, color: t.series[0], display: num(d.split.main_tokens) },
                      { label: '서브에이전트', value: d.split.subagent_tokens, color: t.series[1], display: num(d.split.subagent_tokens) },
                    ]}
                  />
                </Card>
              </>
            )
          })()}

          <ChartCard
            title="유형별 총 토큰"
            className="mt-4"
            table={{ columns: typeCols, rows: d.by_type, rowKey: (r) => r.agent_type }}
          >
            <Chart option={opt} height={Math.max(80, d.by_type.length * 30 + 10)} label="에이전트 유형별 토큰 막대 차트" />
          </ChartCard>

          <Card title="유형별 상세" className="mt-4">
            <DataTable rows={d.by_type} columns={typeCols} rowKey={(r) => r.agent_type} defaultSort={{ key: 'total_tokens', desc: true }} />
          </Card>

          <Card title={`실행 목록 (${d.runs.length})`} subtitle="토큰은 서브에이전트 로그 파일에서 직접 집계" className="mt-4">
            <DataTable rows={d.runs} columns={runCols} rowKey={(r) => r.agent_id} defaultSort={{ key: 'started_at', desc: true }} maxHeight={640} />
          </Card>
        </Fade>
      )}
    </>
  )
}
