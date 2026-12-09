"""로그 루트를 훑어 변경된 파일만 골라낸다. 비용은 파일 수만큼의 stat 뿐이다."""

from __future__ import annotations

import os
import re
from dataclasses import dataclass
from pathlib import Path

_AGENT_FILE = re.compile(r"^agent-(?P<id>[A-Za-z0-9_-]+)\.jsonl$")


@dataclass(frozen=True)
class FoundFile:
    path: Path
    root: Path
    session_id: str
    agent_id: str | None
    inode: int
    size: int
    mtime_ns: int


def scan(roots: list[Path]) -> list[FoundFile]:
    """<root>/<project>/<session>.jsonl 과 <root>/<project>/<session>/subagents/agent-<id>.jsonl"""
    found: list[FoundFile] = []
    for root in roots:
        for project in _subdirs(root):
            with os.scandir(project) as it:
                for entry in it:
                    if entry.is_file() and entry.name.endswith(".jsonl"):
                        found.append(_mk(Path(entry.path), root, entry.name[:-6], None))
                    elif entry.is_dir():
                        sub = Path(entry.path) / "subagents"
                        if sub.is_dir():
                            for f in sub.iterdir():
                                m = _AGENT_FILE.match(f.name)
                                if m:
                                    found.append(_mk(f, root, entry.name, m["id"]))
    return found


def _subdirs(path: Path) -> list[Path]:
    try:
        return [Path(e.path) for e in os.scandir(path) if e.is_dir()]
    except OSError:
        return []


def _mk(path: Path, root: Path, session_id: str, agent_id: str | None) -> FoundFile:
    st = path.stat()
    return FoundFile(path, root, session_id, agent_id, st.st_ino, st.st_size, st.st_mtime_ns)
