# Token Analyzer — MVP 설계

Claude Code 로컬 세션 로그(`*.jsonl`)를 읽어 토큰 사용처와 작업 시간을 분석하는 로컬 웹 앱.

## 0. 실측 데이터 특성 (2026-11-29, 이 머신 기준)

| 항목 | 값 | 설계에 주는 의미 |
|---|---|---|
| 로그 루트 | `~/.claude/projects`, `~/.config/orca/claude-profiles/*/home/projects` | 루트가 여러 개 → 설정에서 루트 목록을 받는다 |
| 파일 수 | 213개 (서브에이전트 92개) | 파일 단위 처리, 파일 단위 커서 |
| 총 용량 / 줄 수 | 408MB / 약 73k줄 | 전체 파싱 = stdlib json 약 2초 → 파싱은 병목 아님 |
| 최대 / 중앙값 파일 | 21MB / 0.6MB | 파일 하나를 통째로 메모리에 올리지 않고 줄 단위 스트리밍 |
| assistant 줄 / 고유 `message.id` | 14,285 / 7,452 | **약 2배 중복** → message.id 기준 dedupe 필수 |
| tool_result 크기 | p50 790B, p99 358KB, max 673KB | 꼬리가 무거움 → 원문은 DB에 넣지 않고 크기와 위치만 저장 |
| 용량 구성 | user(tool_result) 154MB, attachment 108MB, api-request-blob 52MB | 분석에 필요한 건 일부 필드뿐 → 추출해서 저장 |

결론: 쿼리 대상은 수만 행 규모이고, 비용이 드는 곳은 **원본 재파싱**과 **중복/조인 처리**다.

## 1. 핵심 자료구조

### 1.1 파일 커서 (증분 수집) — `source_files`
```
path (PK) → { inode, size, mtime_ns, offset, file_id, session_id, agent_id, turn_idx, last_ts }
```
- 세션 로그는 append-only다. `offset` 뒤의 새 바이트만 읽는다.
- 스캔할 때는 `os.scandir` + `stat`만 한다. `(inode, size, mtime)`가 같으면 건너뛴다. 변경 감지 비용은 O(파일 수)다.
- 마지막 줄이 `\n`으로 끝나지 않으면(쓰는 중) `offset`을 그 줄 앞에서 멈춘다.
- `inode`가 바뀌었거나 `size < offset`이면 파일이 새로 써진 것이다. `file_id` 기준으로 해당 행을 삭제하고 처음부터 다시 파싱한다.
- 턴 번호(`turn_idx`)처럼 파일 안에서 이어지는 상태도 커서에 함께 저장한다. 그래야 증분 파싱이 중간부터 재개된다.

### 1.2 Upsert 가능한 PK 테이블 — 메모리 상태 없이 중복과 조인 해결
- **API 호출 dedupe**: `api_calls.message_id`가 PK다. 같은 응답이 블록마다 여러 줄로 기록되므로 `ON CONFLICT DO UPDATE`로 병합한다. 토큰은 `greatest()`로, 블록 수는 합산한다.
  수집 중에는 `dict[PK → row]`로 먼저 합치고 수집이 끝날 때 한 번만 upsert한다(1.6). 한 INSERT 안에 같은 키가 두 번 들어가면 DuckDB 가 거부하기 때문이기도 하다.
- **도구 호출 짝짓기**: `tool_calls.tool_use_id`가 PK다. `tool_use`를 만나면 시작 컬럼을, `tool_result`를 만나면 종료 컬럼을 각각 upsert한다.
  → 둘이 다른 증분 배치에 나뉘어 와도 따로 대기 큐(pending map)를 둘 필요가 없다. 소요 시간은 `ended_at - started_at`이다.
- **서브에이전트**: `subagent_runs.agent_id`가 PK다. 메인 세션의 Agent `toolUseResult`(`totalTokens`, `totalDurationMs`, ...)와 `subagents/*.jsonl`, `*.meta.json` 세 곳에서 온 정보를 같은 행에 병합한다.

### 1.3 원문 포인터 (lazy load)
- tool_result와 메시지 본문은 DB에 넣지 않는다. 대신 `(file_id, byte_offset, byte_len)`과 앞부분 300자 미리보기만 저장한다.
- 상세 뷰가 원문을 요청하면 `seek(offset).read(len)`로 해당 줄만 읽는다. DB는 수십 MB 이하로 유지된다.

### 1.4 턴 분할 — 선형 스캔 상태 머신
- 사용자 메시지 중 `tool_result`가 아닌 실제 프롬프트가 나오면 `turn_idx += 1`이다.
- 턴마다 `trigger`를 붙인다. 백그라운드 작업 완료 알림(`promptSource: system`, `origin.kind: task-notification`)도 모델 응답을 일으키므로 턴이지만 `system`으로, 로컬 슬래시 명령은 `command`로 구분한다. 실측에서 이런 자동 턴이 전체 턴의 약 30%였다.
- 모든 api_call과 tool_call에 `turn_idx`를 붙인다. 턴 단위 집계는 단순 GROUP BY가 된다.
- `parentUuid` 트리는 MVP에서 쓰지 않는다. sidechain 구분은 `isSidechain`과 서브에이전트 파일로 충분하다.

### 1.5 컬럼 저장 + 정렬 키 (분석 쿼리)
- DuckDB 컬럼 저장을 쓴다. 문자열 차원(model, tool name, project)은 dictionary 압축이 자동으로 걸린다.
- 정렬 삽입이나 인덱스 튜닝은 하지 않았다. 현재 규모(수만 행)에서는 전체 스캔으로도 API 응답이 50ms 이내다.
- Top-N(비싼 도구 호출)은 `ORDER BY ... LIMIT`로 처리한다. DuckDB가 내부적으로 heap top-k를 쓴다.
- 파생 지표는 수집할 때 미리 계산해 둔다.
  - `cache_write` 합계와 5m/1h 분리값 (`context_tokens = input + cache_read + cache_write`는 쿼리에서 계산)
  - `est_tokens`: 결과 문자 수 기반 추정(ASCII 약 4자 = 1토큰, 한글 등 약 1자 = 1토큰, 이미지 1장 = 1,600토큰)
  - `mcp_server` (`mcp__<server>__<tool>`에서 추출), `target` (Read/Edit의 file_path, Bash 명령 앞부분)
- **Rollup 테이블은 MVP에서 만들지 않는다.** 원본 행이 수만 개 수준이라 GROUP BY도 ms 단위다. 100만 행을 넘으면 `daily_rollup(date, project, model)`을 추가한다.

### 1.6 배치 쓰기 — 수집 1회 = 테이블당 INSERT 1문장
- 파일마다 만든 행은 writer 의 `dict[PK → row]` 에 DB 와 **같은 병합 규칙**(least / greatest / sum / coalesce / 비용 묶음)으로 먼저 합친다.
- 수집이 끝나면 테이블마다 pyarrow Table 하나로 `INSERT ... SELECT FROM arrow ON CONFLICT DO UPDATE` 를 한 번 실행한다.
- 처음에는 파일마다 upsert 했는데(약 900문장) DuckDB upsert 의 문장당 고정 비용(약 8ms) 때문에 전체 수집 10.3초 중 7.2초가 쓰기였다. 수집 1회 단위로 묶은 뒤 **2.3초**가 됐다.
- writer 는 한 프로세스에 하나다(DuckDB 단일 writer). API 요청은 요청마다 별도 커서로 읽는다.

### 1.7 스키마 버전
- DB 는 로그에서 언제든 다시 만들 수 있는 캐시다. `meta.schema_version` 이 코드와 다르면 테이블을 지우고 처음부터 다시 수집한다(마이그레이션 없음).

## 2. 스키마

전체 정의는 [`backend/src/token_analyzer/db/schema.sql`](../backend/src/token_analyzer/db/schema.sql). 테이블과 키만 요약한다.

| 테이블 | PK | 내용 |
|---|---|---|
| `source_files` | `file_id` (path UNIQUE) | 파일 커서: inode, size, mtime, offset, turn_idx |
| `sessions` | `session_id` | cwd/프로젝트, 브랜치, 제목, 시작·끝 시각, `cost-state` 값(비용, API/도구 시간, 변경 줄 수) |
| `turns` | `(session_id, turn_idx)` | 시작·끝 시각, `trigger`(user / system / command), 프롬프트 미리보기 |
| `api_calls` | `message_id` | 응답 1건: 모델, 토큰 4종(+ cache write 5m/1h), 블록 수, 메인/서브에이전트 |
| `tool_calls` | `tool_use_id` | 도구 이름, MCP 서버, 대상, 시작·끝 시각, 결과 크기·추정 토큰·오류, 원문 포인터 |
| `subagent_runs` | `agent_id` | 유형, 설명, 상태, 시작·끝 시각, Agent 도구가 보고한 값 |
| `session_model_usage` | `(session_id, model)` | `cost-state.modelUsage` (비용의 기준값) |

비용: 로그의 `cost-state.totalCostUSD` 와 `modelUsage[].costUSD` 를 기준값으로 쓴다. `cost-state` 는 세션 동안 여러 번 기록되는 누적값이므로 가장 큰 기록을 채택한다. API 호출 단위 비용은 다루지 않는다(가격표가 필요해서).

## 3. MVP 범위

| 화면 | 기능 | 쓰는 테이블 |
|---|---|---|
| Overview | 기간별 토큰(4종)과 비용, 모델별/프로젝트별 분포, 캐시 적중률 | api_calls, sessions, session_model_usage |
| Sessions | 세션 목록(제목, 프로젝트, 토큰, 비용, 시간, 턴 수), 필터와 정렬 | sessions + 집계 |
| Session Detail | 컨텍스트 크기 추이, 시간 분해(API, 도구, 유휴), 타임라인(도구와 에이전트 간트), 도구별 토큰 기여도, 비싼 호출 Top 10 | api_calls, tool_calls, subagent_runs, turns |
| Tools | 도구/MCP 서버별 호출 수, 결과 크기(추정 토큰), 평균/p90 시간, 실패율, Top N | tool_calls |
| Agents | 에이전트 유형별 호출 수, 평균 토큰과 시간, 메인 대비 비율 | subagent_runs, api_calls |

공통 필터: 기간, 프로젝트, 모델. 수집은 앱 시작 시 한 번, 그다음은 `POST /api/ingest` 또는 30초 폴링(증분이라 저렴함).

**MVP 제외 (2단계)**: 실시간 watch와 SSE, 대화 재생 뷰어(원문 포인터는 MVP에서 이미 저장해 둠), 파일별 읽기 분석, 세션 비교, 비효율 알림, 내보내기, API 호출 단위 비용.

## 4. 스택

| 영역 | 선택 | 이유 |
|---|---|---|
| 백엔드 | Python 3.12 + FastAPI + uv | 빠른 개발, 데이터 처리 생태계 |
| JSON 파싱 | orjson | stdlib보다 수 배 빠름, bytes를 바로 입력 |
| 저장소 | DuckDB (파일 하나, `data/analyzer.duckdb`) | 임베디드, 컬럼 저장, 윈도 함수와 percentile, Arrow 연동 |
| 배치 변환 | pyarrow | DuckDB 일괄 INSERT |
| 프론트 | React + TypeScript + Vite | 표준 |
| 데이터 패칭 | TanStack Query | 필터별 캐싱, 재요청 관리 |
| 차트 | Apache ECharts (echarts-for-react) | 대량 포인트, 간트 형태 custom series |
| 테이블 | TanStack Table | 정렬과 필터 |
| 스타일 | Tailwind CSS | 빠른 레이아웃 |

## 5. 디렉터리 구조

```
token_analyzer/
├── backend/
│   ├── pyproject.toml
│   ├── src/token_analyzer/
│   │   ├── config.py            # 로그 루트, DB 경로
│   │   ├── db/
│   │   │   ├── schema.sql
│   │   │   └── conn.py          # DuckDB 연결(단일 writer)
│   │   ├── ingest/
│   │   │   ├── discover.py      # 루트 스캔 + stat 비교 → 변경 파일 목록
│   │   │   ├── reader.py        # offset부터 완전한 줄만 yield (offset, len, bytes)
│   │   │   ├── parser.py        # 레코드 → 이벤트(관대한 파싱, 모르는 type은 무시)
│   │   │   ├── assembler.py     # 메시지 dedupe, 턴 상태 머신, 파생 지표
│   │   │   ├── writer.py        # Arrow 배치 upsert, 파일 재작성 시 삭제
│   │   │   └── run.py           # 오케스트레이션 + CLI 진입점
│   │   ├── queries/             # 화면별 SQL (overview, sessions, tools, agents)
│   │   └── api/main.py          # FastAPI: /api/* + frontend/dist 정적 서빙, 시작 시 수집 + 주기 수집
│   └── tests/
│       ├── test_ingest.py       # dedupe, 증분, 부분 줄, 재작성, 짝짓기, 턴, 비용, 서브에이전트
│       └── test_api.py          # 모든 엔드포인트 스모크 테스트
├── frontend/
│   ├── package.json
│   ├── vite.config.ts           # /api → 백엔드 프록시
│   └── src/
│       ├── api.ts               # fetch 클라이언트 + 응답 타입
│       ├── charts.ts            # ECharts 옵션 빌더 (막대, 선, 간트)
│       ├── theme.ts             # CSS 토큰 → 차트 색 (다크 모드 대응)
│       ├── components/          # Chart, DataTable, FilterBar, RawModal, Layout, ui
│       └── pages/               # Overview, Sessions, SessionDetail, Tools, Agents
├── data/                        # (gitignore) analyzer.duckdb
└── docs/DESIGN.md
```

## 6. 성능 목표와 실측 (약 415MB, 214개 파일)

| 항목 | 목표 | 실측 |
|---|---|---|
| 최초 전체 수집 | 10초 이내 | 2.3 ~ 3.4초 |
| 증분 수집 (변경 없음) | 100ms 이내 | 18ms |
| API 응답 | 100ms 이내 | 8 ~ 48ms (세션 상세가 가장 무거움) |

정확도: 집계 토큰과 `cost-state.modelUsage` 비교 시 세션×모델 100쌍 중 81쌍 완전 일치, 전체 99.3% 일치.
`cost-state` 에만 있는 모델 48쌍은 대화 기록에 남지 않는 내부 호출로 보인다 → 비용은 `cost-state` 를 기준으로 둔다.

## 7. 다음 단계 후보

- 실시간 watch(inotify) + SSE 로 진행 중인 세션 갱신
- 대화 재생 뷰어 (원문 포인터는 이미 저장 중)
- 파일별 읽기 횟수 / 같은 파일 반복 읽기 탐지
- 도구 결과 토큰을 문자 수 추정 대신 다음 요청의 컨텍스트 증가량으로 계산
