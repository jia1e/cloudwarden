# 数据模型

## 1. 存储选型

- **唯一存储**：Cloudflare D1（SQLite）。不使用 KV/R2/Durable Objects（M1–M4）。
- **唯一 schema 来源**：`migrations/` 下的追加式 migration。禁止直接改已应用过的 migration。
- 时间统一为 ISO-8601 UTC 字符串（`2026-12-07T12:00:00.000Z`），由应用写入；默认值仅用于测试便利。
- 所有业务查询必须带 `user_uuid` 条件；组合唯一键用于防止重复数据。

## 2. ER 图

```mermaid
erDiagram
  users ||--o{ devices : "user_uuid"
  users ||--o{ sessions : "user_uuid"
  users ||--o{ folders : "user_uuid"
  users ||--o{ ciphers : "user_uuid"
  users ||--o{ twofactor : "user_uuid"
  ciphers ||--o{ folders_ciphers : "cipher_uuid"
  folders ||--o{ folders_ciphers : "folder_uuid"
  devices ||--o{ sessions : "device_uuid"

  users {
    TEXT uuid PK
    TEXT email UK
    TEXT password_hash
    TEXT key
    TEXT private_key
    TEXT public_key
    TEXT security_stamp
    INTEGER client_kdf_type
    INTEGER client_kdf_iter
    INTEGER client_kdf_memory
    INTEGER client_kdf_parallelism
    INTEGER enabled
  }
  sessions {
    TEXT id PK
    TEXT user_uuid FK
    TEXT device_uuid FK
    TEXT refresh_token_hash UK
    TEXT expires_at
    TEXT revoked_at
  }
  twofactor {
    TEXT uuid PK
    TEXT user_uuid FK
    INTEGER atype
    INTEGER enabled
    TEXT data
    INTEGER last_used
  }
```

## 3. 表定义

### 3.1 `users`

| 列 | 类型 | 说明 |
| --- | --- | --- |
| `uuid` | TEXT PK | 用户 ID，UUID v4 |
| `email` | TEXT NOT NULL UNIQUE COLLATE NOCASE | 规范化小写；登录/查找均按小写 |
| `name` | TEXT | 显示名，≤ 50 字符 |
| `password_hash` | TEXT NOT NULL | **HMAC-SHA256(PASSWORD_PEPPER, 客户端 masterPasswordHash) 的十六进制** |
| `password_hint` | TEXT | 明文提示（Bitwarden 设计如此） |
| `client_kdf_type` | INTEGER | 0=PBKDF2-SHA256，1=Argon2id |
| `client_kdf_iter` | INTEGER | 迭代次数（PBKDF2）或时间成本（Argon2） |
| `client_kdf_memory` | INTEGER | Argon2id 内存 KiB；PBKDF2 为 NULL |
| `client_kdf_parallelism` | INTEGER | Argon2id 并行度；PBKDF2 为 NULL |
| `key` | TEXT | 客户端加密后的 user key（`masterKeyEncryptedUserKey`） |
| `private_key` | TEXT | 加密私钥 |
| `public_key` | TEXT | 公钥 |
| `security_stamp` | TEXT | 安全戳；修改密码/KDF 时轮换，JWT 校验用 |
| `totp_secret` | TEXT | 旧字段保留（2FA secret 存 `twofactor.data`） |
| `totp_recover` | TEXT | 2FA 恢复码 |
| `enabled` | INTEGER | 1 启用，0 禁用 |
| `verified_at` | TEXT | 邮箱验证时间；NULL 表示未验证 |
| `created_at` / `updated_at` | TEXT | ISO 时间 |

> `salt` 列**不存在**：官方客户端以 `email.toLowerCase()` 作为主密码 KDF salt，服务端无需存储 salt。

### 3.2 `devices`

| 列 | 说明 |
| --- | --- |
| `uuid` | 客户端生成的 device identifier |
| `user_uuid` | 所属用户 |
| `name` | 设备名（如 `macos`） |
| `atype` | Bitwarden DeviceType（CLI=24） |
| `push_token` | 预留；MVP 不推送 |
| `created_at` / `updated_at` | ISO 时间 |

登录时按 `(uuid, user_uuid)` upsert；设备名/类型可更新。

### 3.3 `sessions`

| 列 | 说明 |
| --- | --- |
| `id` | 内部会话 ID（UUID） |
| `user_uuid` | 所属用户 |
| `device_uuid` | 绑定的设备 |
| `refresh_token_hash` | SHA-256(refresh token) 十六进制，UNIQUE |
| `expires_at` | 过期时间（登录 +30 天） |
| `created_at` / `revoked_at` | 创建/撤销时间 |

**不存明文 refresh token**。刷新时校验哈希、过期、撤销状态并轮换（旧行标记 revoked）。

### 3.4 `folders`

| 列 | 说明 |
| --- | --- |
| `uuid` | 文件夹 ID |
| `user_uuid` | 所属用户 |
| `name` | 客户端加密后的名称（服务端不解析） |
| `created_at` / `updated_at` | ISO 时间 |

### 3.5 `ciphers`

| 列 | 说明 |
| --- | --- |
| `uuid` | cipher ID |
| `user_uuid` | 所属用户（个人 vault，M1–M4 不支持组织 vault） |
| `type` | 1=Login, 2=SecureNote, 3=Card, 4=Identity, 5=SshKey |
| `name` / `notes` | 客户端加密字符串 |
| `data` | JSON：`{login?, card?, identity?, secureNote?, sshKey?}`（客户端结构原样保存） |
| `fields` | JSON 数组：自定义字段 |
| `favorite` | 0/1 |
| `reprompt` | 0=不提示，1=需要主密码重提示 |
| `key` | 组织/独立 key，MVP 为 NULL |
| `password_history` | JSON 数组 |
| `deleted_at` | 软删除时间；NULL 表示在回收站外 |
| `created_at` / `updated_at` | ISO 时间；`updated_at` 即 `RevisionDate` |

> `data` 与 `fields` 以 JSON 文本保存，不解析加密内容；服务端只做结构映射与归属校验。

### 3.6 `folders_ciphers`

| 列 | 说明 |
| --- | --- |
| `cipher_uuid` | cipher |
| `folder_uuid` | folder |
| 主键 | `(cipher_uuid, folder_uuid)` |

写入前必须校验 folder 属于当前用户；软删除/恢复/移动只改映射与 `deleted_at`。

### 3.7 `twofactor`（migration 0002）

| 列 | 说明 |
| --- | --- |
| `uuid` | 主键 |
| `user_uuid` | 所属用户 |
| `atype` | 0=Authenticator(TOTP)，1=Email，… |
| `enabled` | 0/1 |
| `data` | TOTP secret（Base32）或邮箱配置 |
| `last_used` | 上次使用的 TOTP 时间步，防重放 |
| `created_at` / `updated_at` | ISO 时间 |
| 唯一键 | `(user_uuid, atype)` |

### 3.8 `rate_limits`（migration 0002）

| 列 | 说明 |
| --- | --- |
| `key` | 限流键（如 `login:ip:1.2.3.4`、`login:email:x@y`） |
| `window_start` | 窗口起点（epoch 秒） |
| `count` | 当前窗口计数 |
| 主键 | `(key, window_start)` |

固定窗口计数；过期行由请求路径或定时清理（MVP 采用请求时惰性删除 + 每日清理任务可选）。

## 4. 索引与查询模式

| 查询 | 索引 |
| --- | --- |
| 按 email 查用户 | `users.email` UNIQUE（NOCASE） |
| 用户 folders | `idx_folders_user(user_uuid)` |
| 用户 ciphers 按更新时间 | `idx_ciphers_user_updated(user_uuid, updated_at)` |
| 回收站过滤 | `idx_ciphers_user_deleted(user_uuid, deleted_at)` |
| folder → ciphers | `idx_folders_ciphers_folder(folder_uuid)` |
| 用户 sessions | `idx_sessions_user(user_uuid)` |
| 设备 sessions | `idx_sessions_device(device_uuid)` |
| refresh 校验 | `sessions.refresh_token_hash` UNIQUE |
| 2FA 查询 | `twofactor(user_uuid, atype)` UNIQUE |

**sync 查询约束**：一次查询取当前用户全部 ciphers，再一次 `LEFT JOIN folders_ciphers` 得到 folder 映射；禁止逐条 cipher 查询 folder（旧实现 N+1 缺陷）。

## 5. Migration 规范

1. 文件名：`000N_<snake_case>.sql`，按序号执行。
2. 只追加，不修改已发布 migration；本地未发布前可调整，但提交后按已发布处理。
3. 变更必须向后兼容：新增列允许 NULL 或提供默认值；禁止直接删列/改类型。
4. 每个 migration 必须能在空库和已有数据上重复执行成功（幂等由 migration 框架保证，SQL 自身不使用 `IF NOT EXISTS` 兜底掩盖错误）。
5. 提交前执行：`pnpm db:migrate:local` 与 `pnpm test`（测试自动应用 migration）。

## 6. 备份与保留

- 生产每日 `wrangler d1 export` 备份；保留至少 7 天。
- `sessions` 过期行可安全删除；`rate_limits` 过期行可删除。
- 用户删除（M3 之外）不在 MVP 范围；如后续实现，级联删除 users 下的 devices/sessions/folders/ciphers/twofactor。
