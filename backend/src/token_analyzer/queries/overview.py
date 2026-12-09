from __future__ import annotations

from typing import Any

import duckdb

from .common import Filters, row, rows, token_sums


def filter_options(con: duckdb.DuckDBPyConnection) -> dict[str, Any]:
    return {
        "projects": rows(con, """
            SELECT project, count(*) AS sessions FROM sessions
            WHERE project IS NOT NULL GROUP BY project ORDER BY sessions DESC"""),
        "models": [r["model"] for r in rows(con, """
            SELECT model, count(*) n FROM api_calls WHERE model IS NOT NULL
            GROUP BY model ORDER BY n DESC""")],
        "range": row(con, "SELECT min(ts)::DATE AS start, max(ts)::DATE AS end FROM api_calls"),
    }


def overview(con: duckdb.DuckDBPyConnection, f: Filters) -> dict[str, Any]:
    where, params = f.where("a.ts", model_col="a.model")
    base = f"FROM api_calls a JOIN sessions s USING (session_id) WHERE {where}"

    totals = row(con, f"""
        SELECT {token_sums()},
               count(*) AS api_calls,
               count(DISTINCT a.session_id) AS sessions,
               count(DISTINCT CASE WHEN a.agent_id IS NOT NULL THEN a.agent_id END) AS subagents,
               coalesce(sum(a.output_tokens) FILTER (WHERE a.agent_id IS NOT NULL), 0)::BIGINT AS subagent_output
        {base}""", params) or {}
    denom = (totals.get("input_tokens") or 0) + (totals.get("cache_read") or 0) + (totals.get("cache_write") or 0)
    totals["cache_hit_rate"] = (totals.get("cache_read") or 0) / denom if denom else None

    # 비용은 cost-state(세션 누적) 기준이라 세션 시작일과 세션 단위로만 나눌 수 있다.
    cwhere, cparams = f.where("s.started_at", model_col="mu.model")
    cost = row(con, f"""
        SELECT coalesce(sum(mu.cost_usd), 0) AS cost_usd,
               count(DISTINCT mu.session_id) AS sessions_with_cost
        FROM session_model_usage mu JOIN sessions s USING (session_id) WHERE {cwhere}""", cparams) or {}
    totals.update(cost)

    daily = rows(con, f"""
        SELECT a.ts::DATE AS day, {token_sums()}, count(*) AS api_calls
        {base} GROUP BY day ORDER BY day""", params)

    daily_cost = {r["day"]: r["cost_usd"] for r in rows(con, f"""
        SELECT s.started_at::DATE AS day, sum(mu.cost_usd) AS cost_usd
        FROM session_model_usage mu JOIN sessions s USING (session_id)
        WHERE {cwhere} GROUP BY day""", cparams)}
    for d in daily:
        d["cost_usd"] = daily_cost.get(d["day"], 0.0)

    by_model = rows(con, f"""
        WITH t AS (SELECT a.model, {token_sums()}, count(*) AS api_calls {base} GROUP BY a.model),
             c AS (SELECT mu.model, sum(mu.cost_usd) AS cost_usd
                   FROM session_model_usage mu JOIN sessions s USING (session_id)
                   WHERE {cwhere} GROUP BY mu.model)
        SELECT t.*, coalesce(c.cost_usd, 0) AS cost_usd FROM t LEFT JOIN c USING (model)
        ORDER BY total_tokens DESC""", params + cparams)

    by_project = rows(con, f"""
        WITH t AS (SELECT s.project, {token_sums()}, count(DISTINCT a.session_id) AS sessions
                   {base} GROUP BY s.project),
             c AS (SELECT s.project, sum(mu.cost_usd) AS cost_usd
                   FROM session_model_usage mu JOIN sessions s USING (session_id)
                   WHERE {cwhere} GROUP BY s.project)
        SELECT t.*, coalesce(c.cost_usd, 0) AS cost_usd FROM t LEFT JOIN c USING (project)
        ORDER BY total_tokens DESC LIMIT 15""", params + cparams)

    return {"totals": totals, "daily": daily, "by_model": by_model, "by_project": by_project}
