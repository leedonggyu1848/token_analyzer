from __future__ import annotations

from typing import Any

import duckdb

from .common import Filters, row, rows, total_tokens

DUR = "(epoch_ms(r.ended_at) - epoch_ms(r.started_at))"


def agent_stats(con: duckdb.DuckDBPyConnection, f: Filters) -> dict[str, Any]:
    # 토큰은 서브에이전트 파일의 api_calls 에서 직접 센다. 백그라운드 실행(async_launched)은
    # Agent 도구 결과에 totalTokens 가 없기 때문이다.
    where, params = f.where("r.started_at")
    model_clause = ""
    if f.model:
        model_clause = "AND r.agent_id IN (SELECT agent_id FROM api_calls WHERE model = ?)"
        params.append(f.model)
    runs_cte = f"""
        WITH a AS (SELECT agent_id, sum({total_tokens('api_calls')})::BIGINT AS total_tokens,
                          sum(output_tokens)::BIGINT AS output_tokens, count(*) AS api_calls,
                          arg_max(model, output_tokens) AS model
                   FROM api_calls WHERE agent_id IS NOT NULL GROUP BY agent_id),
             t AS (SELECT agent_id, count(*) AS tool_calls FROM tool_calls
                   WHERE agent_id IS NOT NULL GROUP BY agent_id),
             runs AS (
               SELECT r.agent_id, coalesce(r.agent_type, 'unknown') AS agent_type, r.description,
                      r.status, r.session_id, s.title, s.project, r.started_at, {DUR} AS duration_ms,
                      coalesce(a.total_tokens, r.reported_tokens, 0) AS total_tokens,
                      coalesce(a.output_tokens, 0) AS output_tokens, a.model,
                      coalesce(a.api_calls, 0) AS api_calls,
                      coalesce(t.tool_calls, r.reported_tools, 0) AS tool_calls
               FROM subagent_runs r JOIN sessions s USING (session_id)
               LEFT JOIN a USING (agent_id) LEFT JOIN t USING (agent_id)
               WHERE {where} {model_clause})"""

    by_type = rows(con, f"""{runs_cte}
        SELECT agent_type, count(*) AS runs, sum(total_tokens)::BIGINT AS total_tokens,
               avg(total_tokens)::BIGINT AS avg_tokens, avg(duration_ms)::BIGINT AS avg_ms,
               quantile_cont(duration_ms, 0.9)::BIGINT AS p90_ms,
               avg(tool_calls)::DOUBLE AS avg_tool_calls
        FROM runs GROUP BY agent_type ORDER BY total_tokens DESC""", params)

    runs = rows(con, f"""{runs_cte}
        SELECT * FROM runs ORDER BY started_at DESC NULLS LAST LIMIT 300""", params)

    swhere, sparams = f.where("a.ts", model_col="a.model")
    split = row(con, f"""
        SELECT coalesce(sum({total_tokens()}) FILTER (WHERE a.agent_id IS NULL), 0)::BIGINT AS main_tokens,
               coalesce(sum({total_tokens()}) FILTER (WHERE a.agent_id IS NOT NULL), 0)::BIGINT AS subagent_tokens
        FROM api_calls a JOIN sessions s USING (session_id) WHERE {swhere}""", sparams)

    return {"by_type": by_type, "runs": runs, "split": split}
