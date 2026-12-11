-- 与 Vaultwarden 一致：设备标识只在 (uuid, user_uuid) 内唯一。
-- 同一个客户端安装可以登录多个账号，不同账号复用同一个 deviceIdentifier 时不冲突。

CREATE TABLE devices_new (
    uuid                TEXT NOT NULL,
    user_uuid           TEXT NOT NULL REFERENCES users(uuid) ON DELETE CASCADE,
    name                TEXT NOT NULL,
    atype               INTEGER NOT NULL,
    push_token          TEXT,
    twofactor_remember  TEXT,
    created_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (uuid, user_uuid)
);

INSERT INTO devices_new
    (uuid, user_uuid, name, atype, push_token, twofactor_remember, created_at, updated_at)
SELECT uuid, user_uuid, name, atype, push_token, twofactor_remember, created_at, updated_at
FROM devices;

-- sessions 原本通过 device_uuid 单列外键引用 devices(uuid)。
-- devices 改为复合主键后，sessions 不再声明该外键；会话仍按 user_uuid 归属和撤销。
CREATE TABLE sessions_new (
    id                  TEXT PRIMARY KEY,
    user_uuid           TEXT NOT NULL REFERENCES users(uuid) ON DELETE CASCADE,
    device_uuid         TEXT,
    refresh_token_hash  TEXT NOT NULL UNIQUE,
    expires_at          TEXT NOT NULL,
    created_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    revoked_at          TEXT
);

INSERT INTO sessions_new
    (id, user_uuid, device_uuid, refresh_token_hash, expires_at, created_at, revoked_at)
SELECT id, user_uuid, device_uuid, refresh_token_hash, expires_at, created_at, revoked_at
FROM sessions;

DROP TABLE sessions;
DROP TABLE devices;
ALTER TABLE devices_new RENAME TO devices;
ALTER TABLE sessions_new RENAME TO sessions;

CREATE INDEX idx_sessions_device ON sessions(device_uuid);
CREATE INDEX idx_devices_user_uuid ON devices(user_uuid);
