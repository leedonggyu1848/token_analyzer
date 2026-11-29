from __future__ import annotations

from pathlib import Path
from typing import Any

import duckdb
import orjson

from ..ingest.reader import read_span
from .common import Filters, row, rows

DUR = "(epoch_ms(t.ended_at) - epoch_ms(t.started_at))"
RAW_LIMIT = 200_000


def _base(f: Filters) -> tuple[str, list[Any]]:
    where, params = f.where("t.started_at", model_col="a.model")
    join = "LEFT JOIN api_calls a ON a.message_id = t.message_id" if f.model else ""
    return (f"FROM tool_calls t JOIN sessions s USING (session_id) {join} "
            f"WHERE t.name IS NOT NULL AND {where}"), params


def tool_stats(con: duckdb.DuckDBPyConnection, f: Filters) -> dict[str, Any]:
    base, params = _base(f)
    by_tool = rows(con, f"""
        SELECT t.name, any_value(t.mcp_server) AS mcp_server, count(*) AS calls,
               coalesce(sum(t.est_tokens),0)::BIGINT AS est_tokens,
               coalesce(avg(t.est_tokens),0)::BIGINT AS avg_tokens,
               coalesce(sum(t.result_bytes),0)::BIGINT AS result_bytes,
               avg({DUR})::BIGINT AS avg_ms,
               quantile_cont({DUR}, 0.5)::BIGINT AS p50_ms,
               quantile_cont({DUR}, 0.9)::BIGINT AS p90_ms,
               coalesce(sum({DUR}),0)::BIGINT AS total_ms,
               count(*) FILTER (WHERE t.is_error) AS errors,
               count(*) FILTER (WHERE t.agent_id IS NOT NULL) AS subagent_calls
        {base} GROUP BY t.name ORDER BY est_tokens DESC""", params)
    for r in by_tool:
        r["error_rate"] = r["errors"] / r["calls"] if r["calls"] else 0

    by_server = rows(con, f"""
        SELECT t.mcp_server, count(*) AS calls, coalesce(sum(t.est_tokens),0)::BIGINT AS est_tokens,
               coalesce(sum({DUR}),0)::BIGINT AS total_ms
        {base} AND t.mcp_server IS NOT NULL GROUP BY t.mcp_server ORDER BY est_tokens DESC""", params)

    top_calls = rows(con, f"""
        SELECT t.tool_use_id, t.name, t.target, t.est_tokens, t.result_bytes, t.is_error,
               {DUR} AS duration_ms, t.started_at, t.session_id, s.title, s.project
        {base} AND t.est_tokens IS NOT NULL ORDER BY t.est_tokens DESC LIMIT 20""", params)

    slow_calls = rows(con, f"""
        SELECT t.tool_use_id, t.name, t.target, t.est_tokens, {DUR} AS duration_ms,
               t.started_at, t.session_id, s.title, s.project
        {base} AND t.ended_at IS NOT NULL ORDER BY duration_ms DESC LIMIT 20""", params)

    return {"by_tool": by_tool, "by_server": by_server, "top_calls": top_calls, "slow_calls": slow_calls}


def tool_raw(con: duckdb.DuckDBPyConnection, tool_use_id: str) -> dict[str, Any] | None:
    """원문 포인터로 tool_result 한 줄만 다시 읽는다(DB 에는 원문을 저장하지 않는다)."""
    meta = row(con, """
        SELECT t.tool_use_id, t.name, t.target, f.path, t.src_offset, t.src_len
        FROM tool_calls t JOIN source_files f USING (file_id)
        WHERE t.tool_use_id = ? AND t.src_offset IS NOT NULL""", [tool_use_id])
    if meta is None:
        return None
    try:
        rec = orjson.loads(read_span(Path(meta["path"]), meta["src_offset"], meta["src_len"]))
    except (OSError, orjson.JSONDecodeError):
        return None
    text = ""
    for block in (rec.get("message") or {}).get("content") or []:
        if isinstance(block, dict) and block.get("tool_use_id") == tool_use_id:
            content = block.get("content")
            if isinstance(content, str):
                text = content
            elif isinstance(content, list):
                text = "\n".join(
                    b.get("text", "") if b.get("type") == "text" else f"[{b.get('type')}]"
                    for b in content if isinstance(b, dict))
    return {"tool_use_id": tool_use_id, "name": meta["name"], "target": meta["target"],
            "truncated": len(text) > RAW_LIMIT, "content": text[:RAW_LIMIT]}
