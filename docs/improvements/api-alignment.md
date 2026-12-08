# API 严格对齐规范

- 状态：草案，待审核
- 适用范围：P0 起所有对外 API
- 唯一契约来源：Vaultwarden `~/GitHub/dani-garcia/vaultwarden`（当前 `388b74e`）对应路由源码
- 原则：**字段名、大小写、`object` 值、null 语义、错误结构、HTTP 状态码完全按 Vaultwarden；不保留双写字段，不返回兼容别名。**

## 0. 契约来源（审核时可逐文件对照）

| 内容 | Vaultwarden 源码 |
| --- | --- |
| config / domains / now / version | `src/api/core/mod.rs` |
| token / 2FA 登录流程 | `src/api/identity.rs` |
| profile / accountKeys / kdf | `src/db/models/user.rs` |
| cipher JSON / 类型修正 | `src/db/models/cipher.rs` |
| sync / cipher 路由 | `src/api/core/ciphers.rs` |
| keys / devices / account 路由 | `src/api/core/accounts.rs` |
| 错误结构 / 状态码 | `src/error.rs` |
| 日期格式 | `src/util.rs` 的 `format_date` |
| v2 密钥 schema | `migrations/sqlite/2026-10-09-120000_user_crypto_v2/up.sql` |

## 1. 全局规则

### 1.1 字段与对象

| 规则 | 要求 |
| --- | --- |
| 字段名 | 与 Vaultwarden 响应逐字一致；不再使用自定义 PascalCase 字段 |
| `object` 值 | `profile`、`sync`、`folder`、`list`、`cipherDetails`、`device`、`config`、`keys`、`error`、`domains`、`send`、`attachment` 等 |
| 未知字段 | 不新增 Vaultwarden 之外的业务字段；运维字段只能出现在非客户端端点 |
| null 语义 | 与 Vaultwarden 一致：无值返回 null，不擅自改成 `[]`/`{}`/`""` |
| 数组 | 无数据时按 Vaultwarden 返回 `[]`；仅当 Vaultwarden 明确返回 null 时返回 null |
| 布尔值 | 使用 JSON bool，不使用 0/1 |
| 数字 | 使用 JSON number，不使用数字字符串 |
| 日期 | RFC3339 UTC，**6 位微秒**：`2026-12-07T12:34:56.123456Z`（Vaultwarden `format_date` 行为） |

### 1.2 路由

- 只保留 Vaultwarden 的业务路由；删除当前非 Vaultwarden 的别名。
- 运维健康端点 `/`、`/alive` 保留，但不在客户端契约内。
- P0 路由规范：

| Method | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/accounts/prelogin` | 新增（与 identity 版本等价） |
| POST | `/identity/accounts/prelogin` | 保留 |
| POST | `/identity/connect/token` | 保留 |
| POST | `/identity/accounts/register/finish` | 保留（唯一注册入口） |
| GET/PUT/POST | `/api/accounts/profile` | 保留 |
| GET | `/api/accounts/keys` | 新增 |
| POST | `/api/accounts/keys` | 新增 |
| GET | `/api/accounts/revision-date` | 保留 |
| GET | `/api/devices/knowndevice` | 保留 |
| GET | `/api/devices`、`/api/devices/identifier/{id}` | 保留 |
| PUT/POST | `/api/devices/identifier/{id}/token`、`/clear-token` | 保留 |
| GET | `/api/sync` | 保留 |
| GET/POST | `/api/folders` | 保留 |
| GET/PUT/POST/DELETE | `/api/folders/{id}`、`/delete` | 保留 |
| GET/POST | `/api/ciphers`、`/ciphers/create` | 保留 |
| GET/PUT/POST/DELETE | `/api/ciphers/{id}` | 保留 |
| POST/PUT | `/api/ciphers/{id}/delete`、`/restore`、`/move` | 保留 |
| GET | `/api/settings/domains` | 保留 |
| GET | `/api/version`、`/api/now`、`/api/alive` | 保留 |
| GET | `/api/config` | 保留 |
| GET | `/api/two-factor` | 保留 |
| POST/PUT | `/api/two-factor/get-authenticator`、`/authenticator`、`/disable` | 保留 |
| POST | `/api/two-factor/get-recover`、`/recover` | 保留 |
| POST | `/api/accounts/verify-password`、`/password`、`/kdf`、`/keys`、`/security-stamp`、`/password-hint` | 保留 |

**删除**：根路径 `POST /accounts/register`（当前额外别名）；P0 后注册只走 Vaultwarden 的两个路径。

### 1.3 错误响应

Vaultwarden 普通 API 错误结构：

```json
{
  "message": "<用户可读消息>",
  "validationErrors": { "": ["<消息>"] },
  "errorModel": { "message": "<消息>", "object": "error" },
  "error": "",
  "error_description": "",
  "exceptionMessage": null,
  "exceptionStackTrace": null,
  "innerExceptionMessage": null,
  "object": "error"
}
```

未匹配的 `/api/*` 路由（Vaultwarden `api_not_found`）：

```json
{
  "error": {
    "code": 404,
    "reason": "Not Found",
    "description": "The requested resource could not be found."
  }
}
```

例外（必须保持 Vaultwarden 原样）：

| 场景 | 响应 |
| --- | --- |
| refresh 无效/过期/撤销 | `400 {"error":"invalid_grant"}` |
| 2FA 挑战 | `400` + `TwoFactorProviders` / `TwoFactorProviders2` / `error` / `error_description` |
| 认证失败 | 按 Vaultwarden 对应 `err!` 分支；P0 用契约测试逐端点锁定，不自行统一成 `{error}` |

禁止：

- 返回自定义 `issues` 字段（当前 `{error,issues}` 结构删除）。
- 在 500 响应中返回栈或内部错误。
- 将 Vaultwarden 的 400 改为 422/401，除非该端点 Vaultwarden 本身如此。
- 对已知错误分支，`message` 文案使用 Vaultwarden 英文原文（客户端可能展示）；日志可用中文，但响应文案不能自行改写。

### 1.4 内部实现自由边界

以下属于服务端内部实现，**不要求与 Vaultwarden 相同**，但客户端可见字段必须一致：

- Access token 签名算法（保持 HS256）、密钥管理。
- Refresh token 是否为 JWT（保持不透明随机值 + SHA-256 哈希存储）。
- 密码存储方式（保持 HMAC pepper）。
- 数据库表结构、索引、内部迁移。
- 限流实现（D1 固定窗口）。

客户端可解码的 JWT claims 必须对齐 Vaultwarden 语义：

```json
{
  "nbf": 0,
  "exp": 0,
  "iss": "<origin>|login",
  "sub": "<user uuid>",
  "premium": true,
  "name": "<name>",
  "email": "<email>",
  "email_verified": false,
  "sstamp": "<security stamp>",
  "device": "<device uuid>",
  "devicetype": "<DeviceType 字符串>",
  "client_id": "cli",
  "scope": ["api", "offline_access"],
  "amr": ["Application"]
}
```

> 当前实现缺 `devicetype`，P0 补；`iss` 使用请求 origin（Workers 无固定域名配置时）。

## 2. 身份端点

### 2.1 `POST /api/accounts/prelogin` / `/identity/accounts/prelogin`

请求：

```json
{ "email": "user@example.com" }
```

成功响应（**仅此结构，无 `Object`、无 PascalCase**）：

```json
{
  "kdf": 0,
  "kdfIterations": 600000,
  "kdfMemory": null,
  "kdfParallelism": null,
  "kdfSettings": {
    "iterations": 600000,
    "kdfType": 0,
    "memory": null,
    "parallelism": null
  },
  "salt": null
}
```

- 已知用户返回其 `client_kdf_*`；未知邮箱按 Vaultwarden `unknown_email_kdf` 的确定性哈希从常见配置中选择（默认 600,000 权重更高，但也可能是 100,000、5,000 或 Argon2id 组合），不能一律硬编码 600,000。
- email：`trim().toLowerCase()`。
- 错误：按 Vaultwarden 的 rate limit / 参数错误结构；不得返回自定义 `Object:"prelogin"`。

### 2.2 `POST /identity/connect/token`

请求保持 `application/x-www-form-urlencoded`，兼容 camel/snake 字段。

成功（password / refresh）字段严格按 Vaultwarden：

```json
{
  "access_token": "<JWT>",
  "expires_in": 7200,
  "token_type": "Bearer",
  "refresh_token": "<opaque>",
  "PrivateKey": "<encrypted private key|null>",
  "Kdf": 0,
  "KdfIterations": 600000,
  "KdfMemory": null,
  "KdfParallelism": null,
  "ForcePasswordReset": false,
  "MasterPasswordPolicy": null,
  "scope": "api offline_access",
  "AccountKeys": { "...": "见 2.3" },
  "UserDecryptionOptions": {
    "HasMasterPassword": true,
    "MasterPasswordUnlock": {
      "Kdf": { "KdfType": 0, "Iterations": 600000, "Memory": null, "Parallelism": null },
      "MasterKeyEncryptedUserKey": "<key>",
      "MasterKeyWrappedUserKey": "<key>",
      "Salt": "user@example.com"
    },
    "Object": "userDecryptionOptions"
  },
  "Key": "<key>",
  "TwoFactorToken": "<optional>"
}
```

规则：

- `Key` 仅在 `key` 非空时返回；`AccountKeys` 在 `private_key` 为空时为 `null`。
- 删除当前自定义字段 `ResetMasterPassword`（Vaultwarden 当前版本不返回）。
- `MasterPasswordPolicy` 无策略时为 `null`；有策略时按 Vaultwarden 结构。
- 2FA 成功且需要 remember 时返回 `TwoFactorToken`（P2 实现前不返回该字段）。
- refresh 成功只返回 `refresh_token`、`access_token`、`expires_in`、`token_type`、`scope`。

`AccountKeys` 结构（与 Vaultwarden `account_keys_json` 一致）：

```json
{
  "publicKeyEncryptionKeyPair": {
    "wrappedPrivateKey": "<privateKey>",
    "publicKey": "<publicKey>",
    "signedPublicKey": null,
    "object": "publicKeyEncryptionKeyPair"
  },
  "securityState": null,
  "signatureKeyPair": null,
  "object": "privateKeys"
}
```

v2 账户时：

```json
{
  "publicKeyEncryptionKeyPair": {
    "wrappedPrivateKey": "<privateKey>",
    "publicKey": "<publicKey>",
    "signedPublicKey": "<signedPublicKey>",
    "object": "publicKeyEncryptionKeyPair"
  },
  "securityState": { "securityState": "<...>", "securityVersion": 2 },
  "signatureKeyPair": {
    "wrappedSigningKey": "<...>",
    "verifyingKey": "<...>",
    "object": "signatureKeyPair"
  },
  "object": "privateKeys"
}
```

> v2 具体字段名以 Vaultwarden `User::account_keys_json` 与 `UserSignatureKeyPair::to_json` 为准；P0 实现前用源码/契约测试锁定。

### 2.3 注册请求

保留 Vaultwarden 新旧两种注册请求体：

- 旧格式：`masterPasswordHash`、`key`、`privateKey`、`publicKey`、`kdfType`、`kdfIterations`、`kdfMemory`、`kdfParallelism`。
- 新格式：`masterPasswordAuthentication`、`masterPasswordUnlock`、`accountKeys`（含 v2 `publicKeyEncryptionKeyPair`、`signatureKeyPair`、`securityState`）。
- 响应：`{"object":"register","captchaBypassToken":""}`（与当前/CLI 兼容，P0 契约测试锁定）。

## 3. Profile / Keys

### 3.1 `GET /api/accounts/profile`

字段严格使用 Vaultwarden lowercase：

```json
{
  "_status": 1,
  "accountKeys": { "...": "见 2.2" },
  "id": "<uuid>",
  "name": "<name>",
  "email": "<email>",
  "emailVerified": false,
  "premium": true,
  "premiumFromOrganization": false,
  "culture": "en-US",
  "twoFactorEnabled": false,
  "key": "<key>",
  "privateKey": "<privateKey>",
  "securityStamp": "<stamp>",
  "organizations": [],
  "organizationsNew": [],
  "providers": [],
  "providerOrganizations": [],
  "forcePasswordReset": false,
  "avatarColor": null,
  "usesKeyConnector": false,
  "creationDate": "<RFC3339 微秒>",
  "object": "profile"
}
```

- `PUT/POST /api/accounts/profile` 请求 `{"name":"..."}`，name ≤50；返回同一结构。
- 不再返回 PascalCase `Id/Name/...`。

### 3.2 `GET /api/accounts/keys`

```json
{
  "key": "<key|null>",
  "publicKey": "<publicKey|null>",
  "privateKey": "<privateKey|null>",
  "accountKeys": { "...": "见 2.2 或 null" },
  "object": "keys"
}
```

- 无 key pair：Vaultwarden 返回 404（SDK 据此判断无密钥）；P0 对齐。
- `POST /api/accounts/keys` 请求/响应按 Vaultwarden：`publicKey`、`encryptedPrivateKey`、`accountKeys`、`userKeyId`；响应同上。
- 已存在 key pair 时 POST 返回错误（Vaultwarden 行为），不实现“静默覆盖”。

## 4. Sync

`GET /api/sync` 响应字段严格 lowercase：

```json
{
  "profile": { "...": "见 3.1" },
  "folders": [ { "id": "...", "revisionDate": "...", "name": "...", "object": "folder" } ],
  "collections": [],
  "policies": [],
  "policiesNew": [],
  "ciphers": [ { "...": "见 5.1" } ],
  "domains": {
    "equivalentDomains": [],
    "globalEquivalentDomains": [],
    "object": "domains"
  },
  "sends": [],
  "userDecryption": {
    "masterPasswordUnlock": {
      "kdf": { "kdfType": 0, "iterations": 600000, "memory": null, "parallelism": null },
      "masterKeyEncryptedUserKey": "<key>",
      "masterKeyWrappedUserKey": "<key>",
      "salt": "<email>",
      "containedKeyId": null
    }
  },
  "object": "sync"
}
```

规则：

- `excludeDomains=true` → `domains: null`。
- P0 阶段 `collections/policies/policiesNew/sends` 为空数组；结构与字段名必须保留。
- `userDecryption` 可选字段 `userKeyId`、`v2UpgradeToken`、`webAuthnPrfOptions` 仅在存在时返回。
- 不再返回 PascalCase `Profile/Folders/Ciphers/...`。

## 5. Vault 响应

### 5.1 Cipher

```json
{
  "object": "cipherDetails",
  "id": "<uuid>",
  "type": 1,
  "creationDate": "...",
  "revisionDate": "...",
  "deletedDate": null,
  "reprompt": 0,
  "organizationId": null,
  "key": null,
  "attachments": null,
  "organizationUseTotp": true,
  "collectionIds": [],
  "name": "<encrypted>",
  "notes": null,
  "fields": null,
  "passwordHistory": null,
  "folderId": null,
  "favorite": false,
  "archivedDate": null,
  "edit": true,
  "viewPassword": true,
  "permissions": { "delete": true, "restore": true },
  "login": { "uris": [], "username": "...", "password": "...", "totp": null },
  "secureNote": null,
  "card": null,
  "identity": null,
  "sshKey": null,
  "bankAccount": null,
  "driversLicense": null,
  "passport": null
}
```

要求：

- 不返回 PascalCase `Id/Name/Object/CreationDate/...`。
- `fields`/`passwordHistory`：数据库中为 NULL 时返回 `null`，不为空数组；与 Vaultwarden 一致。
- `login` 类型需要 Vaultwarden 的兼容修正：
  - 顶层 `uri` 取 `uris[0].uri`（无则 null）；
  - `uris[].match` 为字符串时转换为数字或 null；
  - `passwordRevisionDate` 按 RFC3339 微秒格式化；
  - secureNote 无有效 `type` 时返回 `{"type":0}`；
  - SSH 缺少必要字段时类型对象返回 null。
- 新类型 6/7/8（bankAccount/driversLicense/passport）在 P0 契约中支持，响应包含对应字段；P2 补导入/编辑体验。
- blob 加密条目返回 `data`（原样字符串），同时结构化字段为 null、`name` 为 null；不能把 `data` 丢弃。
- `object` 值必须是 `cipherDetails`，不是 `cipher`。

### 5.2 Folder

```json
{ "id": "<uuid>", "revisionDate": "...", "name": "<encrypted>", "object": "folder" }
```

列表：`{"data":[...],"object":"list","continuationToken":null}`。

### 5.3 Device

```json
{
  "id": "<uuid>",
  "name": "macos",
  "type": 24,
  "identifier": "<uuid>",
  "creationDate": "...",
  "lastActivityDate": "...",
  "isTrusted": false,
  "object": "device"
}
```

设备列表包装为 `{"data":[...],"continuationToken":null,"object":"list"}`；列表项额外包含 `devicePendingAuthRequest`、`encryptedPublicKey`、`encryptedUserKey`（P0 可返回 null/false 默认值，字段必须存在）。`GET /api/devices/knowndevice` 返回**裸布尔值** `true`/`false`，只读取 `X-Request-Email`（base64url）与 `X-Device-Identifier` 头，不支持 query 参数回退。

## 6. Config / 元信息

`GET /api/config` 必须返回完整结构（值可与 Vaultwarden 不同，但字段/层级一致）：

```json
{
  "version": "2026.6.0",
  "gitHash": null,
  "server": { "name": "Cloudwarden", "url": "<project url>" },
  "settings": {
    "disableUserRegistration": false,
    "suppressOnboardingInterstitials": false
  },
  "environment": {
    "vault": "<origin>",
    "api": "<origin>/api",
    "identity": "<origin>/identity",
    "notifications": "<origin>/notifications",
    "sso": "",
    "cloudRegion": null,
    "fillAssistRules": null
  },
  "push": { "pushTechnology": 0, "vapidPublicKey": null },
  "featureStates": { "pm-19148-innovation-archive": true },
  "communication": null,
  "object": "config"
}
```

- `version` 用于客户端兼容判断，默认上报与 Vaultwarden 相同的兼容版本（当前 `2026.6.0`）；P1 可配置。
- `settings.disableUserRegistration` 与 P1 注册开关联动。
- `GET /api/version` 返回版本字符串；`GET /api/now` 返回 RFC3339 微秒时间。
- `GET /api/accounts/revision-date` 返回 **JSON 数字**（Unix 毫秒，`timestamp_millis`），不是对象或日期字符串。
- `GET /api/settings/domains` 字段 lowercase：`equivalentDomains`、`globalEquivalentDomains`、`object:"domains"`；`POST/PUT` 请求字段为 `equivalentDomains`/`excludedGlobalEquivalentDomains`，成功返回 `{}`。

## 7. 状态码

| HTTP | 使用场景 |
| --- | --- |
| 200 | 成功（含大部分登录成功） |
| 204 | 无响应体的删除/清空操作 |
| 400 | 参数错误、凭据错误、refresh `invalid_grant`、2FA 挑战 |
| 401 | 未认证/令牌无效/限流认证失败（按 Vaultwarden 端点行为） |
| 403 | 禁止操作（如注册关闭、策略限制） |
| 404 | 资源不存在/不属于当前用户；`/api` 未匹配路由使用 Vaultwarden 嵌套 error |
| 409 | 不使用：Vaultwarden 的重复注册与 `lastKnownRevisionDate` 过期均返回 400，P0 对齐为 400 |
| 413 | 请求体超限（Cloudwarden 运维层，Vaultwarden 不特别定义） |
| 429 | 限流 |
| 500 | 未预期异常，固定 `{"error":"Internal Server Error"}`（Vaultwarden 不暴露栈） |

P0 契约测试必须逐端点锁定状态码；不得沿用“所有业务错误都 400/404”的粗略约定。

## 8. 破坏性变更与测试

P0 一次性切换意味着：

1. 现有 `protocol.md` 的 PascalCase/自定义字段全部重写。
2. M1–M4 测试中的响应断言改为 Vaultwarden 字段；新增 golden fixtures。
3. E2E 脚本改走 `/identity/accounts/register/send-verification-email` + `/identity/accounts/register/finish`。
4. CLI E2E 必须继续通过；Desktop/Extension/Mobile 冒烟结果纳入 P0 门禁。
5. 不保留旧字段的“兼容开关”；如需灰度，只能通过部署版本切换，不能在同一个响应中双写。

### 验收

- [ ] 每个 P0 端点的响应与 Vaultwarden 对应源码字段集合一致（允许 Cloudwarden 特有值，不允许缺少/多出业务字段）。
- [ ] 错误结构与状态码逐端点断言。
- [ ] 日期格式 6 位微秒。
- [ ] CLI + 至少 Desktop 客户端通过登录/sync/CRUD。
- [ ] 代码中不存在 `Id/Name/Profile/Ciphers/Delete: true` 等旧响应字段。
