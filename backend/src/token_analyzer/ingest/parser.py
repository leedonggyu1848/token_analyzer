"""JSONL 레코드에서 필요한 값만 뽑아내는 순수 함수 모음.

로그 형식은 Claude Code 버전마다 달라질 수 있으므로 모든 접근은 관대하게(get + 기본값) 한다.
Rust 등으로 교체할 때의 경계가 이 모듈이다.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any

import orjson

# 이미지 1장의 토큰 수는 해상도에 따라 다르지만 로그에서 알 수 없으므로 상한 근사치를 쓴다.
IMAGE_TOKEN_ESTIMATE = 1600
PREVIEW_CHARS = 300
TARGET_CHARS = 160


def loads(line: bytes) -> dict[str, Any] | None:
    try:
        rec = orjson.loads(line)
    except orjson.JSONDecodeError:
        return None
    return rec if isinstance(rec, dict) else None


def parse_ts(value: Any) -> datetime | None:
    """ISO8601(UTC) → 로컬 시간대 naive datetime."""
    if not isinstance(value, str):
        return None
    try:
        return datetime.fromisoformat(value).astimezone().replace(tzinfo=None)
    except ValueError:
        return None


def ms_to_local(ms: Any) -> datetime | None:
    if not isinstance(ms, (int, float)):
        return None
    return datetime.fromtimestamp(ms / 1000)


def estimate_tokens(text: str) -> int:
    """문자 수 기반 토큰 추정. ASCII 는 약 4자당 1토큰, 그 외(한글 등)는 약 1자당 1토큰."""
    chars = len(text)
    if chars == 0:
        return 0
    extra = len(text.encode()) - chars  # 멀티바이트 문자가 만든 추가 바이트
    non_ascii = extra // 2  # 3바이트 문자(한글/CJK) 기준 근사
    return (chars - non_ascii + 3) // 4 + non_ascii


def tool_result_stats(content: Any) -> tuple[int, int, int, str]:
    """tool_result.content → (바이트 수, 추정 토큰, 이미지 수, 미리보기)"""
    if isinstance(content, str):
        return len(content.encode()), estimate_tokens(content), 0, content[:PREVIEW_CHARS]
    if not isinstance(content, list):
        return 0, 0, 0, ""
    size = tokens = images = 0
    preview: list[str] = []
    for block in content:
        if not isinstance(block, dict):
            continue
        kind = block.get("type")
        if kind == "text":
            text = block.get("text") or ""
            size += len(text.encode())
            tokens += estimate_tokens(text)
            if sum(len(p) for p in preview) < PREVIEW_CHARS:
                preview.append(text)
        elif kind == "image":
            images += 1
            data = (block.get("source") or {}).get("data") or ""
            size += len(data)
            tokens += IMAGE_TOKEN_ESTIMATE
        else:
            raw = orjson.dumps(block)
            size += len(raw)
            tokens += len(raw) // 4
    text = "\n".join(preview)[:PREVIEW_CHARS]
    if images and not text:
        text = f"[image x{images}]"
    return size, tokens, images, text


def mcp_server(tool_name: str) -> str | None:
    if tool_name.startswith("mcp__"):
        parts = tool_name.split("__")
        if len(parts) >= 3:
            return parts[1]
    return None


_TARGET_KEYS = {
    "Read": ("file_path",),
    "Edit": ("file_path",),
    "Write": ("file_path",),
    "MultiEdit": ("file_path",),
    "NotebookEdit": ("notebook_path",),
    "Bash": ("command",),
    "Grep": ("pattern", "path"),
    "Glob": ("pattern",),
    "WebFetch": ("url",),
    "WebSearch": ("query",),
    "Agent": ("subagent_type", "description"),
    "Task": ("subagent_type", "description"),
    "Skill": ("skill",),
    "ToolSearch": ("query",),
}


def tool_target(name: str, tool_input: Any) -> str | None:
    """도구 호출이 무엇을 대상으로 했는지 한 줄 요약 (파일 경로, 명령어 앞부분 등)."""
    if not isinstance(tool_input, dict):
        return None
    keys = _TARGET_KEYS.get(name)
    if keys:
        vals = [str(tool_input[k]) for k in keys if tool_input.get(k)]
        text = " · ".join(vals)
    else:
        first = next((v for v in tool_input.values() if isinstance(v, str) and v), None)
        text = first or ""
    text = " ".join(text.split())
    return text[:TARGET_CHARS] or None


def prompt_text(content: Any) -> str | None:
    """사용자 메시지가 '새 프롬프트'이면 그 텍스트를, tool_result 응답이면 None 을 돌려준다."""
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        texts: list[str] = []
        for block in content:
            if not isinstance(block, dict):
                continue
            if block.get("type") == "tool_result":
                return None
            if block.get("type") == "text":
                texts.append(block.get("text") or "")
        return "\n".join(texts)
    return None


def prompt_trigger(rec: dict[str, Any], text: str) -> str:
    """턴을 일으킨 주체: user(사람이 입력) / system(백그라운드 작업 알림 등) / command(로컬 슬래시 명령)."""
    origin = rec.get("origin")
    kind = origin.get("kind") if isinstance(origin, dict) else None
    head = text.lstrip()[:40]
    if rec.get("promptSource") == "system" or (kind and kind != "human") or head.startswith("<task-notification>"):
        return "system"
    if head.startswith(("<command-name>", "<local-command-")):
        return "command"
    return "user"


def project_name(cwd: str | None) -> str | None:
    if not cwd:
        return None
    return cwd.rstrip("/").rsplit("/", 1)[-1] or cwd
