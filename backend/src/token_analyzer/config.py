"""런타임 설정. 모든 값은 환경 변수로 덮어쓸 수 있다."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

_REPO_ROOT = Path(__file__).resolve().parents[3]


def _default_roots() -> list[Path]:
    roots = [Path.home() / ".claude" / "projects"]
    config_dir = os.environ.get("CLAUDE_CONFIG_DIR")
    if config_dir:
        roots.append(Path(config_dir).expanduser() / "projects")
    return roots


def _env_roots() -> list[Path] | None:
    raw = os.environ.get("TOKEN_ANALYZER_ROOTS")
    if not raw:
        return None
    return [Path(p).expanduser() for p in raw.split(os.pathsep) if p]


@dataclass(frozen=True)
class Settings:
    # Claude Code의 projects 폴더 목록. TOKEN_ANALYZER_ROOTS=경로1:경로2 로 지정.
    roots: list[Path] = field(default_factory=lambda: _env_roots() or _default_roots())
    db_path: Path = field(
        default_factory=lambda: Path(
            os.environ.get("TOKEN_ANALYZER_DB", _REPO_ROOT / "data" / "analyzer.duckdb")
        )
    )
    # 백그라운드 증분 수집 주기(초). 0이면 끔.
    poll_seconds: int = field(
        default_factory=lambda: int(os.environ.get("TOKEN_ANALYZER_POLL", "30"))
    )


def unique_roots(roots: list[Path]) -> list[Path]:
    """같은 폴더가 두 번 지정돼도 한 번만 스캔한다."""
    seen: set[Path] = set()
    out: list[Path] = []
    for r in roots:
        try:
            key = r.resolve()
        except OSError:
            continue
        if key not in seen and r.is_dir():
            seen.add(key)
            out.append(r)
    return out
