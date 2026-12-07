-- P0：v2 账户密钥字段与签名密钥对。
-- 说明：Cloudwarden 不保存服务端密码哈希盐/迭代数；这里只补客户端可见的
-- v2 accountKeys 所需状态，来源与 Vaultwarden 2026-10-09 的 user_crypto_v2 对齐。

ALTER TABLE users ADD COLUMN signed_public_key TEXT;
ALTER TABLE users ADD COLUMN security_state TEXT;
ALTER TABLE users ADD COLUMN security_version INTEGER;
ALTER TABLE users ADD COLUMN key_id TEXT;
ALTER TABLE users ADD COLUMN v2_upgrade_token TEXT;

CREATE TABLE user_signature_key_pairs (
    uuid                TEXT PRIMARY KEY,
    user_uuid           TEXT NOT NULL UNIQUE REFERENCES users(uuid) ON DELETE CASCADE,
    signature_algorithm INTEGER NOT NULL, -- 0 = ed25519, 1 = mldsa44
    signing_key         TEXT NOT NULL,
    verifying_key       TEXT NOT NULL,
    created_at          TEXT NOT NULL,
    updated_at          TEXT NOT NULL
);
