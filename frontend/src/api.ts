// 백엔드 응답 타입과 fetch 함수. 타입은 backend/src/token_analyzer/queries/* 의 SELECT 컬럼과 1:1 이다.

export type Filters = { start?: string; end?: string; project?: string; model?: string }

export type TokenSums = {
  input_tokens: number
  output_tokens: number
  cache_read: number
  cache_write: number
  total_tokens: number
}

export type Status = {
  roots: string[]
  db_path: string
  last_ingest: { files_seen: number; files_changed: number; lines: number; seconds: number } | null
  last_ingest_at: string | null
  poll_seconds: number
  counts: Record<string, number>
}

export type FilterOptions = {
  projects: { project: string; sessions: number }[]
  models: string[]
  range: { start: string | null; end: string | null } | null
}

export type Overview = {
  totals: TokenSums & {
    api_calls: number
    sessions: number
    subagents: number
    subagent_output: number
    cache_hit_rate: number | null
    cost_usd: number
    sessions_with_cost: number
  }
  daily: (TokenSums & { day: string; api_calls: number; cost_usd: number })[]
  by_model: (TokenSums & { model: string; api_calls: number; cost_usd: number })[]
  by_project: (TokenSums & { project: string | null; sessions: number; cost_usd: number })[]
}

export type SessionRow = TokenSums & {
  session_id: string
  title: string | null
  project: string | null
  git_branch: string | null
  entrypoint: string | null
  started_at: string | null
  ended_at: string | null
  duration_ms: number | null
  cost_usd: number | null
  api_calls: number
  subagents: number
  main_model: string | null
  tool_calls: number
  tool_errors: number
  turns: number
  system_turns: number
}

export type ToolCallRow = {
  tool_use_id: string
  name: string
  target: string | null
  est_tokens: number | null
  result_bytes?: number | null
  is_error?: boolean | null
  agent_id?: string | null
  duration_ms: number | null
  started_at: string | null
  result_preview?: string | null
  session_id?: string
  title?: string | null
  project?: string | null
}

export type SessionDetail = {
  session: {
    session_id: string
    title: string | null
    project: string | null
    cwd: string | null
    git_branch: string | null
    version: string | null
    entrypoint: string | null
    started_at: string | null
    ended_at: string | null
    span_ms: number | null
    cost_usd: number | null
    lines_added: number | null
    lines_removed: number | null
  }
  totals: (TokenSums & { is_subagent: boolean; api_calls: number })[]
  time: {
    wall_ms: number | null
    active_ms: number
    api_ms: number | null
    tool_ms: number | null
    api_retry_ms: number | null
  }
  context: {
    ts: string
    turn_idx: number | null
    model: string
    context_tokens: number
    output_tokens: number
  }[]
  turns: {
    turn_idx: number
    started_at: string | null
    ended_at: string | null
    duration_ms: number | null
    trigger: 'user' | 'system' | 'command' | null
    prompt_preview: string | null
    api_calls: number
    total_tokens: number
    output_tokens: number
    tool_calls: number
  }[]
  tools: { name: string; calls: number; est_tokens: number; duration_ms: number; errors: number }[]
  top_calls: ToolCallRow[]
  timeline: {
    id: string
    name: string
    target: string | null
    agent_id: string | null
    started_at: string
    ended_at: string | null
    duration_ms: number | null
    is_error: boolean | null
    est_tokens: number | null
  }[]
  agents: AgentRun[]
}

export type AgentRun = {
  agent_id: string
  agent_type: string | null
  description: string | null
  status: string | null
  started_at: string | null
  duration_ms: number | null
  total_tokens: number | null
  api_calls: number
  tool_calls: number
  session_id?: string
  title?: string | null
  project?: string | null
  model?: string | null
  output_tokens?: number
}

export type ToolStats = {
  by_tool: {
    name: string
    mcp_server: string | null
    calls: number
    est_tokens: number
    avg_tokens: number
    result_bytes: number
    avg_ms: number | null
    p50_ms: number | null
    p90_ms: number | null
    total_ms: number
    errors: number
    error_rate: number
    subagent_calls: number
  }[]
  by_server: { mcp_server: string; calls: number; est_tokens: number; total_ms: number }[]
  top_calls: ToolCallRow[]
  slow_calls: ToolCallRow[]
}

export type AgentStats = {
  by_type: {
    agent_type: string
    runs: number
    total_tokens: number
    avg_tokens: number
    avg_ms: number | null
    p90_ms: number | null
    avg_tool_calls: number
  }[]
  runs: AgentRun[]
  split: { main_tokens: number; subagent_tokens: number }
}

export type ToolRaw = { tool_use_id: string; name: string; target: string | null; truncated: boolean; content: string }

function qs(f: Filters, extra: Record<string, string> = {}): string {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries({ ...f, ...extra })) if (v) p.set(k, v)
  const s = p.toString()
  return s ? `?${s}` : ''
}

async function get<T>(path: string): Promise<T> {
  const res = await fetch(path)
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} — ${path}`)
  return res.json() as Promise<T>
}

export const api = {
  status: () => get<Status>('/api/status'),
  ingest: async () => {
    const res = await fetch('/api/ingest', { method: 'POST' })
    if (!res.ok) throw new Error(`ingest failed: ${res.status}`)
    return res.json()
  },
  filters: () => get<FilterOptions>('/api/filters'),
  overview: (f: Filters) => get<Overview>(`/api/overview${qs(f)}`),
  sessions: (f: Filters) => get<SessionRow[]>(`/api/sessions${qs(f, { limit: '1000' })}`),
  session: (id: string) => get<SessionDetail>(`/api/sessions/${encodeURIComponent(id)}`),
  tools: (f: Filters) => get<ToolStats>(`/api/tools${qs(f)}`),
  toolRaw: (id: string) => get<ToolRaw>(`/api/tool-calls/${encodeURIComponent(id)}/raw`),
  agents: (f: Filters) => get<AgentStats>(`/api/agents${qs(f)}`),
}
