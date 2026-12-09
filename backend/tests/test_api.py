"""실제 수집 결과 위에서 모든 엔드포인트가 응답하는지 확인하는 스모크 테스트."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from test_ingest import SID, assistant, prompt, tool_result, write


@pytest.fixture()
def client(tmp_path: Path, monkeypatch):
    root = tmp_path / "projects"
    log = root / "-work-demo" / f"{SID}.jsonl"
    write(log, [
        prompt("01", "read the file"),
        assistant("02", "m1", [{"type": "tool_use", "id": "t1", "name": "Read",
                                "input": {"file_path": "/work/demo/a.py"}}]),
        tool_result("04", "t1", "print('hi')\n" * 50),
        assistant("05", "m2", [{"type": "text", "text": "done"}]),
        {"type": "ai-title", "sessionId": SID, "aiTitle": "Demo session"},
        {"type": "cost-state", "sessionId": SID, "totalCostUSD": 0.5,
         "modelUsage": {"claude-test": {"inputTokens": 10, "costUSD": 0.5}}},
    ])
    monkeypatch.setenv("TOKEN_ANALYZER_ROOTS", str(root))
    monkeypatch.setenv("TOKEN_ANALYZER_DB", str(tmp_path / "t.duckdb"))
    monkeypatch.setenv("TOKEN_ANALYZER_POLL", "0")
    from token_analyzer.api.main import app

    with TestClient(app) as c:
        yield c


def test_endpoints(client: TestClient):
    assert client.get("/api/status").json()["counts"]["api_calls"] == 2
    assert client.get("/api/filters").json()["projects"][0]["project"] == "demo"

    ov = client.get("/api/overview", params={"project": "demo"}).json()
    assert ov["totals"]["api_calls"] == 2 and ov["totals"]["cost_usd"] == 0.5
    assert len(ov["daily"]) == 1

    sessions = client.get("/api/sessions", params={"sort": "total_tokens"}).json()
    assert sessions[0]["title"] == "Demo session" and sessions[0]["turns"] == 1

    detail = client.get(f"/api/sessions/{SID}").json()
    assert [t["name"] for t in detail["tools"]] == ["Read"]
    assert detail["top_calls"][0]["duration_ms"] == 2000
    assert len(detail["context"]) == 2

    tools = client.get("/api/tools").json()
    assert tools["by_tool"][0]["calls"] == 1

    raw = client.get("/api/tool-calls/t1/raw").json()
    assert raw["content"].startswith("print('hi')")

    assert client.get("/api/agents").json()["split"]["subagent_tokens"] == 0
    assert client.get("/api/sessions/nope").status_code == 404
    assert client.post("/api/ingest").json()["files_changed"] == 0
