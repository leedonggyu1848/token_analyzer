"""한 파일의 새 줄들을 테이블 행으로 조립한다.

배치 안에서는 PK 별 dict 로 먼저 병합해 두고(같은 키가 한 INSERT 에 두 번 들어가면 DuckDB 가
거부하므로), 배치 사이의 병합은 writer 의 ON CONFLICT 규칙이 맡는다. 덕분에 tool_use 와
tool_result 가 서로 다른 증분 배치에 나뉘어 와도 따로 대기 큐를 둘 필요가 없다.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any

from . import parser

AGENT_TOOL_NAMES = {"Agent", "Task"}

Row = dict[str, Any]


def _max(a: Any, b: Any) -> Any:
    if a is None:
        return b
    if b is None:
        return a
    return a if a >= b else b


def _min(a: Any, b: Any) -> Any:
    if a is None:
        return b
    if b is None:
        return a
    return a if a <= b else b


class FileBatch:
    def __init__(
        self,
        file_id: int,
        session_id: str,
        agent_id: str | None,
        turn_idx: int,
        agent_meta: dict[str, Any] | None = None,
    ) -> None:
        self.file_id = file_id
        self.file_session_id = session_id
        self.agent_id = agent_id
        self.turn_idx = turn_idx  # 파일 안에서 이어지는 상태 → 커서에 저장된다

        self.sessions: dict[str, Row] = {}
        self.turns: dict[tuple[str, int], Row] = {}
        self.api_calls: dict[str, Row] = {}
        self.tool_calls: dict[str, Row] = {}
        self.subagents: dict[str, Row] = {}
        self.model_usage: dict[tuple[str, str], Row] = {}

        if agent_id:
            row = self._subagent(agent_id, session_id)
            if agent_meta:
                row["agent_type"] = agent_meta.get("agentType")
                row["description"] = agent_meta.get("description")

    # ── 행 생성/조회 ────────────────────────────────────────────────
    def _session(self, sid: str) -> Row:
        row = self.sessions.get(sid)
        if row is None:
            row = self.sessions[sid] = {"session_id": sid}
        return row

    def _subagent(self, aid: str, sid: str | None) -> Row:
        row = self.subagents.get(aid)
        if row is None:
            row = self.subagents[aid] = {"agent_id": aid, "session_id": sid}
        return row

    def _tool(self, tuid: str) -> Row:
        row = self.tool_calls.get(tuid)
        if row is None:
            row = self.tool_calls[tuid] = {"tool_use_id": tuid, "file_id": self.file_id}
        return row

    def _touch_turn_end(self, sid: str, ts: datetime | None) -> None:
        if self.agent_id or self.turn_idx == 0 or ts is None:
            return
        key = (sid, self.turn_idx)
        row = self.turns.get(key)
        if row is None:
            row = self.turns[key] = {"session_id": sid, "turn_idx": self.turn_idx, "file_id": self.file_id}
        row["ended_at"] = _max(row.get("ended_at"), ts)

    # ── 메인 진입점 ────────────────────────────────────────────────
    def feed(self, offset: int, length: int, rec: dict[str, Any]) -> None:
        kind = rec.get("type")
        sid = rec.get("sessionId") or self.file_session_id
        ts = parser.parse_ts(rec.get("timestamp"))

        if ts is not None and kind in ("user", "assistant", "system"):
            s = self._session(sid)
            s["started_at"] = _min(s.get("started_at"), ts)
            s["ended_at"] = _max(s.get("ended_at"), ts)
            if not self.agent_id:
                for src, dst in (("cwd", "cwd"), ("gitBranch", "git_branch"),
                                 ("version", "version"), ("entrypoint", "entrypoint")):
                    if rec.get(src):
                        s[dst] = rec[src]
            if self.agent_id:
                sa = self._subagent(self.agent_id, sid)
                sa["started_at"] = _min(sa.get("started_at"), ts)
                sa["ended_at"] = _max(sa.get("ended_at"), ts)

        if kind == "assistant":
            self._assistant(rec, sid, ts)
        elif kind == "user":
            self._user(offset, length, rec, sid, ts)
        elif kind == "ai-title" and rec.get("aiTitle"):
            self._session(sid)["title"] = rec["aiTitle"]
        elif kind == "cost-state":
            self._cost_state(rec, sid)

    # ── 레코드 종류별 처리 ──────────────────────────────────────────
    def _assistant(self, rec: dict[str, Any], sid: str, ts: datetime | None) -> None:
        msg = rec.get("message")
        if not isinstance(msg, dict) or rec.get("isApiErrorMessage"):
            return
        model = msg.get("model")
        if model == "<synthetic>":
            return
        mid = msg.get("id") or rec.get("requestId") or rec.get("uuid")
        if not mid:
            return

        row = self.api_calls.get(mid)
        if row is None:
            row = self.api_calls[mid] = {
                "message_id": mid, "session_id": sid, "agent_id": self.agent_id,
                "turn_idx": None if self.agent_id else self.turn_idx or None,
                "model": model, "file_id": self.file_id,
                "thinking_blocks": 0, "text_blocks": 0, "tool_use_blocks": 0,
            }
        row["ts"] = _min(row.get("ts"), ts)
        row["ts_end"] = _max(row.get("ts_end"), ts)

        usage = msg.get("usage")
        if isinstance(usage, dict):
            cc = usage.get("cache_creation") or {}
            vals = {
                "input_tokens": usage.get("input_tokens"),
                "output_tokens": usage.get("output_tokens"),
                "cache_read": usage.get("cache_read_input_tokens"),
                "cache_write": usage.get("cache_creation_input_tokens"),
                "cache_write_5m": cc.get("ephemeral_5m_input_tokens"),
                "cache_write_1h": cc.get("ephemeral_1h_input_tokens"),
            }
            # 같은 응답의 줄마다 usage 가 반복되며, 스트리밍 중간값일 수 있으므로 최댓값을 취한다.
            for k, v in vals.items():
                if isinstance(v, int):
                    row[k] = _max(row.get(k), v)

        for block in msg.get("content") or []:
            if not isinstance(block, dict):
                continue
            btype = block.get("type")
            if btype == "thinking" or btype == "redacted_thinking":
                row["thinking_blocks"] += 1
            elif btype == "text":
                row["text_blocks"] += 1
            elif btype == "tool_use":
                row["tool_use_blocks"] += 1
                self._tool_use(block, mid, sid, ts)

        self._touch_turn_end(sid, ts)

    def _tool_use(self, block: dict[str, Any], mid: str, sid: str, ts: datetime | None) -> None:
        tuid = block.get("id")
        if not tuid:
            return
        name = block.get("name") or "?"
        tool_input = block.get("input")
        t = self._tool(tuid)
        t.update(
            session_id=sid, agent_id=self.agent_id,
            turn_idx=None if self.agent_id else self.turn_idx or None,
            message_id=mid, name=name, mcp_server=parser.mcp_server(name),
            target=parser.tool_target(name, tool_input),
        )
        t["started_at"] = _min(t.get("started_at"), ts)
        if name in AGENT_TOOL_NAMES and isinstance(tool_input, dict):
            # 에이전트 id 는 결과에서야 알 수 있으므로 여기서는 기록만 해 둔다.
            t["_agent_type"] = tool_input.get("subagent_type")
            t["_agent_desc"] = tool_input.get("description")

    def _user(self, offset: int, length: int, rec: dict[str, Any], sid: str, ts: datetime | None) -> None:
        msg = rec.get("message")
        if not isinstance(msg, dict):
            return
        content = msg.get("content")

        if isinstance(content, list) and any(
            isinstance(b, dict) and b.get("type") == "tool_result" for b in content
        ):
            for block in content:
                if isinstance(block, dict) and block.get("type") == "tool_result":
                    self._tool_result(block, rec, sid, ts, offset, length)
            self._touch_turn_end(sid, ts)
            return

        # 새 프롬프트 = 새 턴 (메인 세션 파일만)
        if self.agent_id or rec.get("isMeta") or rec.get("isCompactSummary"):
            return
        text = parser.prompt_text(content)
        if text is None:
            return
        self.turn_idx += 1
        self.turns[(sid, self.turn_idx)] = {
            "session_id": sid, "turn_idx": self.turn_idx, "file_id": self.file_id,
            "started_at": ts, "ended_at": ts,
            "trigger": parser.prompt_trigger(rec, text),
            "prompt_preview": " ".join(text.split())[: parser.PREVIEW_CHARS],
        }

    def _tool_result(
        self, block: dict[str, Any], rec: dict[str, Any], sid: str,
        ts: datetime | None, offset: int, length: int,
    ) -> None:
        tuid = block.get("tool_use_id")
        if not tuid:
            return
        size, tokens, images, preview = parser.tool_result_stats(block.get("content"))
        t = self._tool(tuid)
        t.setdefault("session_id", sid)
        t["ended_at"] = _max(t.get("ended_at"), ts)
        t["result_bytes"] = size
        t["est_tokens"] = tokens
        t["image_count"] = images
        t["is_error"] = bool(block.get("is_error"))
        t["result_preview"] = preview
        t["src_offset"] = offset
        t["src_len"] = length

        result = rec.get("toolUseResult")
        if isinstance(result, dict) and result.get("agentId"):
            sa = self._subagent(result["agentId"], sid)
            sa["tool_use_id"] = tuid
            sa["status"] = result.get("status")
            sa["agent_type"] = result.get("agentType") or t.get("_agent_type")
            sa["description"] = result.get("description") or t.get("_agent_desc")
            sa["reported_ms"] = result.get("totalDurationMs")
            sa["reported_tokens"] = result.get("totalTokens")
            sa["reported_tools"] = result.get("totalToolUseCount")

    def _cost_state(self, rec: dict[str, Any], sid: str) -> None:
        # cost-state 는 세션 동안 여러 번 기록되는 누적값 → 비용이 가장 큰 기록을 채택
        cost = rec.get("totalCostUSD")
        if not isinstance(cost, (int, float)):
            return
        s = self._session(sid)
        if s.get("cost_usd") is not None and s["cost_usd"] > cost:
            return
        s.update(
            cost_usd=float(cost),
            api_ms=rec.get("totalAPIDuration"),
            api_ms_no_retry=rec.get("totalAPIDurationWithoutRetries"),
            tool_ms=rec.get("totalToolDuration"),
            wall_ms=rec.get("totalDuration"),
            lines_added=rec.get("totalLinesAdded"),
            lines_removed=rec.get("totalLinesRemoved"),
        )
        usage = rec.get("modelUsage")
        if isinstance(usage, dict):
            for model, u in usage.items():
                if not isinstance(u, dict):
                    continue
                self.model_usage[(sid, model)] = {
                    "session_id": sid, "model": model,
                    "input": u.get("inputTokens"), "output": u.get("outputTokens"),
                    "cache_read": u.get("cacheReadInputTokens"),
                    "cache_write": u.get("cacheCreationInputTokens"),
                    "cost_usd": u.get("costUSD"),
                }

    # ── writer 로 넘길 행 ───────────────────────────────────────────
    def rows(self) -> dict[str, list[Row]]:
        for s in self.sessions.values():
            if s.get("cwd"):
                s["project"] = parser.project_name(s["cwd"])
        tools = [{k: v for k, v in t.items() if not k.startswith("_")} for t in self.tool_calls.values()]
        return {
            "sessions": list(self.sessions.values()),
            "turns": list(self.turns.values()),
            "api_calls": list(self.api_calls.values()),
            "tool_calls": tools,
            "subagent_runs": list(self.subagents.values()),
            "session_model_usage": list(self.model_usage.values()),
        }
