-- P2：账号生命周期、归档、2FA 未完成记录与等价域名。
ALTER TABLE users ADD COLUMN avatar_color TEXT;
ALTER TABLE users ADD COLUMN api_key TEXT;
ALTER TABLE users ADD COLUMN email_new TEXT;
ALTER TABLE users ADD COLUMN email_new_token TEXT;
ALTER TABLE users ADD COLUMN last_verifying_at TEXT;
ALTER TABLE users ADD COLUMN login_verify_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN equivalent_domains TEXT NOT NULL DEFAULT '[]';
ALTER TABLE users ADD COLUMN excluded_globals TEXT NOT NULL DEFAULT '[]';

ALTER TABLE ciphers ADD COLUMN archived_at TEXT;

CREATE TABLE twofactor_incomplete (
    user_uuid   TEXT NOT NULL REFERENCES users(uuid) ON DELETE CASCADE,
    device_uuid TEXT NOT NULL,
    device_name TEXT NOT NULL,
    login_time  TEXT NOT NULL,
    ip_address  TEXT NOT NULL,
    PRIMARY KEY (user_uuid, device_uuid)
);
