-- Cloudwarden initial schema.
--
-- Compatibility target: official Bitwarden clients. Clients derive the master
-- password hash locally and send it to the server; the server stores that hash
-- and never needs the plaintext. The per-user salt is therefore intentionally
-- NOT stored here: the client uses its email as the KDF salt.
--
-- Timestamps are ISO-8601 UTC strings (the format Bitwarden expects for
-- RevisionDate fields).

CREATE TABLE users (
    uuid                TEXT PRIMARY KEY,
    email               TEXT NOT NULL COLLATE NOCASE UNIQUE,
    name                TEXT NOT NULL DEFAULT '',
    password_hash       TEXT NOT NULL,
    password_hint       TEXT,
    client_kdf_type     INTEGER NOT NULL DEFAULT 0,
    client_kdf_iter     INTEGER NOT NULL DEFAULT 600000,
    client_kdf_memory   INTEGER,
    client_kdf_parallelism INTEGER,
    key                 TEXT,
    private_key         TEXT,
    public_key          TEXT,
    security_stamp      TEXT NOT NULL DEFAULT (lower(hex(randomblob(16)))),
    totp_secret         TEXT,
    totp_recover        TEXT,
    enabled             INTEGER NOT NULL DEFAULT 1,
    created_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE devices (
    uuid                TEXT PRIMARY KEY,
    user_uuid           TEXT NOT NULL REFERENCES users(uuid) ON DELETE CASCADE,
    name                TEXT NOT NULL,
    atype               INTEGER NOT NULL,
    push_token          TEXT,
    created_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Refresh-token sessions. Only a hash of the refresh token is stored so a
-- database leak cannot be replayed against the identity endpoint.
CREATE TABLE sessions (
    id                  TEXT PRIMARY KEY,
    user_uuid           TEXT NOT NULL REFERENCES users(uuid) ON DELETE CASCADE,
    device_uuid         TEXT REFERENCES devices(uuid) ON DELETE CASCADE,
    refresh_token_hash  TEXT NOT NULL UNIQUE,
    expires_at          TEXT NOT NULL,
    created_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    revoked_at          TEXT
);

CREATE TABLE folders (
    uuid                TEXT PRIMARY KEY,
    user_uuid           TEXT NOT NULL REFERENCES users(uuid) ON DELETE CASCADE,
    name                TEXT NOT NULL,
    created_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE ciphers (
    uuid                TEXT PRIMARY KEY,
    user_uuid           TEXT NOT NULL REFERENCES users(uuid) ON DELETE CASCADE,
    type                INTEGER NOT NULL,
    name                TEXT NOT NULL,
    notes               TEXT,
    fields              TEXT,
    data                TEXT NOT NULL,
    favorite            INTEGER NOT NULL DEFAULT 0,
    reprompt            INTEGER NOT NULL DEFAULT 0,
    key                 TEXT,
    password_history    TEXT,
    deleted_at          TEXT,
    created_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE folders_ciphers (
    cipher_uuid         TEXT NOT NULL REFERENCES ciphers(uuid) ON DELETE CASCADE,
    folder_uuid         TEXT NOT NULL REFERENCES folders(uuid) ON DELETE CASCADE,
    PRIMARY KEY (cipher_uuid, folder_uuid)
);

CREATE INDEX idx_folders_user ON folders(user_uuid);
CREATE INDEX idx_ciphers_user_updated ON ciphers(user_uuid, updated_at);
CREATE INDEX idx_ciphers_user_deleted ON ciphers(user_uuid, deleted_at);
CREATE INDEX idx_folders_ciphers_folder ON folders_ciphers(folder_uuid);
CREATE INDEX idx_sessions_user ON sessions(user_uuid);
CREATE INDEX idx_sessions_device ON sessions(device_uuid);
