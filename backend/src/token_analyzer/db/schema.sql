-- 모든 시각은 로컬 시간대 기준 naive TIMESTAMP 로 저장한다(같은 머신에서 보는 도구이므로).

CREATE SEQUENCE IF NOT EXISTS file_id_seq START 1;

-- 파일 커서: append-only 로그에서 새로 붙은 바이트만 읽기 위한 상태
CREATE TABLE IF NOT EXISTS source_files (
    file_id     INTEGER PRIMARY KEY DEFAULT nextval('file_id_seq'),
    path        TEXT UNIQUE NOT NULL,
    root        TEXT,
    session_id  TEXT,
    agent_id    TEXT,
    inode       UBIGINT,
    size        UBIGINT,
    mtime_ns    UBIGINT,
    "offset"    UBIGINT DEFAULT 0,
    turn_idx    INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS sessions (
    session_id      TEXT PRIMARY KEY,
    project         TEXT,
    cwd             TEXT,
    git_branch      TEXT,
    title           TEXT,
    version         TEXT,
    entrypoint      TEXT,
    started_at      TIMESTAMP,
    ended_at        TIMESTAMP,
    cost_usd        DOUBLE,
    api_ms          BIGINT,
    api_ms_no_retry BIGINT,
    tool_ms         BIGINT,
    wall_ms         BIGINT,
    lines_added     BIGINT,
    lines_removed   BIGINT
);

CREATE TABLE IF NOT EXISTS turns (
    session_id     TEXT,
    turn_idx       INTEGER,
    started_at     TIMESTAMP,
    ended_at       TIMESTAMP,
    trigger        TEXT,          -- user | system | command
    prompt_preview TEXT,
    file_id        INTEGER,
    PRIMARY KEY (session_id, turn_idx)
);

-- 응답 1건 = message.id 1개. 블록마다 줄이 나뉘어 기록되므로 PK 로 병합한다.
CREATE TABLE IF NOT EXISTS api_calls (
    message_id      TEXT PRIMARY KEY,
    session_id      TEXT,
    agent_id        TEXT,
    turn_idx        INTEGER,
    ts              TIMESTAMP,
    ts_end          TIMESTAMP,
    model           TEXT,
    input_tokens    BIGINT,
    output_tokens   BIGINT,
    cache_read      BIGINT,
    cache_write_5m  BIGINT,
    cache_write_1h  BIGINT,
    cache_write     BIGINT,
    thinking_blocks INTEGER,
    text_blocks     INTEGER,
    tool_use_blocks INTEGER,
    file_id         INTEGER
);

-- tool_use 와 tool_result 가 같은 행에 각각 부분 upsert 된다.
CREATE TABLE IF NOT EXISTS tool_calls (
    tool_use_id    TEXT PRIMARY KEY,
    session_id     TEXT,
    agent_id       TEXT,
    turn_idx       INTEGER,
    message_id     TEXT,
    name           TEXT,
    mcp_server     TEXT,
    target         TEXT,
    started_at     TIMESTAMP,
    ended_at       TIMESTAMP,
    result_bytes   BIGINT,
    est_tokens     BIGINT,
    is_error       BOOLEAN,
    image_count    INTEGER,
    result_preview TEXT,
    file_id        INTEGER,
    src_offset     UBIGINT,
    src_len        UBIGINT
);

CREATE TABLE IF NOT EXISTS subagent_runs (
    agent_id         TEXT PRIMARY KEY,
    session_id       TEXT,
    tool_use_id      TEXT,
    agent_type       TEXT,
    description      TEXT,
    status           TEXT,
    started_at       TIMESTAMP,
    ended_at         TIMESTAMP,
    reported_ms      BIGINT,
    reported_tokens  BIGINT,
    reported_tools   INTEGER
);

-- cost-state.modelUsage (누적값이므로 필드별 최댓값을 유지)
CREATE TABLE IF NOT EXISTS session_model_usage (
    session_id   TEXT,
    model        TEXT,
    input        BIGINT,
    output       BIGINT,
    cache_read   BIGINT,
    cache_write  BIGINT,
    cost_usd     DOUBLE,
    PRIMARY KEY (session_id, model)
);
