from __future__ import annotations

from typing import Any

import duckdb

from .common import Filters, row, rows, token_sums, total_tokens

SORTABLE = {"started_at", "total_tokens", "cost_usd", "duration_ms", "turns", "api_calls",
            "tool_calls", "output_tokens"}

DURATION = "(epoch_ms({t}.ended_at) - epoch_ms({t}.started_at))"


def list_sessions(con: duckdb.DuckDBPyConnection, f: Filters, sort: str, desc: bool, limit: int) -> list[dict[str, Any]]:
    sort = sort if sort in SORTABLE else "started_at"
    where, params = f.where("s.started_at")
    model_clause = ""
    if f.model:
        model_clause = "AND s.session_id IN (SELECT session_id FROM api_calls WHERE model = ?)"
        params.append(f.model)
    return rows(con, f"""
        WITH a AS (SELECT session_id, {token_sums('api_calls')}, count(*) AS api_calls,
                          count(DISTINCT agent_id) AS subagents,
                          arg_max(model, output_tokens) AS main_model
                   FROM api_calls GROUP BY session_id),
             t AS (SELECT session_id, count(*) AS tool_calls,
                          count(*) FILTER (WHERE is_error) AS tool_errors
                   FROM tool_calls GROUP BY session_id),
             u AS (SELECT session_id, count(*) FILTER (WHERE trigger = 'user') AS turns,
                          count(*) FILTER (WHERE trigger = 'system') AS system_turns
                   FROM turns GROUP BY session_id)
        SELECT s.session_id, s.title, s.project, s.git_branch, s.entrypoint,
               s.started_at, s.ended_at, {DURATION.format(t='s')} AS duration_ms,
               s.cost_usd, a.* EXCLUDE (session_id), coalesce(t.tool_calls, 0) AS tool_calls,
               coalesce(t.tool_errors, 0) AS tool_errors, coalesce(u.turns, 0) AS turns,
               coalesce(u.system_turns, 0) AS system_turns
        FROM sessions s
        JOIN a USING (session_id)
        LEFT JOIN t USING (session_id)
        LEFT JOIN u USING (session_id)
        WHERE {where} {model_clause}
        ORDER BY {sort} {'DESC' if desc else 'ASC'} NULLS LAST
        LIMIT ?""", params + [limit])


def session_detail(con: duckdb.DuckDBPyConnection, sid: str) -> dict[str, Any] | None:
    meta = row(con, f"SELECT *, {DURATION.format(t='sessions')} AS span_ms FROM sessions WHERE session_id = ?", [sid])
    if meta is None:
        return None

    totals = rows(con, f"""
        SELECT agent_id IS NOT NULL AS is_subagent, {token_sums('api_calls')}, count(*) AS api_calls
        FROM api_calls WHERE session_id = ? GROUP BY ALL""", [sid])

    # 메인 스레드의 컨텍스트 크기 추이 (응답 1건 = 점 1개)
    context = rows(con, f"""
        SELECT ts, turn_idx, model, {total_tokens('a')} - output_tokens AS context_tokens,
               input_tokens, output_tokens, cache_read, cache_write
        FROM api_calls a WHERE session_id = ? AND agent_id IS NULL ORDER BY ts""", [sid])

    turns = rows(con, f"""
        WITH a AS (SELECT turn_idx, count(*) AS api_calls, sum({total_tokens('api_calls')}) AS total_tokens,
                          sum(output_tokens) AS output_tokens
                   FROM api_calls WHERE session_id = ? AND agent_id IS NULL GROUP BY turn_idx),
             t AS (SELECT turn_idx, count(*) AS tool_calls FROM tool_calls
                   WHERE session_id = ? AND agent_id IS NULL GROUP BY turn_idx)
        SELECT u.turn_idx, u.started_at, u.ended_at, {DURATION.format(t='u')} AS duration_ms,
               u.trigger, u.prompt_preview, coalesce(a.api_calls,0) AS api_calls,
               coalesce(a.total_tokens,0)::BIGINT AS total_tokens,
               coalesce(a.output_tokens,0)::BIGINT AS output_tokens,
               coalesce(t.tool_calls,0) AS tool_calls
        FROM turns u LEFT JOIN a USING (turn_idx) LEFT JOIN t USING (turn_idx)
        WHERE u.session_id = ? ORDER BY u.turn_idx""", [sid, sid, sid])

    tools = rows(con, f"""
        SELECT name, count(*) AS calls, coalesce(sum(est_tokens),0)::BIGINT AS est_tokens,
               coalesce(sum({DURATION.format(t='tool_calls')}),0)::BIGINT AS duration_ms,
               count(*) FILTER (WHERE is_error) AS errors
        FROM tool_calls WHERE session_id = ? GROUP BY name ORDER BY est_tokens DESC""", [sid])

    top_calls = rows(con, f"""
        SELECT tool_use_id, name, target, est_tokens, result_bytes, is_error, agent_id,
               {DURATION.format(t='tool_calls')} AS duration_ms, started_at, result_preview
        FROM tool_calls WHERE session_id = ? AND est_tokens IS NOT NULL
        ORDER BY est_tokens DESC LIMIT 10""", [sid])

    timeline = rows(con, f"""
        SELECT tool_use_id AS id, name, target, agent_id, started_at, ended_at,
               {DURATION.format(t='tool_calls')} AS duration_ms, is_error, est_tokens
        FROM tool_calls WHERE session_id = ? AND started_at IS NOT NULL ORDER BY started_at""", [sid])

    agents = rows(con, f"""
        WITH a AS (SELECT agent_id, sum({total_tokens('api_calls')})::BIGINT AS total_tokens,
                          count(*) AS api_calls
                   FROM api_calls WHERE session_id = ? AND agent_id IS NOT NULL GROUP BY agent_id),
             t AS (SELECT agent_id, count(*) AS tool_calls FROM tool_calls
                   WHERE session_id = ? AND agent_id IS NOT NULL GROUP BY agent_id)
        SELECT r.agent_id, r.agent_type, r.description, r.status, r.started_at, r.ended_at,
               {DURATION.format(t='r')} AS duration_ms, coalesce(a.total_tokens, r.reported_tokens) AS total_tokens,
               coalesce(a.api_calls, 0) AS api_calls, coalesce(t.tool_calls, 0) AS tool_calls
        FROM subagent_runs r LEFT JOIN a USING (agent_id) LEFT JOIN t USING (agent_id)
        WHERE r.session_id = ? ORDER BY r.started_at NULLS LAST""", [sid, sid, sid])

    active_ms = sum(t["duration_ms"] or 0 for t in turns)
    time = {
        "wall_ms": meta.get("span_ms"),
        "active_ms": active_ms,  # 프롬프트부터 그 턴의 마지막 응답까지의 합
        "api_ms": meta.get("api_ms"),
        "tool_ms": meta.get("tool_ms"),
        "api_retry_ms": (meta["api_ms"] - meta["api_ms_no_retry"])
        if meta.get("api_ms") is not None and meta.get("api_ms_no_retry") is not None else None,
    }
    return {"session": meta, "totals": totals, "time": time, "context": context, "turns": turns,
            "tools": tools, "top_calls": top_calls, "timeline": timeline, "agents": agents}
