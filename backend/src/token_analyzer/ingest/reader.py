from __future__ import annotations

from pathlib import Path


def read_complete_lines(path: Path, offset: int) -> tuple[list[tuple[int, int, bytes]], int]:
    """offset 이후의 '완결된' 줄만 돌려준다.

    반환: ([(줄 시작 offset, 줄 길이(개행 포함), 줄 바이트)], 새 offset)
    마지막 줄이 개행으로 끝나지 않으면(아직 쓰는 중) 그 줄은 다음 수집으로 미룬다.
    """
    with open(path, "rb") as fh:
        fh.seek(offset)
        data = fh.read()
    end = data.rfind(b"\n")
    if end < 0:
        return [], offset
    lines: list[tuple[int, int, bytes]] = []
    pos = 0
    limit = end + 1
    while pos < limit:
        nl = data.index(b"\n", pos)
        if nl > pos:
            lines.append((offset + pos, nl + 1 - pos, data[pos:nl]))
        pos = nl + 1
    return lines, offset + limit


def read_span(path: Path, offset: int, length: int) -> bytes:
    """원문 포인터로 한 줄만 읽는다 (lazy load)."""
    with open(path, "rb") as fh:
        fh.seek(offset)
        return fh.read(length)
