-- M3 账户安全与 2FA 所需的增量 schema。
-- 说明：migration 只追加；0001 已包含 users/devices/sessions/folders/ciphers。

ALTER TABLE users ADD COLUMN verified_at TEXT;
ALTER TABLE devices ADD COLUMN twofactor_remember TEXT;

CREATE TABLE twofactor (
    uuid                TEXT PRIMARY KEY,
    user_uuid           TEXT NOT NULL REFERENCES users(uuid) ON DELETE CASCADE,
    atype               INTEGER NOT NULL,
    enabled             INTEGER NOT NULL DEFAULT 0,
    data                TEXT NOT NULL,
    last_used           INTEGER NOT NULL DEFAULT 0,
    created_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (user_uuid, atype)
);

CREATE INDEX idx_twofactor_user ON twofactor(user_uuid);

-- 固定窗口限流计数（ADR-0005）。key 形如 login:ip:1.2.3.4。
CREATE TABLE rate_limits (
    key                 TEXT NOT NULL,
    window_start        INTEGER NOT NULL,
    count               INTEGER NOT NULL,
    PRIMARY KEY (key, window_start)
);

CREATE INDEX idx_rate_limits_window ON rate_limits(window_start);
