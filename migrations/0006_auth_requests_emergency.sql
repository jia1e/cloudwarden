-- P3：设备授权请求（Auth Requests）与紧急访问（Emergency Access）。
--
-- 字段命名与 Vaultwarden 语义一致；内部列（key/master_password_hash/
-- response_device_uuid）仅用于把批准结果交给发起设备，不在列表接口暴露。
-- access_code 只保存 SHA-256 摘要，避免数据库泄露后可直接换取授权结果。

CREATE TABLE auth_requests (
    uuid                  TEXT NOT NULL PRIMARY KEY,
    user_uuid             TEXT NOT NULL REFERENCES users(uuid) ON DELETE CASCADE,
    device_uuid           TEXT NOT NULL,
    type                  INTEGER NOT NULL,
    access_code           TEXT NOT NULL,
    public_key            TEXT NOT NULL,
    request_approved      INTEGER NOT NULL DEFAULT 0,
    approved_at           TEXT,
    key                   TEXT,
    master_password_hash  TEXT,
    response_device_uuid  TEXT,
    authentication_date   TEXT,
    created_at            TEXT NOT NULL,
    updated_at            TEXT NOT NULL,
    ip                    TEXT NOT NULL
);
CREATE INDEX idx_auth_requests_user ON auth_requests(user_uuid);
CREATE INDEX idx_auth_requests_user_device ON auth_requests(user_uuid, device_uuid);
CREATE INDEX idx_auth_requests_created ON auth_requests(created_at);

CREATE TABLE emergency_access (
    uuid                  TEXT NOT NULL PRIMARY KEY,
    grantor_uuid          TEXT NOT NULL REFERENCES users(uuid) ON DELETE CASCADE,
    grantee_uuid          TEXT REFERENCES users(uuid) ON DELETE SET NULL,
    email                 TEXT,
    key_encrypted         TEXT,
    atype                 INTEGER NOT NULL,
    status                INTEGER NOT NULL,
    wait_time_days        INTEGER NOT NULL,
    recovery_initiated_at TEXT,
    last_notification_at  TEXT,
    created_at            TEXT NOT NULL,
    updated_at            TEXT NOT NULL
);
CREATE INDEX idx_emergency_access_grantor ON emergency_access(grantor_uuid);
CREATE INDEX idx_emergency_access_grantee ON emergency_access(grantee_uuid);
CREATE INDEX idx_emergency_access_email ON emergency_access(email);
