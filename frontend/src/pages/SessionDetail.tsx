import { useQuery } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { api, type SessionDetail as Detail, type ToolCallRow } from '../api'
import { gantt, rankedBars, timeLine, tipRow, type GanttItem } from '../charts'
import { Chart } from '../components/Chart'
import { useTokens } from '../theme'
import { DataTable, type Column } from '../components/DataTable'
import { RawModal } from '../components/RawModal'
import { Card, ChartCard, ErrorBox, Loading, SegmentedBar, StatTile } from '../components/ui'
import { bytes, dateTime, dur, fullNum, num, pct, shortTool, truncate, usd } from '../format'

type Turn = Detail['turns'][number]

const TRIGGER = { user: '사용자', system: '자동 알림', command: '명령' } as const
type ToolAgg = Detail['tools'][number]
type Agent = Detail['agents'][number]
type Ctx = Detail['context'][number]

export function SessionDetail() {
  const { id = '' } = useParams()
  const { search } = useLocation()
  const t = useTokens()
  const [raw, setRaw] = useState<string | null>(null)
  const q = useQuery({ queryKey: ['session', id], queryFn: () => api.session(id) })
  const d = q.data

  const view = useMemo(() => {
    if (!d) return null
    const main = d.totals.find((x) => !x.is_subagent)
    const sub = d.totals.find((x) => x.is_subagent)

    // 타임라인 레인: 메인 세션은 도구 종류별, 서브에이전트는 실행 1건당 1레인
    const mainTools = [...new Set(d.timeline.filter((x) => !x.agent_id).map((x) => x.name))]
    const agentLabel = new Map(d.agents.map((a) => [a.agent_id, `⤷ ${a.agent_type ?? 'agent'} · ${a.description ?? a.agent_id.slice(0, 6)}`]))
    const agentIds = [...new Set(d.timeline.filter((x) => x.agent_id).map((x) => x.agent_id!))]
    const lanes = [...mainTools, ...agentIds.map((a) => agentLabel.get(a) ?? `⤷ ${a.slice(0, 8)}`)]
    const laneOf = (x: Detail['timeline'][number]) =>
      x.agent_id ? mainTools.length + agentIds.indexOf(x.agent_id) : mainTools.indexOf(x.name)
    const items: GanttItem[] = d.timeline.map((x) => {
      const start = new Date(x.started_at).getTime()
      return {
        lane: laneOf(x),
        start,
        end: x.ended_at ? new Date(x.ended_at).getTime() : start,
        kind: x.agent_id ? 1 : 0,
        error: !!x.is_error,
        title: `${x.name}${x.target ? ` — ${truncate(x.target, 120)}` : ''}`,
        detail: [`소요 ${dur(x.duration_ms)}`, `결과 약 ${num(x.est_tokens)} 토큰`],
      }
    })

    const ctxPoints: [string, number][] = d.context.map((c) => [c.ts, c.context_tokens])
    return {
      main,
      sub,
      lanes,
      ganttOpt: gantt(t, lanes, items),
      ctxOpt: timeLine(t, ctxPoints, num, '컨텍스트', (i) => {
        const c = d.context[i]
        return tipRow(t, null, num(c.output_tokens), 'output') + tipRow(t, null, `#${c.turn_idx ?? '-'}`, '턴')
      }),
      toolsOpt: rankedBars(t, d.tools.slice(0, 15).map((x) => ({
        label: shortTool(x.name), value: x.est_tokens,
        tip: [`${fullNum(x.calls)}회 호출`, `총 소요 ${dur(x.duration_ms)}`, ...(x.errors ? [`오류 ${x.errors}회`] : [])],
      })), num, 200),
    }
  }, [d, t])

  if (q.error) return <ErrorBox error={q.error} />
  if (!d || !view) return <Loading />
  const s = d.session
  const total = (view.main?.total_tokens ?? 0) + (view.sub?.total_tokens ?? 0)

  const toolCols: Column<ToolAgg>[] = [
    { key: 'name', label: '도구' },
    { key: 'calls', label: '호출', align: 'right' },
    { key: 'est_tokens', label: '결과 토큰(추정)', align: 'right', render: (r) => num(r.est_tokens) },
    { key: 'duration_ms', label: '총 소요', align: 'right', render: (r) => dur(r.duration_ms) },
    { key: 'errors', label: '오류', align: 'right' },
  ]
  const callCols: Column<ToolCallRow>[] = [
    { key: 'name', label: '도구', render: (r) => <span className="whitespace-nowrap">{r.name}{r.agent_id && <span className="ml-1 text-xs text-muted">(서브)</span>}</span> },
    { key: 'target', label: '대상', render: (r) => <span className="break-all text-ink-2">{truncate(r.target, 90)}</span> },
    { key: 'est_tokens', label: '토큰(추정)', align: 'right', render: (r) => num(r.est_tokens) },
    { key: 'result_bytes', label: '크기', align: 'right', render: (r) => bytes(r.result_bytes) },
    { key: 'duration_ms', label: '소요', align: 'right', render: (r) => dur(r.duration_ms) },
    {
      key: 'raw', label: '', render: (r) => (
        <button className="whitespace-nowrap text-xs text-accent hover:underline" onClick={() => setRaw(r.tool_use_id)}>원문</button>
      ),
    },
  ]
  const turnCols: Column<Turn>[] = [
    { key: 'turn_idx', label: '#', align: 'right' },
    {
      key: 'prompt_preview', label: '프롬프트', render: (r) => (
        <span className="text-ink-2">
          {r.trigger && r.trigger !== 'user' && (
            <span className="mr-1.5 rounded border border-line px-1 text-[11px] text-muted">{TRIGGER[r.trigger]}</span>
          )}
          {truncate(r.prompt_preview, 110)}
        </span>
      ),
    },
    { key: 'duration_ms', label: '소요', align: 'right', render: (r) => dur(r.duration_ms) },
    { key: 'api_calls', label: 'API', align: 'right' },
    { key: 'tool_calls', label: '도구', align: 'right' },
    { key: 'total_tokens', label: '총 토큰', align: 'right', render: (r) => num(r.total_tokens) },
    { key: 'output_tokens', label: 'Output', align: 'right', render: (r) => num(r.output_tokens) },
  ]
  const agentCols: Column<Agent>[] = [
    { key: 'agent_type', label: '유형' },
    { key: 'description', label: '설명', render: (r) => <span className="text-ink-2">{truncate(r.description, 70)}</span> },
    { key: 'status', label: '상태', render: (r) => r.status ?? '—' },
    { key: 'duration_ms', label: '소요', align: 'right', render: (r) => dur(r.duration_ms) },
    { key: 'tool_calls', label: '도구', align: 'right' },
    { key: 'total_tokens', label: '총 토큰', align: 'right', render: (r) => num(r.total_tokens) },
  ]
  const ctxCols: Column<Ctx & { i: number }>[] = [
    { key: 'ts', label: '시각', render: (r) => dateTime(r.ts) },
    { key: 'turn_idx', label: '턴', align: 'right' },
    { key: 'context_tokens', label: '컨텍스트', align: 'right', render: (r) => fullNum(r.context_tokens) },
    { key: 'output_tokens', label: 'Output', align: 'right', render: (r) => fullNum(r.output_tokens) },
  ]

  return (
    <>
      <Link to={{ pathname: '/sessions', search }} className="text-sm text-ink-2 hover:text-ink">← 세션 목록</Link>
      <h1 className="mt-2 text-xl font-semibold">{s.title ?? s.session_id}</h1>
      <p className="mt-1 text-xs text-ink-2">
        {s.cwd ?? s.project} {s.git_branch && `· ${s.git_branch}`} · {dateTime(s.started_at)} ~ {dateTime(s.ended_at)}
        {s.version && ` · v${s.version}`} · <span className="font-mono">{s.session_id}</span>
      </p>

      <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
        <StatTile label="총 토큰" value={num(total)} sub={`Output ${num((view.main?.output_tokens ?? 0) + (view.sub?.output_tokens ?? 0))}`} />
        <StatTile label="비용" value={usd(s.cost_usd)} sub={s.lines_added != null ? `+${fullNum(s.lines_added)} / −${fullNum(s.lines_removed)} 줄` : undefined} />
        <StatTile label="경과 시간" value={dur(d.time.wall_ms)} sub="첫 기록 ~ 마지막 기록" />
        <StatTile label="작업 시간" value={dur(d.time.active_ms)} sub="프롬프트 ~ 마지막 응답의 합" />
        <StatTile label="API 대기" value={dur(d.time.api_ms)} sub={d.time.api_retry_ms ? `재시도 ${dur(d.time.api_retry_ms)}` : 'cost-state 기준'} />
        <StatTile label="도구 실행" value={dur(d.time.tool_ms)} sub={`${fullNum(d.timeline.length)}회 호출`} />
      </div>

      {view.sub && (
        <Card title="메인 세션 vs 서브에이전트 토큰" className="mt-4">
          <SegmentedBar
            label="메인 세션과 서브에이전트의 토큰 비율"
            parts={[
              { label: '메인 세션', value: view.main?.total_tokens ?? 0, color: t.series[0], display: num(view.main?.total_tokens) },
              { label: `서브에이전트 ${d.agents.length}개`, value: view.sub.total_tokens, color: t.series[1], display: num(view.sub.total_tokens) },
            ]}
          />
        </Card>
      )}

      <ChartCard
        title="컨텍스트 크기 추이"
        subtitle={`메인 스레드 응답마다 모델에 들어간 입력 토큰 (input + cache). 최대 ${num(Math.max(0, ...d.context.map((c) => c.context_tokens)))}`}
        className="mt-4"
        table={{ columns: ctxCols, rows: d.context.map((c, i) => ({ ...c, i })), rowKey: (r) => String(r.i) }}
      >
        <Chart option={view.ctxOpt} height={260} label="컨텍스트 크기 추이 선 차트" />
      </ChartCard>

      <Card
        title="도구 실행 타임라인"
        subtitle="메인 세션은 도구 종류별로, 서브에이전트는 실행 단위로 한 줄씩. 휠/슬라이더로 확대"
        className="mt-4"
      >
        {d.timeline.length === 0 ? (
          <p className="text-sm text-muted">도구 호출이 없습니다.</p>
        ) : (
          <Chart option={view.ganttOpt} height={Math.max(160, view.lanes.length * 24 + 90)} label="도구 실행 타임라인" />
        )}
      </Card>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <ChartCard
          title="도구별 결과 토큰 (추정)"
          subtitle="도구 결과는 다음 요청부터 컨텍스트에 쌓입니다"
          table={{ columns: toolCols, rows: d.tools, rowKey: (r) => r.name }}
        >
          <Chart option={view.toolsOpt} height={Math.max(80, Math.min(15, d.tools.length) * 28 + 10)} label="도구별 결과 토큰 막대 차트" />
        </ChartCard>
        <Card title="가장 큰 도구 결과 Top 10">
          <DataTable rows={d.top_calls} columns={callCols} rowKey={(r) => r.tool_use_id} defaultSort={{ key: 'est_tokens', desc: true }} maxHeight={420} />
        </Card>
      </div>

      <Card
        title={`턴 (사용자 ${d.turns.filter((x) => x.trigger === 'user').length} · 전체 ${d.turns.length})`}
        subtitle="프롬프트 1개 = 턴 1개. '자동 알림'은 백그라운드 작업 완료 알림이 시작한 턴입니다" className="mt-4">
        <DataTable rows={d.turns} columns={turnCols} rowKey={(r) => String(r.turn_idx)} defaultSort={{ key: 'turn_idx', desc: false }} />
      </Card>

      {d.agents.length > 0 && (
        <Card title={`서브에이전트 (${d.agents.length})`} subtitle={`세션 토큰의 ${pct((view.sub?.total_tokens ?? 0) / (total || 1))}`} className="mt-4">
          <DataTable rows={d.agents} columns={agentCols} rowKey={(r) => r.agent_id} defaultSort={{ key: 'total_tokens', desc: true }} />
        </Card>
      )}

      <RawModal toolUseId={raw} onClose={() => setRaw(null)} />
    </>
  )
}
