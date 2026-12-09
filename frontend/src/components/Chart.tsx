import { BarChart, CustomChart, LineChart } from 'echarts/charts'
import { DataZoomComponent, GridComponent, LegendComponent, TooltipComponent } from 'echarts/components'
import * as echarts from 'echarts/core'
import type { EChartsCoreOption } from 'echarts/core'
import { CanvasRenderer } from 'echarts/renderers'
import { useEffect, useRef } from 'react'

// 필요한 모듈만 등록해 번들을 줄인다.
echarts.use([BarChart, LineChart, CustomChart, GridComponent, TooltipComponent, LegendComponent,
  DataZoomComponent, CanvasRenderer])

type Props = {
  option: EChartsCoreOption
  height: number
  onClick?: (params: { dataIndex: number; data: unknown; seriesIndex?: number }) => void
  label: string
}

export function Chart({ option, height, onClick, label }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const chart = useRef<echarts.ECharts | null>(null)
  const clickRef = useRef(onClick)
  useEffect(() => {
    clickRef.current = onClick
  }, [onClick])

  useEffect(() => {
    if (!ref.current) return
    const c = echarts.init(ref.current, undefined, { renderer: 'canvas' })
    chart.current = c
    c.on('click', (p) => clickRef.current?.(p as never))
    const ro = new ResizeObserver(() => c.resize())
    ro.observe(ref.current)
    return () => {
      ro.disconnect()
      c.dispose()
      chart.current = null
    }
  }, [])

  useEffect(() => {
    chart.current?.setOption(option, { notMerge: true })
  }, [option])

  useEffect(() => {
    chart.current?.resize()
  }, [height])

  return <div ref={ref} style={{ height }} role="img" aria-label={label} />
}
