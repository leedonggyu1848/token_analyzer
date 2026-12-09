"""배치 행을 Arrow 테이블로 묶어 테이블당 INSERT ... ON CONFLICT 한 번으로 쓴다."""

from __future__ import annotations

from typing import Any

import duckdb
import pyarrow as pa

_ARROW_TYPES = {
    "VARCHAR": pa.string(),
    "BIGINT": pa.int64(),
    "INTEGER": pa.int32(),
    "UBIGINT": pa.uint64(),
    "DOUBLE": pa.float64(),
    "BOOLEAN": pa.bool_(),
    "TIMESTAMP": pa.timestamp("us"),
}

# 배치 사이 병합 규칙. 지정하지 않은 컬럼은 '새 값이 있으면 새 값'(coalesce).
_LEAST, _GREATEST, _SUM = "least", "greatest", "sum"
_COST_FIELDS = ("cost_usd", "api_ms", "api_ms_no_retry", "tool_ms", "wall_ms",
                "lines_added", "lines_removed")
_TOKEN_FIELDS = ("input_tokens", "output_tokens", "cache_read", "cache_write",
                 "cache_write_5m", "cache_write_1h")

_RULES: dict[str, dict[str, str]] = {
    "sessions": {"started_at": _LEAST, "ended_at": _GREATEST, **{c: "cost" for c in _COST_FIELDS}},
    "turns": {"started_at": _LEAST, "ended_at": _GREATEST},
    "api_calls": {
        "ts": _LEAST, "ts_end": _GREATEST,
        **{c: _GREATEST for c in _TOKEN_FIELDS},
        "thinking_blocks": _SUM, "text_blocks": _SUM, "tool_use_blocks": _SUM,
    },
    "tool_calls": {"started_at": _LEAST, "ended_at": _GREATEST},
    "subagent_runs": {"started_at": _LEAST, "ended_at": _GREATEST},
    "session_model_usage": {c: _GREATEST for c in
                            ("input", "output", "cache_read", "cache_write", "cost_usd")},
}

_KEYS = {
    "sessions": ("session_id",),
    "turns": ("session_id", "turn_idx"),
    "api_calls": ("message_id",),
    "tool_calls": ("tool_use_id",),
    "subagent_runs": ("agent_id",),
    "session_model_usage": ("session_id", "model"),
}


def _set_expr(table: str, col: str, rule: str | None) -> str:
    new, old = f"EXCLUDED.{col}", f"{table}.{col}"
    if rule == _LEAST:
        return f"{col} = least({old}, {new})"
    if rule == _GREATEST:
        return f"{col} = greatest({old}, {new})"
    if rule == _SUM:
        return f"{col} = coalesce({old}, 0) + coalesce({new}, 0)"
    if rule == "cost":  # 누적 비용이 더 큰 쪽의 cost-state 묶음을 통째로 채택
        return (f"{col} = CASE WHEN EXCLUDED.cost_usd IS NOT NULL AND "
                f"EXCLUDED.cost_usd >= coalesce({table}.cost_usd, -1) THEN {new} ELSE {old} END")
    return f"{col} = coalesce({new}, {old})"


class Writer:
    def __init__(self, con: duckdb.DuckDBPyConnection) -> None:
        self.con = con
        self.schemas: dict[str, pa.Schema] = {}
        self.sql: dict[str, str] = {}
        for table, keys in _KEYS.items():
            cols = con.execute(f"DESCRIBE {table}").fetchall()
            self.schemas[table] = pa.schema([(name, _ARROW_TYPES[typ]) for name, typ, *_ in cols])
            names = [c[0] for c in cols]
            rules = _RULES.get(table, {})
            # SET 의 모든 식은 갱신 전 값을 보므로 'cost' 규칙이 cost_usd 를 비교해도 순서와 무관하다.
            sets = ", ".join(_set_expr(table, c, rules.get(c)) for c in names if c not in keys)
            self.sql[table] = (
                f"INSERT INTO {table} SELECT {', '.join(names)} FROM __src "
                f"ON CONFLICT ({', '.join(keys)}) DO UPDATE SET {sets}"
            )

        self.pending: dict[str, dict[tuple, dict[str, Any]]] = {t: {} for t in _KEYS}

    def add(self, rows_by_table: dict[str, list[dict[str, Any]]]) -> None:
        """파일 배치의 행을 메모리에서 병합해 둔다. DB 와 같은 규칙을 쓴다."""
        for table, rows in rows_by_table.items():
            keys = _KEYS[table]
            pending = self.pending[table]
            rules = _RULES.get(table, {})
            for row in rows:
                pk = tuple(row.get(k) for k in keys)
                old = pending.get(pk)
                pending[pk] = row if old is None else _merge(old, row, rules)

    def flush(self) -> None:
        """테이블마다 INSERT ... ON CONFLICT 를 한 번만 실행한다.

        DuckDB 의 upsert 는 문장당 고정 비용이 커서, 파일마다 쓰면(약 900문장) 수집 시간의
        대부분을 차지했다. 수집 1회 = 테이블당 1문장으로 줄인다.
        """
        for table, pending in self.pending.items():
            if not pending:
                continue
            rows = list(pending.values())
            schema = self.schemas[table]
            _coerce(rows, schema)
            tbl = pa.Table.from_pylist(rows, schema=schema)
            self.con.register("__src", tbl)
            try:
                self.con.execute(self.sql[table])
            finally:
                self.con.unregister("__src")
            pending.clear()


def _merge(old: dict[str, Any], new: dict[str, Any], rules: dict[str, str]) -> dict[str, Any]:
    out = dict(old)
    take_cost = new.get("cost_usd") is not None and new["cost_usd"] >= (old.get("cost_usd") or -1)
    for col, nv in new.items():
        ov = old.get(col)
        rule = rules.get(col)
        if rule == _LEAST:
            out[col] = nv if ov is None else ov if nv is None else min(ov, nv)
        elif rule == _GREATEST:
            out[col] = nv if ov is None else ov if nv is None else max(ov, nv)
        elif rule == _SUM:
            out[col] = (ov or 0) + (nv or 0)
        elif rule == "cost":
            out[col] = nv if take_cost else ov
        elif nv is not None:
            out[col] = nv
    return out


def _coerce(rows: list[dict[str, Any]], schema: pa.Schema) -> None:
    """JSON 에서 정수 컬럼에 실수가 오는 등의 사소한 형식 차이를 맞춘다."""
    int_cols = [f.name for f in schema if pa.types.is_integer(f.type)]
    float_cols = [f.name for f in schema if pa.types.is_floating(f.type)]
    for row in rows:
        for c in int_cols:
            v = row.get(c)
            if v is not None and not isinstance(v, int):
                row[c] = int(v) if isinstance(v, (float, bool)) else None
        for c in float_cols:
            v = row.get(c)
            if v is not None and not isinstance(v, (int, float)):
                row[c] = None
