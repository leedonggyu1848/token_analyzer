import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { api } from '../api'

/** 도구 결과 원문. DB 에는 미리보기만 있고, 원문은 로그 파일의 (offset, len) 으로 그때 읽는다. */
export function RawModal({ toolUseId, onClose }: { toolUseId: string | null; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const { data, error, isLoading } = useQuery({
    queryKey: ['raw', toolUseId],
    queryFn: () => api.toolRaw(toolUseId!),
    enabled: !!toolUseId,
  })

  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (toolUseId && !d.open) d.showModal()
    if (!toolUseId && d.open) d.close()
  }, [toolUseId])

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      className="m-auto w-[min(960px,calc(100vw-32px))] rounded-xl border border-line bg-surface p-0 text-ink backdrop:bg-black/40"
    >
      <div className="flex items-start justify-between gap-4 border-b border-line px-4 py-3">
        <div className="min-w-0">
          <div className="text-sm font-semibold">{data?.name ?? '도구 결과'}</div>
          <div className="truncate text-xs text-ink-2">{data?.target}</div>
        </div>
        <button className="text-sm text-ink-2 hover:text-ink" onClick={onClose} aria-label="닫기">
          ✕
        </button>
      </div>
      <div className="max-h-[70vh] overflow-auto p-4">
        {isLoading && <p className="text-sm text-muted">불러오는 중…</p>}
        {error && <p className="text-sm text-critical">원문을 읽지 못했습니다 (로그 파일이 바뀌었을 수 있습니다).</p>}
        {data && (
          <>
            {data.truncated && <p className="mb-2 text-xs text-muted">앞 200,000자만 표시합니다.</p>}
            <pre className="whitespace-pre-wrap break-all font-mono text-xs leading-relaxed text-ink">{data.content || '(빈 결과)'}</pre>
          </>
        )}
      </div>
    </dialog>
  )
}
