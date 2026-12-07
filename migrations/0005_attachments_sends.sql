-- P3：附件与 Sends 元数据；文件内容存 R2。
CREATE TABLE attachments (
    id          TEXT NOT NULL PRIMARY KEY,
    cipher_uuid TEXT NOT NULL REFERENCES ciphers(uuid) ON DELETE CASCADE,
    file_name   TEXT NOT NULL,
    file_size   INTEGER NOT NULL,
    akey        TEXT,
    created_at  TEXT NOT NULL
);
CREATE INDEX idx_attachments_cipher ON attachments(cipher_uuid);

CREATE TABLE sends (
    uuid              TEXT NOT NULL PRIMARY KEY,
    user_uuid         TEXT NOT NULL REFERENCES users(uuid) ON DELETE CASCADE,
    name              TEXT NOT NULL,
    notes             TEXT,
    atype             INTEGER NOT NULL,
    data              TEXT NOT NULL,
    akey              TEXT NOT NULL,
    password_hash     TEXT,
    password_salt     TEXT,
    password_iter     INTEGER,
    max_access_count  INTEGER,
    access_count      INTEGER NOT NULL DEFAULT 0,
    disabled          INTEGER NOT NULL DEFAULT 0,
    hide_email        INTEGER NOT NULL DEFAULT 0,
    emails            TEXT,
    expiration_date   TEXT,
    deletion_date     TEXT NOT NULL,
    created_at        TEXT NOT NULL,
    updated_at        TEXT NOT NULL,
    revision_date     TEXT NOT NULL
);
CREATE INDEX idx_sends_user ON sends(user_uuid);
