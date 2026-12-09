"""증분 수집 오케스트레이션. `uv run token-analyzer-ingest` 로 단독 실행할 수 있다."""

from __future__ import annotations

import time
from dataclasses import asdict, dataclass
from pathlib import Path

import duckdb
import orjson

from ..config import Settings, unique_roots
from . import parser
from .assembler import FileBatch
from .discover import FoundFile, scan
from .reader import read_complete_lines
from .writer import Writer

_ROW_TABLES_BY_FILE = ("api_calls", "tool_calls", "turns")


@dataclass
class IngestStats:
    files_seen: int = 0
    files_changed: int = 0
    files_reset: int = 0
    lines: int = 0
    bytes: int = 0
    seconds: float = 0.0

    def as_dict(self) -> dict:
        return asdict(self)


def ingest(con: duckdb.DuckDBPyConnection, roots: list[Path]) -> IngestStats:
    started = time.perf_counter()
    stats = IngestStats()
    found = scan(unique_roots(roots))
    stats.files_seen = len(found)

    cursors = {
        row[0]: row
        for row in con.execute(
            'SELECT path, file_id, inode, size, mtime_ns, "offset", turn_idx FROM source_files'
        ).fetchall()
    }
    writer = Writer(con)

    con.execute("BEGIN")
    try:
        for f in found:
            cur = cursors.get(str(f.path))
            if cur and (cur[2], cur[3], cur[4]) == (f.inode, f.size, f.mtime_ns):
                continue  # 변경 없음: stat 만으로 끝
            stats.files_changed += 1
            if cur is None:
                file_id = _register(con, f)
                offset, turn_idx = 0, 0
            else:
                _, file_id, inode, _, _, offset, turn_idx = cur
                if inode != f.inode or f.size < offset:
                    # 파일이 새로 써졌다 → 이 파일에서 나온 행을 지우고 처음부터
                    stats.files_reset += 1
                    for table in _ROW_TABLES_BY_FILE:
                        con.execute(f"DELETE FROM {table} WHERE file_id = ?", [file_id])
                    offset, turn_idx = 0, 0
            new_offset, turn_idx, n = _ingest_file(writer, f, file_id, offset, turn_idx)
            stats.lines += n
            stats.bytes += new_offset - offset
            con.execute(
                'UPDATE source_files SET inode=?, size=?, mtime_ns=?, "offset"=?, turn_idx=? '
                "WHERE file_id=?",
                [f.inode, f.size, f.mtime_ns, new_offset, turn_idx, file_id],
            )
        writer.flush()
        con.execute("COMMIT")
    except BaseException:
        con.execute("ROLLBACK")
        raise
    stats.seconds = round(time.perf_counter() - started, 3)
    return stats


def _register(con: duckdb.DuckDBPyConnection, f: FoundFile) -> int:
    row = con.execute(
        "INSERT INTO source_files (path, root, session_id, agent_id) VALUES (?, ?, ?, ?) "
        "RETURNING file_id",
        [str(f.path), str(f.root), f.session_id, f.agent_id],
    ).fetchone()
    assert row is not None
    return row[0]


def _ingest_file(
    writer: Writer, f: FoundFile, file_id: int, offset: int, turn_idx: int
) -> tuple[int, int, int]:
    lines, new_offset = read_complete_lines(f.path, offset)
    if not lines:
        return new_offset, turn_idx, 0
    batch = FileBatch(file_id, f.session_id, f.agent_id, turn_idx, _agent_meta(f))
    for line_offset, length, raw in lines:
        rec = parser.loads(raw)
        if rec is not None:
            batch.feed(line_offset, length, rec)
    writer.add(batch.rows())
    return new_offset, batch.turn_idx, len(lines)


def _agent_meta(f: FoundFile) -> dict | None:
    if not f.agent_id:
        return None
    meta = f.path.with_name(f.path.name[: -len(".jsonl")] + ".meta.json")
    try:
        data = orjson.loads(meta.read_bytes())
    except (OSError, orjson.JSONDecodeError):
        return None
    return data if isinstance(data, dict) else None


def main() -> None:
    from ..db.conn import connect

    settings = Settings()
    con = connect(settings.db_path)
    print("roots:", ", ".join(str(r) for r in unique_roots(settings.roots)))
    stats = ingest(con, settings.roots)
    print(stats.as_dict())
    for table in ("sessions", "turns", "api_calls", "tool_calls", "subagent_runs"):
        print(f"  {table}: {con.execute(f'SELECT count(*) FROM {table}').fetchone()[0]}")


if __name__ == "__main__":
    main()
