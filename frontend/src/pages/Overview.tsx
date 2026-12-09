import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { api, type Overview as OverviewData } from '../api'
import { dailyColumns, rankedBars } from '../charts'
import { Chart } from '../components/Chart'
import { useTokens } from '../theme'
import type { Column } from '../components/DataTable'
import { FilterBar } from '../components/FilterBar'
import { ChartCard, Card, ErrorBox, Fade, Loading, SegmentedBar, StatTile } from '../components/ui'
import { toDateInput, useFilters } from '../filters'
import { fullNum, num, pct, usd } from '../format'

type Daily = OverviewData['daily'][number]
type ByModel = OverviewData['by_model'][number]
type ByProject = OverviewData['by_project'][number]

const dailyCols: Column<Daily>[] = [
  { key: 'day', label: '날짜' },
  { key: 'total_tokens', label: '총 토큰', align: 'right', render: (r) => fullNum(r.total_tokens) },
  { key: 'input_tokens', label: 'Input', align: 'right', render: (r) => fullNum(r.input_tokens) },
  { key: 'output_tokens', label: 'Output', align: 'right', render: (r) => fullNum(r.output_tokens) },
  { key: 'cache_read', label: 'Cache read', align: 'right', render: (r) => fullNum(r.cache_read) },
  { key: 'cache_write', label: 'Cache write', align: 'right', render: (r) => fullNum(r.cache_write) },
  { key: 'api_calls', label: 'API 호출', align: 'right' },
  { key: 'cost_usd', label: '비용', align: 'right', render: (r) => usd(r.cost_usd) },
]

const modelCols: Column<ByModel>[] = [
  { key: 'model', label: '모델' },
  { key: 'total_tokens', label: '총 토큰', align: 'right', render: (r) => num(r.total_tokens) },
  { key: 'output_tokens', label: 'Output', align: 'right', render: (r) => num(r.output_tokens) },
  { key: 'cache_read', label: 'Cache read', align: 'right', render: (r) => num(r.cache_read) },
  { key: 'api_calls', label: 'API 호출', align: 'right' },
  { key: 'cost_usd', label: '비용', align: 'right', render: (r) => usd(r.cost_usd) },
]

const projectCols: Column<ByProject>[] = [
  { key: 'project', label: '프로젝트', render: (r) => r.project ?? '(알 수 없음)' },
  { key: 'total_tokens', label: '총 토큰', align: 'right', render: (r) => num(r.total_tokens) },
  { key: 'output_tokens', label: 'Output', align: 'right', render: (r) => num(r.output_tokens) },
  { key: 'sessions', label: '세션', align: 'right' },
  { key: 'cost_usd', label: '비용', align: 'right', render: (r) => usd(r.cost_usd) },
]

function continuousDays(first?: string, last?: string): string[] {
  if (!first || !last) return []
  const out: string[] = []
  const d = new Date(`${first}T00:00:00`)
  const end = new Date(`${last}T00:00:00`)
  while (d <= end) {
    out.push(toDateInput(d))
    d.setDate(d.getDate() + 1)
  }
  return out
}

export function Overview() {
  const [f, setFilters] = useFilters()
  const t = useTokens()
  const q = useQuery({ queryKey: ['overview', f], queryFn: () => api.overview(f), placeholderData: keepPreviousData })
  const d = q.data

  const charts = useMemo(() => {
    if (!d) return null
    // 기록이 없는 날도 축에 남겨 기간 간격이 왜곡되지 않게 한다.
    const byDay = new Map(d.daily.map((r) => [r.day, r]))
    const days = continuousDays(d.daily[0]?.day, d.daily.at(-1)?.day)
    const pick = (k: 'total_tokens' | 'output_tokens' | 'cost_usd') => days.map((day) => byDay.get(day)?.[k] ?? 0)
    return {
      tokens: dailyColumns(t, days, pick('total_tokens'), num, '총 토큰'),
      output: dailyColumns(t, days, pick('output_tokens'), num, 'Output 토큰'),
      cost: dailyColumns(t, days, pick('cost_usd'), usd, '비용 (세션 시작일 기준)'),
      models: rankedBars(t, d.by_model.map((m) => ({
        label: m.model, value: m.total_tokens,
        tip: [`Output ${num(m.output_tokens)}`, `비용 ${usd(m.cost_usd)}`, `API 호출 ${fullNum(m.api_calls)}회`],
      })), num, 150),
      projects: rankedBars(t, d.by_project.map((p) => ({
        label: p.project ?? '(알 수 없음)', value: p.total_tokens,
        tip: [`세션 ${p.sessions}개`, `비용 ${usd(p.cost_usd)}`],
      })), num, 190),
    }
  }, [d, t])

  if (q.error) return <ErrorBox error={q.error} />

  return (
    <>
      <FilterBar />
      {!d || !charts ? (
        <Loading />
      ) : (
        <Fade busy={q.isFetching}>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            <StatTile label="총 토큰" value={num(d.totals.total_tokens)} sub={`API 호출 ${fullNum(d.totals.api_calls)}회`} />
            <StatTile label="Output 토큰" value={num(d.totals.output_tokens)} sub={`서브에이전트 ${pct(d.totals.subagent_output / (d.totals.output_tokens || 1), 0)}`} />
            <StatTile label="캐시 적중률" value={pct(d.totals.cache_hit_rate)} sub="cache read ÷ 전체 입력" />
            <StatTile label="비용" value={usd(d.totals.cost_usd)} sub={`기록된 세션 ${d.totals.sessions_with_cost}개 기준`} />
            <StatTile label="세션" value={fullNum(d.totals.sessions)} sub={`서브에이전트 ${fullNum(d.totals.subagents)}개`} />
          </div>

          <Card title="토큰 구성" subtitle="입력 토큰의 대부분은 캐시에서 다시 읽은 컨텍스트입니다" className="mt-4">
            <SegmentedBar
              label="토큰 종류별 비율"
              parts={[
                { label: 'Cache read', value: d.totals.cache_read, color: t.series[0], display: num(d.totals.cache_read) },
                { label: 'Cache write', value: d.totals.cache_write, color: t.series[1], display: num(d.totals.cache_write) },
                { label: 'Output', value: d.totals.output_tokens, color: t.series[2], display: num(d.totals.output_tokens) },
                { label: 'Input (캐시 미사용)', value: d.totals.input_tokens, color: t.series[3], display: num(d.totals.input_tokens), ink: '#0b0b0b' },
              ]}
            />
          </Card>

          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <ChartCard title="일별 총 토큰" table={{ columns: dailyCols, rows: d.daily, rowKey: (r) => r.day }}>
              <Chart option={charts.tokens} height={240} label="일별 총 토큰 막대 차트" />
            </ChartCard>
            <ChartCard title="일별 Output 토큰" subtitle="모델이 생성한 토큰 (thinking 포함)" table={{ columns: dailyCols, rows: d.daily, rowKey: (r) => r.day }}>
              <Chart option={charts.output} height={240} label="일별 Output 토큰 막대 차트" />
            </ChartCard>
            <ChartCard title="일별 비용" subtitle="cost-state 누적값을 세션 시작일에 배정" table={{ columns: dailyCols, rows: d.daily, rowKey: (r) => r.day }}>
              <Chart option={charts.cost} height={240} label="일별 비용 막대 차트" />
            </ChartCard>
            <ChartCard title="모델별 토큰" table={{ columns: modelCols, rows: d.by_model, rowKey: (r) => r.model }}>
              <Chart option={charts.models} height={Math.max(80, d.by_model.length * 30 + 10)} label="모델별 토큰 막대 차트" />
            </ChartCard>
          </div>

          <ChartCard
            title="프로젝트별 토큰"
            subtitle="막대를 누르면 해당 프로젝트로 필터링합니다"
            className="mt-4"
            table={{ columns: projectCols, rows: d.by_project, rowKey: (r) => r.project ?? '-' }}
          >
            <Chart
              option={charts.projects}
              height={Math.max(80, d.by_project.length * 30 + 10)}
              label="프로젝트별 토큰 막대 차트"
              onClick={(p) => {
                const proj = d.by_project[p.dataIndex]?.project
                if (proj) setFilters({ project: proj })
              }}
            />
          </ChartCard>
        </Fade>
      )}
    </>
  )
}
