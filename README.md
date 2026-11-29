# Token Analyzer

Claude Code가 로컬에 남기는 세션 로그(`~/.claude/projects/**/*.jsonl`)를 읽어 **토큰을 어디서 쓰는지**, **작업에 시간이 얼마나 걸리는지**를 보여 주는 로컬 웹 앱입니다.

- **개요**: 기간별 토큰(input / output / cache read / cache write)과 비용, 캐시 적중률, 모델별·프로젝트별 분포
- **세션**: 세션 목록 (턴, API 호출, 토큰, 도구, 서브에이전트, 비용)
- **세션 상세**: 컨텍스트 크기 추이, 도구 실행 타임라인(서브에이전트 포함), 도구별 결과 토큰, 가장 큰 도구 결과(원문 보기), 턴별 소요 시간
- **도구**: 도구·MCP 서버별 호출 수, 결과 토큰(추정), p50/p90 소요 시간, 오류율, 가장 크거나 느린 호출
- **에이전트**: 서브에이전트 유형별 토큰·소요 시간, 메인 세션 대비 비율, 실행 목록

## 실행

필요한 것: [uv](https://docs.astral.sh/uv/), Node.js 20+

```bash
# 1) 프론트엔드 빌드 (한 번만, 또는 프론트를 고친 뒤)
cd frontend && npm install && npm run build && cd ..

# 2) 서버 실행 → http://127.0.0.1:8000
cd backend && uv run token-analyzer
```

서버는 시작할 때 로그를 수집하고, 이후 30초마다 바뀐 파일만 다시 읽습니다. 화면 오른쪽 위의 **지금 수집** 버튼으로 바로 수집할 수도 있습니다.

### 개발 모드

```bash
cd backend && uv run token-analyzer          # API :8000
cd frontend && npm run dev                   # Vite :5173, /api 는 :8000 으로 프록시
```

### 수집만 실행 / 테스트

```bash
cd backend
uv run token-analyzer-ingest   # 수집하고 테이블별 행 수를 출력
uv run pytest
```

## 설정 (환경 변수)

| 변수 | 기본값 | 설명 |
|---|---|---|
| `TOKEN_ANALYZER_ROOTS` | `~/.claude/projects` 와 `$CLAUDE_CONFIG_DIR/projects` | 읽을 로그 폴더. `:` 로 여러 개 |
| `TOKEN_ANALYZER_DB` | `data/analyzer.duckdb` | 수집 결과 DB. 지워도 다음 실행 때 다시 만들어집니다 |
| `TOKEN_ANALYZER_POLL` | `30` | 증분 수집 주기(초). `0` 이면 끔 |
| `HOST` / `PORT` | `127.0.0.1` / `8000` | 서버 주소 |

## 숫자를 읽는 법

- **토큰**은 대화 기록에 남은 API 응답의 `usage` 를 응답(`message.id`) 단위로 합칩니다. 같은 응답이 블록마다 여러 줄로 기록되므로 중복을 제거합니다.
- **비용**은 로그의 `cost-state` 기록(세션 누적값)을 그대로 씁니다. 그래서 일별 비용은 세션 시작일에 몰아서 배정되고, `cost-state` 가 없는 세션은 비용에서 빠집니다.
- **도구 결과 토큰**은 결과 문자 수로 추정한 값입니다(ASCII 약 4자 = 1토큰, 한글 등 약 1자 = 1토큰, 이미지 1장 = 1,600토큰).
- **턴**은 프롬프트 하나입니다. 백그라운드 작업 완료 알림(`<task-notification>`)이 시작한 턴은 '자동 알림'으로 따로 셉니다.
- 이 머신의 로그로 검증한 결과, 집계한 토큰은 `cost-state` 의 모델별 토큰과 세션×모델 100쌍 중 81쌍에서 정확히 일치했고 전체로는 99.3% 일치했습니다. 차이는 대화 기록에 남지 않는 내부 호출과 진행 중인 세션 때문입니다.

설계와 자료구조는 [docs/DESIGN.md](docs/DESIGN.md) 를 참고하세요.
