// ECharts 옵션 빌더. 마크 규격: 막대 두께 ≤16px + 끝 4px 둥글게, 선 2px, 면적은 10% 워시,
// 격자/축은 1px 실선 헤어라인. 툴팁은 값이 먼저(굵게), 라벨이 뒤(보조색).
import type { EChartsCoreOption } from 'echarts/core'
import type { Tokens } from './theme'
import { esc } from './format'

type Fmt = (n: number) => string

function tooltipBase(t: Tokens) {
  return {
    backgroundColor: t.surface,
    borderColor: t.border,
    borderWidth: 1,
    padding: [8, 10],
    textStyle: { color: t.ink, fontSize: 12 },
    extraCssText: 'box-shadow: 0 4px 16px rgba(0,0,0,.12); border-radius: 8px;',
  }
}

/** 툴팁 한 줄: 짧은 선 키 + 굵은 값 + 보조색 라벨 */
export function tipRow(t: Tokens, color: string | null, value: string, label: string): string {
  const key = color
    ? `<span style="display:inline-block;width:10px;height:2px;background:${color};vertical-align:middle;margin-right:6px"></span>`
    : ''
  return `<div style="display:flex;align-items:center;gap:2px;line-height:1.6">${key}<b style="color:${t.ink}">${esc(value)}</b><span style="color:${t.ink2};margin-left:6px">${esc(label)}</span></div>`
}

export function tipTitle(t: Tokens, title: string): string {
  return `<div style="color:${t.ink2};margin-bottom:4px;max-width:360px;white-space:normal">${esc(title)}</div>`
}

function valueAxis(t: Tokens, fmt: Fmt) {
  return {
    type: 'value' as const,
    axisLabel: { color: t.muted, formatter: (v: number) => fmt(v) },
    splitLine: { lineStyle: { color: t.grid, width: 1, type: 'solid' as const } },
    axisLine: { show: false },
  }
}

function categoryAxis(t: Tokens, data: string[]) {
  return {
    type: 'category' as const,
    data,
    axisLine: { lineStyle: { color: t.axis } },
    axisTick: { show: false },
    axisLabel: { color: t.muted },
  }
}

export type RankedItem = { label: string; value: number; tip?: string[] }

/** 크기 비교: 가로 막대, 큰 순서. 단일 계열이므로 색 하나, 값은 막대 끝에. */
export function rankedBars(t: Tokens, items: RankedItem[], fmt: Fmt, labelWidth = 160): EChartsCoreOption {
  return {
    animationDuration: 300,
    grid: { left: labelWidth + 8, right: 64, top: 4, bottom: 4 },
    tooltip: {
      ...tooltipBase(t),
      trigger: 'item',
      formatter: (p: { dataIndex: number }) => {
        const it = items[p.dataIndex]
        return tipTitle(t, it.label) + tipRow(t, t.series[0], fmt(it.value), '') + (it.tip ?? []).map((s) => `<div style="color:${t.ink2}">${esc(s)}</div>`).join('')
      },
    },
    xAxis: { type: 'value', show: false, max: (v: { max: number }) => v.max * 1.02 },
    yAxis: {
      type: 'category',
      inverse: true,
      data: items.map((i) => i.label),
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: {
        color: t.ink2,
        width: labelWidth - 12,
        overflow: 'truncate',
        fontSize: 12,
      },
    },
    series: [
      {
        type: 'bar',
        data: items.map((i) => i.value),
        barMaxWidth: 16,
        itemStyle: { color: t.series[0], borderRadius: [0, 4, 4, 0] },
        emphasis: { itemStyle: { opacity: 0.85 } },
        label: { show: true, position: 'right', color: t.ink2, fontSize: 11, formatter: (p: { value: number }) => fmt(p.value) },
      },
    ],
  }
}

/** 날짜별 세로 막대 (단일 계열) */
export function dailyColumns(t: Tokens, days: string[], values: number[], fmt: Fmt, name: string): EChartsCoreOption {
  return {
    animationDuration: 300,
    grid: { left: 8, right: 16, top: 12, bottom: 4, containLabel: true },
    tooltip: {
      ...tooltipBase(t),
      trigger: 'axis',
      axisPointer: { type: 'shadow', shadowStyle: { color: t.grid, opacity: 0.5 } },
      formatter: (ps: { dataIndex: number }[]) => {
        const i = ps[0].dataIndex
        return tipTitle(t, days[i]) + tipRow(t, t.series[0], fmt(values[i]), name)
      },
    },
    xAxis: categoryAxis(t, days.map((d) => d.slice(5))),
    yAxis: valueAxis(t, fmt),
    series: [
      {
        type: 'bar',
        data: values,
        barMaxWidth: 16,
        itemStyle: { color: t.series[0], borderRadius: [4, 4, 0, 0] },
      },
    ],
  }
}

/** 시간에 따른 변화: 2px 선 + 10% 면적 워시 + 십자선 툴팁 */
export function timeLine(
  t: Tokens,
  points: [string, number][],
  fmt: Fmt,
  name: string,
  tipExtra?: (i: number) => string,
): EChartsCoreOption {
  return {
    animationDuration: 300,
    grid: { left: 8, right: 16, top: 12, bottom: 4, containLabel: true },
    tooltip: {
      ...tooltipBase(t),
      trigger: 'axis',
      axisPointer: { type: 'line', lineStyle: { color: t.axis, width: 1, type: 'solid' } },
      formatter: (ps: { dataIndex: number }[]) => {
        const i = ps[0].dataIndex
        const [ts, v] = points[i]
        return tipTitle(t, new Date(ts).toLocaleTimeString('ko-KR', { hour12: false })) +
          tipRow(t, t.series[0], fmt(v), name) + (tipExtra?.(i) ?? '')
      },
    },
    xAxis: {
      type: 'time',
      axisLine: { lineStyle: { color: t.axis } },
      axisLabel: { color: t.muted, hideOverlap: true },
      splitLine: { show: false },
    },
    yAxis: valueAxis(t, fmt),
    series: [
      {
        type: 'line',
        data: points,
        showSymbol: false,
        symbolSize: 8,
        lineStyle: { width: 2, color: t.series[0], cap: 'round', join: 'round' },
        itemStyle: { color: t.series[0], borderColor: t.surface, borderWidth: 2 },
        areaStyle: { color: t.series[0], opacity: 0.1 },
      },
    ],
  }
}

export type GanttItem = {
  lane: number
  start: number
  end: number
  kind: 0 | 1 // 0 = 메인, 1 = 서브에이전트
  error: boolean
  title: string
  detail: string[]
}

/** 타임라인(간트): 레인마다 도구 호출 구간을 그린다. 색은 메인/서브에이전트 2계열 + 범례. */
export function gantt(t: Tokens, lanes: string[], items: GanttItem[]): EChartsCoreOption {
  const kindName = ['메인 세션', '서브에이전트']
  const makeSeries = (kind: 0 | 1) => ({
    type: 'custom',
    name: kindName[kind],
    itemStyle: { color: t.series[kind] },
    encode: { x: [1, 2], y: 0 },
    data: items.filter((i) => i.kind === kind).map((i) => ({ value: [i.lane, i.start, i.end], it: i })),
    renderItem: (_p: unknown, api: {
      value: (i: number) => number
      coord: (v: [number, number]) => [number, number]
      size: (v: [number, number]) => [number, number]
    }) => {
      const lane = api.value(0)
      const [x0, y] = api.coord([api.value(1), lane])
      const [x1] = api.coord([api.value(2), lane])
      const h = Math.min(14, api.size([0, 1])[1] * 0.6)
      return {
        type: 'rect',
        shape: { x: x0, y: y - h / 2, width: Math.max(2, x1 - x0), height: h, r: 2 },
        style: { fill: t.series[kind] },
      }
    },
  })
  return {
    animation: false,
    grid: { left: 8, right: 16, top: 28, bottom: 36, containLabel: true },
    legend: {
      top: 0,
      left: 0,
      icon: 'rect',
      itemWidth: 10,
      itemHeight: 10,
      textStyle: { color: t.ink2 },
      data: kindName,
    },
    tooltip: {
      ...tooltipBase(t),
      trigger: 'item',
      formatter: (p: { data: { it: GanttItem } }) => {
        const it = p.data.it
        return tipTitle(t, it.title) + it.detail.map((d) => `<div style="color:${t.ink2}">${esc(d)}</div>`).join('') +
          (it.error ? `<div style="color:${t.critical}">● 오류</div>` : '')
      },
    },
    dataZoom: [
      { type: 'inside', xAxisIndex: 0, filterMode: 'weakFilter' },
      {
        type: 'slider', xAxisIndex: 0, height: 16, bottom: 4, filterMode: 'weakFilter',
        borderColor: t.border, backgroundColor: t.surface2, fillerColor: 'rgba(128,128,128,.15)',
        dataBackground: { lineStyle: { color: t.axis }, areaStyle: { color: t.grid } },
        textStyle: { color: t.muted }, labelFormatter: () => '',
      },
    ],
    xAxis: {
      type: 'time',
      axisLine: { lineStyle: { color: t.axis } },
      axisLabel: { color: t.muted, hideOverlap: true },
      splitLine: { show: true, lineStyle: { color: t.grid } },
    },
    yAxis: {
      type: 'category',
      data: lanes,
      inverse: true,
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { color: t.ink2, width: 170, overflow: 'truncate', fontSize: 11 },
    },
    series: [makeSeries(0), makeSeries(1)],
  }
}
