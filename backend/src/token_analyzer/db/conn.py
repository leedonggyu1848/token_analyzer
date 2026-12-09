from __future__ import annotations

from pathlib import Path

import duckdb

_SCHEMA = (Path(__file__).parent / "schema.sql").read_text()

# schema.sql 을 바꾸면 올린다. DB 는 로그에서 언제든 다시 만들 수 있는 캐시이므로
# 버전이 다르면 마이그레이션 대신 비우고 처음부터 다시 수집한다(전체 수집 약 2초).
SCHEMA_VERSION = 2

_TABLES = ("source_files", "sessions", "turns", "api_calls", "tool_calls", "subagent_runs",
           "session_model_usage")


def connect(db_path: Path | str) -> duckdb.DuckDBPyConnection:
    """DB 를 열고 스키마를 보장한다. ':memory:' 도 허용한다(테스트용)."""
    if str(db_path) != ":memory:":
        Path(db_path).parent.mkdir(parents=True, exist_ok=True)
    con = duckdb.connect(str(db_path))
    con.execute("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)")
    row = con.execute("SELECT value FROM meta WHERE key = 'schema_version'").fetchone()
    if row is None or row[0] != str(SCHEMA_VERSION):
        for table in _TABLES:
            con.execute(f"DROP TABLE IF EXISTS {table}")
        con.execute("DROP SEQUENCE IF EXISTS file_id_seq")
        con.execute(
            "INSERT OR REPLACE INTO meta VALUES ('schema_version', ?)", [str(SCHEMA_VERSION)]
        )
    con.execute(_SCHEMA)
    return con
