from __future__ import annotations

from dataclasses import dataclass
from datetime import date, timedelta
from typing import Any

import duckdb

# 토큰 4종 합계. 화면 전반에서 '총 토큰'은 이 정의를 쓴다.
TOTAL = "(coalesce({a}.input_tokens,0) + coalesce({a}.output_tokens,0) + coalesce({a}.cache_read,0) + coalesce({a}.cache_write,0))"


def total_tokens(alias: str = "a") -> str:
    return TOTAL.format(a=alias)


def token_sums(alias: str = "a") -> str:
    a = alias
    return (
        f"coalesce(sum({a}.input_tokens),0)::BIGINT AS input_tokens, "
        f"coalesce(sum({a}.output_tokens),0)::BIGINT AS output_tokens, "
        f"coalesce(sum({a}.cache_read),0)::BIGINT AS cache_read, "
        f"coalesce(sum({a}.cache_write),0)::BIGINT AS cache_write, "
        f"coalesce(sum({total_tokens(a)}),0)::BIGINT AS total_tokens"
    )


@dataclass(frozen=True)
class Filters:
    start: date | None = None
    end: date | None = None  # 포함
    project: str | None = None
    model: str | None = None

    def where(self, ts_col: str, session_alias: str = "s", model_col: str | None = None) -> tuple[str, list[Any]]:
        """기간은 ts_col, 프로젝트는 sessions 별칭, 모델은 model_col 에 건다."""
        parts: list[str] = []
        params: list[Any] = []
        if self.start:
            parts.append(f"{ts_col} >= ?")
            params.append(self.start)
        if self.end:
            parts.append(f"{ts_col} < ?")
            params.append(self.end + timedelta(days=1))
        if self.project:
            parts.append(f"{session_alias}.project = ?")
            params.append(self.project)
        if self.model and model_col:
            parts.append(f"{model_col} = ?")
            params.append(self.model)
        return (" AND ".join(parts) or "TRUE"), params


def rows(con: duckdb.DuckDBPyConnection, sql: str, params: list[Any] | None = None) -> list[dict[str, Any]]:
    cur = con.execute(sql, params or [])
    cols = [d[0] for d in cur.description]
    return [dict(zip(cols, r)) for r in cur.fetchall()]


def row(con: duckdb.DuckDBPyConnection, sql: str, params: list[Any] | None = None) -> dict[str, Any] | None:
    out = rows(con, sql, params)
    return out[0] if out else None
