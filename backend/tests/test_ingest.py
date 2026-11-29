"""수집 파이프라인의 핵심 불변식: 중복 제거, 증분 수집, 도구 짝짓기, 파일 재작성, 턴 상태."""

from __future__ import annotations

import os
from pathlib import Path

import orjson
import pytest

from token_analyzer.db.conn import connect
from token_analyzer.ingest.run import ingest

SID = "sess-1"


def rec(kind: str, ts: str, **extra) -> dict:
    return {"type": kind, "sessionId": SID, "timestamp": f"2026-11-01T00:00:{ts}Z",
            "cwd": "/work/demo", **extra}


def assistant(ts: str, mid: str, blocks: list[dict], out: int = 10, agent: str | None = None) -> dict:
    usage = {"input_tokens": 5, "output_tokens": out, "cache_read_input_tokens": 100,
             "cache_creation_input_tokens": 20,
             "cache_creation": {"ephemeral_5m_input_tokens": 0, "ephemeral_1h_input_tokens": 20}}
    extra = {"agentId": agent, "isSidechain": True} if agent else {}
    return rec("assistant", ts, message={"id": mid, "model": "claude-test", "content": blocks,
                                         "usage": usage}, **extra)


def prompt(ts: str, text: str) -> dict:
    return rec("user", ts, message={"role": "user", "content": text})


def tool_result(ts: str, tuid: str, text: str, **extra) -> dict:
    return rec("user", ts, message={"role": "user", "content": [
        {"type": "tool_result", "tool_use_id": tuid, "content": text}]}, **extra)


def write(path: Path, records: list[dict], mode: str = "ab", tail: bytes = b"") -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, mode) as fh:
        for r in records:
            fh.write(orjson.dumps(r) + b"\n")
        fh.write(tail)


@pytest.fixture()
def env(tmp_path: Path):
    root = tmp_path / "projects"
    log = root / "-work-demo" / f"{SID}.jsonl"
    con = connect(":memory:")
    return root, log, con


def one(con, sql: str, *params):
    return con.execute(sql, list(params)).fetchone()


def test_assistant_lines_are_deduplicated_by_message_id(env):
    root, log, con = env
    write(log, [
        prompt("01", "hello"),
        assistant("02", "m1", [{"type": "thinking", "thinking": "..."}], out=3),
        assistant("03", "m1", [{"type": "text", "text": "hi"}], out=10),
    ])
    ingest(con, [root])
    assert one(con, "SELECT count(*) FROM api_calls")[0] == 1
    row = one(con, "SELECT output_tokens, thinking_blocks, text_blocks, cache_write_1h, turn_idx "
                   "FROM api_calls")
    assert row == (10, 1, 1, 20, 1)


def test_incremental_ingest_pairs_tool_use_and_result_across_batches(env):
    root, log, con = env
    write(log, [
        prompt("01", "list files"),
        assistant("02", "m1", [{"type": "tool_use", "id": "t1", "name": "Bash",
                                "input": {"command": "ls -la"}}]),
    ])
    ingest(con, [root])
    assert one(con, "SELECT ended_at FROM tool_calls WHERE tool_use_id='t1'")[0] is None

    write(log, [tool_result("05", "t1", "a.txt\nb.txt"),
                assistant("06", "m2", [{"type": "text", "text": "done"}])])
    stats = ingest(con, [root])
    assert stats.files_changed == 1
    name, target, dur, size, turn = one(
        con, "SELECT name, target, epoch_ms(ended_at) - epoch_ms(started_at), result_bytes, "
             "turn_idx FROM tool_calls WHERE tool_use_id='t1'")
    assert (name, target, dur, size, turn) == ("Bash", "ls -la", 3000, 11, 1)
    # 원문 포인터로 결과 줄만 다시 읽을 수 있어야 한다
    off, length = one(con, "SELECT src_offset, src_len FROM tool_calls WHERE tool_use_id='t1'")
    with open(log, "rb") as fh:
        fh.seek(off)
        assert orjson.loads(fh.read(length))["message"]["content"][0]["tool_use_id"] == "t1"


def test_unfinished_last_line_is_left_for_next_ingest(env):
    root, log, con = env
    write(log, [prompt("01", "hi")], tail=b'{"type":"assistant","partial')
    ingest(con, [root])
    offset, size = one(con, 'SELECT "offset", size FROM source_files')
    assert offset < size
    assert one(con, "SELECT count(*) FROM api_calls")[0] == 0


def test_unchanged_files_are_skipped(env):
    root, log, con = env
    write(log, [prompt("01", "hi"), assistant("02", "m1", [{"type": "text", "text": "x"}])])
    ingest(con, [root])
    assert ingest(con, [root]).files_changed == 0


def test_rewritten_file_is_reingested_without_duplicates(env):
    root, log, con = env
    write(log, [prompt("01", "a"), assistant("02", "m1", [{"type": "text", "text": "x"}]),
                prompt("03", "b"), assistant("04", "m2", [{"type": "text", "text": "y"}])])
    ingest(con, [root])
    os.remove(log)  # 새 inode, 더 짧은 내용
    write(log, [prompt("01", "a"), assistant("02", "m1", [{"type": "text", "text": "x"}])])
    stats = ingest(con, [root])
    assert stats.files_reset == 1
    assert one(con, "SELECT count(*), sum(text_blocks) FROM api_calls") == (1, 1)
    assert one(con, "SELECT count(*) FROM turns")[0] == 1


def test_turn_index_continues_across_incremental_batches(env):
    root, log, con = env
    write(log, [prompt("01", "first"), assistant("02", "m1", [{"type": "text", "text": "x"}])])
    ingest(con, [root])
    write(log, [prompt("10", "second"), assistant("11", "m2", [{"type": "text", "text": "y"}])])
    ingest(con, [root])
    assert con.execute("SELECT message_id, turn_idx FROM api_calls ORDER BY ts").fetchall() == [
        ("m1", 1), ("m2", 2)]
    assert one(con, "SELECT prompt_preview FROM turns WHERE turn_idx=2")[0] == "second"


def test_cost_state_keeps_the_largest_cumulative_record(env):
    root, log, con = env

    def cost(v: float) -> dict:
        return {"type": "cost-state", "sessionId": SID, "totalCostUSD": v, "totalDuration": int(v * 1000),
                "modelUsage": {"claude-test": {"inputTokens": int(v * 10), "costUSD": v}}}

    write(log, [prompt("01", "hi"), cost(1.5), cost(4.0)])
    ingest(con, [root])
    write(log, [cost(2.0)])  # 더 작은 값이 나중에 와도 무시
    ingest(con, [root])
    assert one(con, "SELECT cost_usd, wall_ms FROM sessions") == (4.0, 4000)
    assert one(con, "SELECT input, cost_usd FROM session_model_usage") == (40, 4.0)


def test_subagent_file_is_linked_to_its_parent_session(env):
    root, log, con = env
    write(log, [
        prompt("01", "explore"),
        assistant("02", "m1", [{"type": "tool_use", "id": "t-agent", "name": "Agent",
                                "input": {"subagent_type": "Explore", "description": "find x"}}]),
        tool_result("30", "t-agent", "found",
                    toolUseResult={"agentId": "abc", "status": "completed", "agentType": "Explore",
                                   "totalTokens": 999, "totalDurationMs": 25000}),
    ])
    sub = log.parent / SID / "subagents" / "agent-abc.jsonl"
    write(sub, [assistant("05", "s1", [{"type": "text", "text": "sub"}], agent="abc")])
    sub.with_name("agent-abc.meta.json").write_bytes(
        orjson.dumps({"agentType": "Explore", "description": "find x"}))
    ingest(con, [root])

    assert one(con, "SELECT agent_type, description, status, reported_tokens, tool_use_id "
                    "FROM subagent_runs") == ("Explore", "find x", "completed", 999, "t-agent")
    assert one(con, "SELECT session_id, agent_id, turn_idx FROM api_calls WHERE message_id='s1'") == (
        SID, "abc", None)
    assert one(con, "SELECT count(*) FROM turns")[0] == 1  # 서브에이전트 프롬프트는 턴이 아니다


def test_turn_trigger_separates_user_prompts_from_system_notifications(env):
    root, log, con = env
    write(log, [
        prompt("01", "do the thing"),
        rec("user", "05", message={"role": "user", "content": "<task-notification>\n<task-id>x</task-id>"},
            promptSource="system", origin={"kind": "task-notification"}),
        prompt("09", "<command-name>/model</command-name>"),
    ])
    ingest(con, [root])
    assert con.execute("SELECT trigger FROM turns ORDER BY turn_idx").fetchall() == [
        ("user",), ("system",), ("command",)]


def test_schema_version_change_rebuilds_db(tmp_path):
    from token_analyzer.db import conn

    db = tmp_path / "x.duckdb"
    c = conn.connect(db)
    c.execute("INSERT INTO sessions (session_id) VALUES ('old')")
    c.execute("UPDATE meta SET value = '0' WHERE key = 'schema_version'")
    c.close()
    c = conn.connect(db)
    assert c.execute("SELECT count(*) FROM sessions").fetchone()[0] == 0
