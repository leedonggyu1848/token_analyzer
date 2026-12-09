import { useQuery } from '@tanstack/react-query'
import { api } from '../api'
import { daysAgo, useFilters } from '../filters'

const PRESETS = [
  { label: '7일', days: 7 },
  { label: '30일', days: 30 },
  { label: '90일', days: 90 },
]

const control = 'h-8 rounded-md border border-line bg-surface px-2 text-sm text-ink'

/** 필터는 차트 위 한 줄. 아래의 모든 차트/표가 같은 범위를 본다. */
export function FilterBar({ showModel = true }: { showModel?: boolean }) {
  const [f, set] = useFilters()
  const { data } = useQuery({ queryKey: ['filters'], queryFn: api.filters, staleTime: 60_000 })
  const activePreset = PRESETS.find((p) => f.start === daysAgo(p.days) && !f.end)

  return (
    <div className="mb-5 flex flex-wrap items-center gap-2">
      <div className="flex rounded-md border border-line bg-surface p-0.5 text-sm">
        {PRESETS.map((p) => (
          <button
            key={p.label}
            className={`rounded px-2.5 py-1 ${activePreset === p ? 'bg-surface-2 font-medium text-ink' : 'text-ink-2 hover:text-ink'}`}
            onClick={() => set({ start: daysAgo(p.days), end: undefined })}
          >
            {p.label}
          </button>
        ))}
        <button
          className={`rounded px-2.5 py-1 ${!f.start && !f.end ? 'bg-surface-2 font-medium text-ink' : 'text-ink-2 hover:text-ink'}`}
          onClick={() => set({ start: undefined, end: undefined })}
        >
          전체
        </button>
      </div>
      <label className="flex items-center gap-1 text-xs text-ink-2">
        <input type="date" aria-label="시작일" className={control} value={f.start ?? ''} onChange={(e) => set({ start: e.target.value })} />
        ~
        <input type="date" aria-label="종료일" className={control} value={f.end ?? ''} onChange={(e) => set({ end: e.target.value })} />
      </label>
      <select aria-label="프로젝트" className={control} value={f.project ?? ''} onChange={(e) => set({ project: e.target.value })}>
        <option value="">모든 프로젝트</option>
        {data?.projects.map((p) => (
          <option key={p.project} value={p.project}>
            {p.project} ({p.sessions})
          </option>
        ))}
      </select>
      {showModel && (
        <select aria-label="모델" className={control} value={f.model ?? ''} onChange={(e) => set({ model: e.target.value })}>
          <option value="">모든 모델</option>
          {data?.models.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
      )}
      {(f.start || f.end || f.project || f.model) && (
        <button
          className="text-xs text-ink-2 underline-offset-2 hover:underline"
          onClick={() => set({ start: undefined, end: undefined, project: undefined, model: undefined })}
        >
          초기화
        </button>
      )}
    </div>
  )
}
