# 协议与接口契约

> **P0 更新（2026-12-08）**：本实现的对外 API 已按 Vaultwarden 硬切换：
> token/profile/sync/cipher/folder/device/config 使用 Vaultwarden 的
> lowercase/camelCase 字段与 `cipherDetails` 对象；错误使用完整
> `message/validationErrors/errorModel` 结构；日期为 6 位微秒 RFC3339。
> 本文下方部分 M1–M4 示例保留为历史记录，**当前契约以
> [../improvements/api-alignment.md](../improvements/api-alignment.md) 为准**。
> 旧 PascalCase 字段不再返回。


本文件定义 Cloudwarden 对官方 Bitwarden 客户端的兼容契约。**实测基准：Bitwarden CLI 2025.10.0**（`bw --version`），服务端本地运行于 `http://127.0.0.1:8787`。

## 1. 已实测确认的客户端行为

### 1.1 主密码哈希（关键）

CLI 登录时按以下算法计算并发送 `password`：

```text
masterKey            = KDF(password, salt = email.trim().toLowerCase(), kdf 参数)
masterPasswordHash   = Base64( PBKDF2-SHA256(masterKey, salt = password, iterations = 1, 32 字节) )
```

实测样例（PBKDF2 600,000）：

```text
email=test@example.com password=password123
masterKey  = Z/iEhf3J3cisZkPq9590tmoDyDQabFpJH5MI5BxyP28=
password   = ocq/fnPldSLdNQppfW6HBfbSeRbb46v/sr+5f/k1jvM=
```

因此：

- 服务端**不需要也不应该**再次执行 PBKDF2/Argon2；直接对客户端提交的 `password` 做校验即可（免费版 10ms CPU 约束的关键）。
- 服务端不存储 KDF salt；`prelogin` 返回的 KDF 参数只用于客户端派生。
- Argon2id 客户端同理，仅 KDF 参数不同，最终提交的仍是 base64 字符串。

### 1.2 登录请求

`POST /identity/connect/token`，`Content-Type: application/x-www-form-urlencoded`：

```text
scope=api offline_access
client_id=cli
deviceType=24
deviceIdentifier=de2fa0ac-238d-485a-9115-aa22146b4cbf
deviceName=macos
grant_type=password
username=test@example.com
password=ocq/fnPldSLdNQppfW6HBfbSeRbb46v/sr+5f/k1jvM%3D
```

服务端必须同时接受 camelCase/Snake_case 字段：`deviceType` / `device_type`、`deviceIdentifier` / `device_identifier`、`deviceName` / `device_name`。

### 1.3 访问令牌

CLI 会**解码** access token（不校验签名）并读取：

- `sub`（user id）
- `name`
- `email`
- `email_verified`
- `premium`
- `client_id`（刷新时回传）

因此 access token 必须是三段式 JWT，payload 至少包含以上字段。

### 1.4 字段大小写

CLI 的响应解析器 `getResponseProperty` 只做**首字母**大小写兼容（`Id`↔`id`、`Kdf`↔`kdf`），不做全量大小写折叠。服务端应返回文档定义的字段名，避免依赖该兼容逻辑。

## 2. 端点总览

| 阶段 | Method | Path | 鉴权 | 说明 |
| --- | --- | --- | --- | --- |
| M0 | GET | `/`、`/alive`、`/api/alive` | 否 | 健康检查 |
| M0 | GET | `/api/config` | 否 | 客户端环境配置 |
| M1 | POST | `/identity/accounts/prelogin` | 否 | KDF 参数 |
| M1 | POST | `/identity/connect/token` | 否 | 登录/刷新 |
| M1 | POST | `/accounts/register`、`/identity/accounts/register` | 否 | 注册（兼容两种路径） |
| M1 | GET | `/api/devices/knowndevice` | 否 | 已知设备查询 |
| M1 | GET/PUT/POST | `/api/accounts/profile` | Bearer | 用户资料 |
| M1 | GET | `/api/accounts/revision-date` | Bearer | 资料修订时间 |
| M1 | GET | `/api/devices`、`/api/devices/identifier/{id}` | Bearer | 设备列表/详情 |
| M1 | PUT/POST | `/api/devices/identifier/{id}/token`、`/clear-token` | Bearer | 设备 token 更新 |
| M2 | GET | `/api/sync` | Bearer | 全量同步 |
| M2 | GET/POST | `/api/folders` | Bearer | 文件夹列表/创建 |
| M2 | GET/PUT/POST/DELETE | `/api/folders/{id}`、`/api/folders/{id}/delete` | Bearer | 文件夹 CRUD |
| M2 | GET/POST | `/api/ciphers`、`/api/ciphers/create` | Bearer | 条目列表/创建 |
| M2 | GET/PUT/POST/DELETE | `/api/ciphers/{id}` | Bearer | 条目 CRUD |
| M2 | POST/PUT | `/api/ciphers/{id}/delete`、`/restore`、`/api/ciphers/move` | Bearer | 软删除/恢复/移动 |
| M2 | GET | `/api/settings/domains`、`/api/version`、`/api/now` | 视端点 | 元信息 |
| M3 | GET | `/api/accounts/profile`、`/revision-date` | Bearer | 见 M1 |
| M3 | POST | `/api/accounts/verify-password`、`/password`、`/kdf`、`/keys` | Bearer | 账户安全 |
| M3 | GET | `/api/two-factor` | Bearer | 2FA 状态 |
| M3 | POST/PUT | `/api/two-factor/get-authenticator`、`/authenticator`、`/disable` | Bearer | TOTP 管理 |
| M3 | POST | `/api/two-factor/get-recover`、`/recover` | Bearer | 恢复码 |
| M4 | * | 加固、速率限制、错误模型统一 | — | 不新增业务端点 |

> 路由前缀：Identity 在 `/identity`，业务 API 在 `/api`。健康检查同时保留根路径 `/alive`。

## 3. 身份接口

### 3.1 `POST /identity/accounts/prelogin`

请求：

```json
{ "email": "user@example.com" }
```

响应 200（同时返回新旧字段，最大化兼容）：

```json
{
  "Kdf": 0,
  "KdfIterations": 600000,
  "KdfMemory": null,
  "KdfParallelism": null,
  "kdf": 0,
  "kdfIterations": 600000,
  "kdfMemory": null,
  "kdfParallelism": null,
  "kdfSettings": {
    "kdfType": 0,
    "iterations": 600000,
    "memory": null,
    "parallelism": null
  },
  "salt": null,
  "Object": "prelogin"
}
```

行为：

- email 去空格并转小写。
- 已知用户返回其 `client_kdf_*`；未知邮箱返回默认 PBKDF2 / 600,000（不泄露账号是否存在）。
- 非法 JSON / 缺 email → `400 {"error":"Invalid request","issues":[...]}`。
- 限流：M3 起生效。

### 3.2 `POST /identity/connect/token`

请求：`application/x-www-form-urlencoded`。字段：

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `grant_type` | 是 | `password` 或 `refresh_token` |
| `username` | password 必填 | 邮箱 |
| `password` | password 必填 | 客户端 `masterPasswordHash`（base64） |
| `scope` | 是 | 通常 `api offline_access` |
| `client_id` | 是 | `cli` / `web` / `desktop` / `browser` / `mobile` |
| `deviceType` / `device_type` | 是 | 如 `24` |
| `deviceIdentifier` / `device_identifier` | 是 | 设备 UUID |
| `deviceName` / `device_name` | 是 | 设备名 |
| `twoFactorProvider` / `two_factor_provider` | 否 | 2FA provider |
| `twoFactorToken` / `two_factor_token` | 否 | 2FA 验证码 |
| `twoFactorRemember` / `two_factor_remember` | 否 | 1 表示记住设备 |
| `refresh_token` | refresh 必填 | 刷新令牌 |

成功响应 200：

```json
{
  "access_token": "<JWT>",
  "expires_in": 7200,
  "token_type": "Bearer",
  "refresh_token": "<opaque>",
  "PrivateKey": "<encrypted private key>",
  "Key": "<masterKeyEncryptedUserKey>",
  "Kdf": 0,
  "KdfIterations": 600000,
  "KdfMemory": null,
  "KdfParallelism": null,
  "ForcePasswordReset": false,
  "MasterPasswordPolicy": null,
  "ResetMasterPassword": false,
  "scope": "api offline_access",
  "UserDecryptionOptions": {
    "HasMasterPassword": true,
    "MasterPasswordUnlock": {
      "Kdf": {
        "KdfType": 0,
        "Iterations": 600000,
        "Memory": null,
        "Parallelism": null
      },
      "MasterKeyEncryptedUserKey": "<同 Key>",
      "MasterKeyWrappedUserKey": "<同 Key>",
      "Salt": "user@example.com"
    },
    "Object": "userDecryptionOptions"
  }
}
```

错误：

| 场景 | 状态 | 响应体 |
| --- | --- | --- |
| 密码错误/用户不存在 | 400 | `{"error":"Username or password is incorrect. Try again"}` |
| 用户禁用 | 400 | `{"error":"This user has been disabled"}` |
| 缺字段 | 400 | `{"error":"<字段> cannot be blank"}` |
| refresh 无效/过期/撤销 | 400 | `{"error":"invalid_grant"}`（CLI 依赖该值登出） |
| 2FA 需要验证 | 400 | 见 3.5 |
| 限流 | 429 | `{"error":"Too many requests"}` |

`refresh_token` 响应字段：`refresh_token`、`access_token`、`expires_in`、`token_type`、`scope`。

### 3.3 `POST /accounts/register`（及 `/identity/accounts/register` 别名）

支持 Bitwarden 新旧两种请求体（字段缺失时按旧格式处理）：

**旧格式（CLI/旧 Web）**

```json
{
  "email": "user@example.com",
  "name": "User",
  "masterPasswordHash": "<base64>",
  "masterPasswordHint": null,
  "key": "<encrypted user key>",
  "privateKey": "<encrypted private key>",
  "publicKey": "<public key>",
  "kdfType": 0,
  "kdfIterations": 600000,
  "kdfMemory": null,
  "kdfParallelism": null
}
```

**新格式（2026 Web/Vaultwarden 兼容）**

```json
{
  "email": "user@example.com",
  "name": "User",
  "masterPasswordAuthentication": {
    "hash": "<base64>",
    "salt": "user@example.com",
    "kdf": { "kdfType": 0, "iterations": 600000, "memory": null, "parallelism": null }
  },
  "masterPasswordUnlock": {
    "key": "<encrypted user key>",
    "salt": "user@example.com",
    "kdf": { "kdfType": 0, "iterations": 600000, "memory": null, "parallelism": null }
  },
  "accountKeys": {
    "userKeyEncryptedAccountPrivateKey": "<encrypted private key>",
    "accountPublicKey": "<public key>"
  }
}
```

行为：

- email 必须合法且唯一；重复 → 409 `{"error":"User already exists"}`。
- 密码哈希经 `PASSWORD_PEPPER` HMAC 后入库；KDF 参数校验范围（PBKDF2 ≥ 100,000，Argon2id 内存 8–256 MiB、t ≥ 2、p ≥ 1）。
- `masterPasswordUnlock.salt` 若提供，必须等于规范化 email，否则 400。
- 成功返回 200 `{"object":"register","captchaBypassToken":""}`。
- 注册后不自动登录；客户端随后调用 token 端点。

### 3.4 Refresh

`grant_type=refresh_token`，`refresh_token=<...>`：

- 以 SHA-256 查 `sessions`；不存在 → `invalid_grant`。
- 已撤销/过期 → `invalid_grant`。
- 成功：旧会话标记 `revoked_at`，创建新会话，返回新 access + refresh。
- 设备 ID 与 token 中的 `device` 不一致 → 400。

### 3.5 2FA 挑战响应

当用户启用 2FA 且本次登录未提供有效验证码：

```http
HTTP/1.1 400 Bad Request
Content-Type: application/json

{
  "TwoFactorProviders": [0],
  "TwoFactorProviders2": { "0": null },
  "error": "Two factor required.",
  "error_description": "Two factor required."
}
```

`TwoFactorProviders2` 的 value 可为 `null` 或 provider 配置对象；TOTP 为 `null`。

## 4. API 鉴权

- 请求头：`Authorization: Bearer <access_token>`。
- 校验：HS256 签名、`exp`/`nbf`、`sub` 存在、用户存在且 `enabled=1`、JWT `sstamp` 与用户当前 `security_stamp` 一致。
- 失败：`401 {"error":"Unauthorized"}`；安全戳不匹配同样 401（客户端应重新登录）。
- 注入到 `c.set("user", { userId, deviceId, clientId })`。
- 所有资源查询/更新必须带 `user_uuid`；不存在或不属于当前用户一律 404（避免泄露资源存在性）。

## 5. 资料与设备

### 5.1 `GET /api/accounts/profile`

```json
{
  "Id": "<uuid>",
  "Name": "<name>",
  "Email": "<email>",
  "EmailVerified": false,
  "Premium": true,
  "PremiumFromOrganization": false,
  "Culture": "en-US",
  "TwoFactorEnabled": false,
  "Key": "<key>",
  "PrivateKey": "<private key>",
  "SecurityStamp": "<stamp>",
  "Organizations": [],
  "Providers": [],
  "ProviderOrganizations": [],
  "ForcePasswordReset": false,
  "UsesKeyConnector": false,
  "CreationDate": "<ISO>",
  "Object": "profile"
}
```

`PUT/POST /api/accounts/profile`：请求 `{"name":"..."}`，name ≤ 50；返回同一 profile。

### 5.2 `GET /api/accounts/revision-date`

返回毫秒时间戳（number），用于客户端判断是否需要 sync。

### 5.3 `GET /api/devices/knowndevice`（请求头 + 裸布尔）

- 支持查询参数，也兼容 `X-Request-Email`（base64）与 `X-Device-Identifier` 头（M4）。
- 返回 `{"object":"device","known":true|false}`；未知邮箱返回 false。

### 5.4 设备列表/详情

- `GET /api/devices` → `{"data":[{"Id","Name","Type","Identifier","CreationDate"?}],"object":"list","continuationToken":null}`。
- `GET /api/devices/identifier/{id}` → `{"Id","Name","Type","Identifier","Object":"device"}`。
- `PUT/POST /api/devices/identifier/{id}/token` 更新 push token；`/clear-token` 清空。设备必须属于当前用户。

## 6. Vault 接口

### 6.1 `GET /api/sync`

```json
{
  "Profile": { "…见 profile…" },
  "Folders": [ { "Id": "...", "Name": "...", "RevisionDate": "...", "Object": "folder" } ],
  "Ciphers": [ { "…见 cipher…" } ],
  "Collections": [],
  "Policies": [],
  "Sends": [],
  "Domains": { "EquivalentDomains": [], "GlobalEquivalentDomains": [] },
  "Object": "sync"
}
```

### 6.2 Cipher 响应

```json
{
  "Id": "<uuid>",
  "OrganizationId": null,
  "FolderId": "<folder uuid|null>",
  "Type": 1,
  "Name": "<encrypted>",
  "Notes": "<encrypted|null>",
  "Favorite": false,
  "Reprompt": 0,
  "Login": { "uris": [...], "username": "...", "password": "...", "totp": null },
  "Card": null,
  "Identity": null,
  "SecureNote": null,
  "Fields": [],
  "PasswordHistory": [],
  "Attachments": null,
  "RevisionDate": "<ISO>",
  "CreationDate": "<ISO>",
  "DeletedDate": null,
  "Object": "cipher",
  "Edit": true,
  "ViewPassword": true,
  "Key": null
}
```

- 创建/更新请求体为 camelCase（`type`、`name`、`notes`、`favorite`、`folderId`、`login`/`card`/`identity`/`secureNote`、`fields`、`passwordHistory`、`reprompt`、`lastKnownRevisionDate`）。
- 服务端保存 `type/name/notes/favorite/reprompt/folderId` 与 `data`（类型对象）、`fields`、`passwordHistory`。
- 只返回当前用户且 `deleted_at IS NULL` 的条目；回收站相关端点返回 `deleted_at` 非空的条目。
- `folderId` 必须存在且属于当前用户，否则 400。
- `RevisionDate` 使用 `updated_at`；`CreationDate` 使用 `created_at`。

### 6.3 文件夹响应

```json
{ "Id": "<uuid>", "Name": "<encrypted>", "RevisionDate": "<ISO>", "Object": "folder" }
```

列表：`{"data":[...],"object":"list","continuationToken":null}`。

### 6.4 错误

| 场景 | 状态 |
| --- | --- |
| 资源不存在/不属于当前用户 | 404 `{"error":"Not Found"}` |
| 非法 JSON / 字段缺失 | 400 |
| folderId 非法 | 400 |
| 未认证 | 401 |

## 7. 2FA（M3）

- TOTP secret 为 Base32（20 字节），仅服务端保存；`last_used` 记录时间步，防重放。
- `POST /api/two-factor/get-authenticator` 返回 `{authenticator:{enabled,key}, userVerificationToken}`；`userVerificationToken` 由服务端签发（HMAC，5 分钟，绑定 user/key/enabled），激活时校验。
- `POST/PUT /api/two-factor/authenticator` 请求 `{key, token, userVerificationToken}`；校验 TOTP 后写入 `twofactor`。
- `POST /api/two-factor/disable` 请求 `{masterPasswordHash}` 或 `{otp}`；删除 provider。
- `GET /api/two-factor` 返回 `{data:[{Type,Enabled,Object}],object:"list",continuationToken:null}`。
- `POST /api/two-factor/get-recover` 返回 `{code, object:"twoFactorRecover"}`；`POST /api/two-factor/recover` 使用恢复码登录（返回新的两阶段 token）。

## 8. 错误模型与兼容约定

- Identity 错误：`{"error":"<message>"}`；refresh 固定 `invalid_grant`。
- API 错误：`{"error":"<message>"}`；校验失败可附 `issues`。
- 2FA 挑战：HTTP 400 + `TwoFactorProviders` / `TwoFactorProviders2`。
- 所有 JSON 响应 `Content-Type: application/json`；204 响应无 body。
- CORS：允许任意 Origin（个人自托管），允许 `Authorization/Content-Type/Device-Type/Bitwarden-Client-*` 头，预检 204。
- `/api/config` 返回 `environment` 的 `vault/api/identity/notifications` 绝对 URL；`version` 使用兼容版本号（M4 校准）。
- 额外字段允许存在；客户端忽略未知字段。禁止改动已定义字段的大小写。

## 9. 限流（M3）

| 端点 | 键 | 限额（初值） | 窗口 |
| --- | --- | --- | --- |
| `identity/connect/token`（password） | IP | 20 次 | 5 分钟 |
| 同上 | email | 10 次 | 5 分钟 |
| `identity/accounts/prelogin` | IP | 60 次 | 5 分钟 |
| `accounts/register` | IP | 5 次 | 1 小时 |
| `two-factor/*` 验证 | user | 10 次 | 5 分钟 |

超限返回 429，并附 `Retry-After`。实现见 ADR-0005。
