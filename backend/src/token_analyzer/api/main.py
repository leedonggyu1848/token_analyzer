"""FastAPI 앱. 시작할 때 한 번 수집하고, 이후 주기적으로 증분 수집한다.

프론트엔드 빌드 결과(frontend/dist)가 있으면 같은 포트에서 정적 파일로 함께 서빙한다.
"""

from __future__ import annotations

import threading
from collections.abc import Iterator
from contextlib import asynccontextmanager
from datetime import date, datetime
from pathlib import Path
from typing import Annotated, Any

import duckdb
import orjson
from fastapi import Depends, FastAPI, HTTPException, Query
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles

from ..config import Settings, unique_roots
from ..db.conn import connect
from ..ingest.run import IngestStats, ingest
from ..queries import agents, overview, sessions, tools
from ..queries.common import Filters

_DIST = Path(__file__).resolve().parents[4] / "frontend" / "dist"


class JSON(Response):
    media_type = "application/json"

    def render(self, content: Any) -> bytes:
        return orjson.dumps(content, default=str, option=orjson.OPT_NON_STR_KEYS)


class State:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.con = connect(settings.db_path)
        self.lock = threading.Lock()
        self.last: IngestStats | None = None
        self.last_at: datetime | None = None
        self.stop = threading.Event()

    def run_ingest(self) -> IngestStats:
        with self.lock:
            cur = self.con.cursor()
            try:
                self.last = ingest(cur, self.settings.roots)
            finally:
                cur.close()
            self.last_at = datetime.now()
            return self.last

    def poll(self) -> None:
        while not self.stop.wait(self.settings.poll_seconds):
            try:
                self.run_ingest()
            except Exception as exc:  # 폴링 실패가 서버를 멈추지 않게 한다
                print(f"[ingest] failed: {exc!r}")


state: State | None = None


@asynccontextmanager
async def lifespan(app: FastAPI):
    global state
    state = State(Settings())
    stats = state.run_ingest()
    print(f"[ingest] initial: {stats.as_dict()}")
    poller = None
    if state.settings.poll_seconds > 0:
        poller = threading.Thread(target=state.poll, daemon=True)
        poller.start()
    yield
    state.stop.set()
    if poller:
        poller.join(timeout=5)
    state.con.close()


app = FastAPI(title="Token Analyzer", default_response_class=JSON, lifespan=lifespan)


def db() -> Iterator[duckdb.DuckDBPyConnection]:
    assert state is not None
    cur = state.con.cursor()  # 요청마다 별도 커서 (스레드 안전)
    try:
        yield cur
    finally:
        cur.close()


DB = Annotated[duckdb.DuckDBPyConnection, Depends(db)]


def filters(
    start: date | None = None, end: date | None = None,
    project: str | None = None, model: str | None = None,
) -> Filters:
    return Filters(start=start, end=end, project=project or None, model=model or None)


F = Annotated[Filters, Depends(filters)]


@app.get("/api/status")
def get_status(con: DB) -> dict[str, Any]:
    assert state is not None
    counts = {t: con.execute(f"SELECT count(*) FROM {t}").fetchone()[0]
              for t in ("source_files", "sessions", "api_calls", "tool_calls", "subagent_runs")}
    return {
        "roots": [str(r) for r in unique_roots(state.settings.roots)],
        "db_path": str(state.settings.db_path),
        "last_ingest": state.last.as_dict() if state.last else None,
        "last_ingest_at": state.last_at,
        "poll_seconds": state.settings.poll_seconds,
        "counts": counts,
    }


@app.post("/api/ingest")
def post_ingest() -> dict[str, Any]:
    assert state is not None
    return state.run_ingest().as_dict()


@app.get("/api/filters")
def get_filters(con: DB) -> dict[str, Any]:
    return overview.filter_options(con)


@app.get("/api/overview")
def get_overview(con: DB, f: F) -> dict[str, Any]:
    return overview.overview(con, f)


@app.get("/api/sessions")
def get_sessions(
    con: DB, f: F, sort: str = "started_at", desc: bool = True,
    limit: Annotated[int, Query(ge=1, le=2000)] = 500,
) -> list[dict[str, Any]]:
    return sessions.list_sessions(con, f, sort, desc, limit)


@app.get("/api/sessions/{session_id}")
def get_session(con: DB, session_id: str) -> dict[str, Any]:
    detail = sessions.session_detail(con, session_id)
    if detail is None:
        raise HTTPException(404, "session not found")
    return detail


@app.get("/api/tools")
def get_tools(con: DB, f: F) -> dict[str, Any]:
    return tools.tool_stats(con, f)


@app.get("/api/tool-calls/{tool_use_id}/raw")
def get_tool_raw(con: DB, tool_use_id: str) -> dict[str, Any]:
    raw = tools.tool_raw(con, tool_use_id)
    if raw is None:
        raise HTTPException(404, "tool result not found")
    return raw


@app.get("/api/agents")
def get_agents(con: DB, f: F) -> dict[str, Any]:
    return agents.agent_stats(con, f)


if _DIST.is_dir():
    app.mount("/assets", StaticFiles(directory=_DIST / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str) -> FileResponse:
        file = (_DIST / path).resolve()
        if path and file.is_file() and file.is_relative_to(_DIST):
            return FileResponse(file)
        return FileResponse(_DIST / "index.html")


def run() -> None:
    import os

    import uvicorn

    uvicorn.run("token_analyzer.api.main:app", host=os.environ.get("HOST", "127.0.0.1"),
                port=int(os.environ.get("PORT", "8000")))
