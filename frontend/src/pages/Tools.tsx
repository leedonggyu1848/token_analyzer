import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { api, type ToolCallRow, type ToolStats } from '../api'
import { rankedBars } from '../charts'
import { Chart } from '../components/Chart'
import { useTokens } from '../theme'
import { DataTable, type Column } from '../components/DataTable'
import { FilterBar } from '../components/FilterBar'
import { RawModal } from '../components/RawModal'
import { Card, ChartCard, ErrorBox, Fade, Loading } from '../components/ui'
import { useFilters } from '../filters'
import { bytes, dur, fullNum, num, pct, shortTool, truncate } from '../format'

type ByTool = ToolStats['by_tool'][number]
type ByServer = ToolStats['by_server'][number]

export function Tools() {
  const [f] = useFilters()
  const { search } = useLocation()
  const t = useTokens()
  const [raw, setRaw] = useState<string | null>(null)
  const q = useQuery({ queryKey: ['tools', f], queryFn: () => api.tools(f), placeholderData: keepPreviousData })
  const d = q.data

  const charts = useMemo(() => {
    if (!d) return null
    const top = d.by_tool.slice(0, 15)
    const byTime = [...d.by_tool].sort((a, b) => b.total_ms - a.total_ms).slice(0, 15)
    return {
      tokens: rankedBars(t, top.map((x) => ({
        label: shortTool(x.name), value: x.est_tokens,
        tip: [...(x.mcp_server ? [`MCP: ${x.mcp_server}`] : []), `${fullNum(x.calls)}회 · 평균 ${num(x.avg_tokens)}`, `결과 ${bytes(x.result_bytes)}`],
      })), num, 220),
      time: rankedBars(t, byTime.map((x) => ({
        label: shortTool(x.name), value: x.total_ms,
        tip: [...(x.mcp_server ? [`MCP: ${x.mcp_server}`] : []), `${fullNum(x.calls)}회`, `p50 ${dur(x.p50_ms)} · p90 ${dur(x.p90_ms)}`],
      })), dur, 220),
      tokensN: top.length,
      timeN: byTime.length,
    }
  }, [d, t])

  const toolCols: Column<ByTool>[] = [
    { key: 'name', label: '도구', render: (r) => <span className="break-all">{r.name}</span> },
    { key: 'calls', label: '호출', align: 'right', render: (r) => fullNum(r.calls) },
    { key: 'est_tokens', label: '결과 토큰(추정)', align: 'right', render: (r) => num(r.est_tokens) },
    { key: 'avg_tokens', label: '평균 토큰', align: 'right', render: (r) => num(r.avg_tokens) },
    { key: 'p50_ms', label: 'p50', align: 'right', render: (r) => dur(r.p50_ms) },
    { key: 'p90_ms', label: 'p90', align: 'right', render: (r) => dur(r.p90_ms) },
    { key: 'total_ms', label: '총 소요', align: 'right', render: (r) => dur(r.total_ms) },
    {
      key: 'error_rate', label: '오류율', align: 'right',
      render: (r) => <span className={r.error_rate >= 0.1 ? 'text-critical' : ''}>{r.errors ? `${pct(r.error_rate, 0)} (${r.errors})` : '—'}</span>,
    },
    { key: 'subagent_calls', label: '서브에이전트', align: 'right', render: (r) => fullNum(r.subagent_calls) },
  ]
  const serverCols: Column<ByServer>[] = [
    { key: 'mcp_server', label: 'MCP 서버' },
    { key: 'calls', label: '호출', align: 'right', render: (r) => fullNum(r.calls) },
    { key: 'est_tokens', label: '결과 토큰(추정)', align: 'right', render: (r) => num(r.est_tokens) },
    { key: 'total_ms', label: '총 소요', align: 'right', render: (r) => dur(r.total_ms) },
  ]
  const callCols = (metric: 'tokens' | 'time'): Column<ToolCallRow>[] => [
    { key: 'name', label: '도구', render: (r) => <span className="whitespace-nowrap">{r.name}</span> },
    { key: 'target', label: '대상', className: 'min-w-64', render: (r) => <span className="break-all text-ink-2">{truncate(r.target, 120)}</span> },
    {
      key: 'title', label: '세션', className: 'min-w-40', render: (r) => (
        <Link className="text-ink-2 hover:text-ink hover:underline" to={{ pathname: `/sessions/${r.session_id}`, search }}>
          {truncate(r.title ?? r.session_id, 36)}
        </Link>
      ),
    },
    metric === 'tokens'
      ? { key: 'est_tokens', label: '토큰(추정)', align: 'right', render: (r) => num(r.est_tokens) }
      : { key: 'duration_ms', label: '소요', align: 'right', render: (r) => dur(r.duration_ms) },
    metric === 'tokens'
      ? { key: 'duration_ms', label: '소요', align: 'right', render: (r) => dur(r.duration_ms) }
      : { key: 'est_tokens', label: '토큰(추정)', align: 'right', render: (r) => num(r.est_tokens) },
    {
      key: 'raw', label: '', render: (r) => (
        <button className="whitespace-nowrap text-xs text-accent hover:underline" onClick={() => setRaw(r.tool_use_id)}>원문</button>
      ),
    },
  ]

  if (q.error) return <ErrorBox error={q.error} />
  return (
    <>
      <FilterBar />
      {!d || !charts ? (
        <Loading />
      ) : (
        <Fade busy={q.isFetching}>
          <div className="grid gap-4 lg:grid-cols-2">
            <ChartCard
              title="도구별 결과 토큰 (추정)"
              subtitle="도구 결과가 컨텍스트에 더한 양. 문자 수로 추정"
              table={{ columns: toolCols, rows: d.by_tool, rowKey: (r) => r.name }}
            >
              <Chart option={charts.tokens} height={charts.tokensN * 28 + 10} label="도구별 결과 토큰 막대 차트" />
            </ChartCard>
            <ChartCard
              title="도구별 총 실행 시간"
              subtitle="tool_use ~ tool_result 시각 차이의 합"
              table={{ columns: toolCols, rows: d.by_tool, rowKey: (r) => r.name }}
            >
              <Chart option={charts.time} height={charts.timeN * 28 + 10} label="도구별 총 실행 시간 막대 차트" />
            </ChartCard>
          </div>

          <Card title="도구별 상세" className="mt-4">
            <DataTable rows={d.by_tool} columns={toolCols} rowKey={(r) => r.name} defaultSort={{ key: 'est_tokens', desc: true }} />
          </Card>

          {d.by_server.length > 0 && (
            <Card title="MCP 서버별" className="mt-4">
              <DataTable rows={d.by_server} columns={serverCols} rowKey={(r) => r.mcp_server} defaultSort={{ key: 'est_tokens', desc: true }} />
            </Card>
          )}

          <div className="mt-4 grid gap-4">
            <Card title="결과가 가장 큰 호출 Top 20">
              <DataTable rows={d.top_calls} columns={callCols('tokens')} rowKey={(r) => r.tool_use_id} defaultSort={{ key: 'est_tokens', desc: true }} />
            </Card>
            <Card title="가장 느린 호출 Top 20" subtitle="백그라운드 실행 도구는 시작 응답까지의 시간만 잡힙니다">
              <DataTable rows={d.slow_calls} columns={callCols('time')} rowKey={(r) => r.tool_use_id} defaultSort={{ key: 'duration_ms', desc: true }} />
            </Card>
          </div>
        </Fade>
      )}
      <RawModal toolUseId={raw} onClose={() => setRaw(null)} />
    </>
  )
}
