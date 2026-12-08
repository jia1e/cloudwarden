# P4：已实现接口与 Vaultwarden 一致性审计

- 日期：2026-12-08
- 审计对象：Cloudwarden 当前已规划并实现的 P0–P3 客户端 API
- 对照源：
  - Vaultwarden：`~/GitHub/dani-garcia/vaultwarden`，`388b74e`
  - Bitwarden iOS 2026.11 客户端源码：`bitwarden/ios`（用于确认请求字段、响应解码和附件保存流程）
- 原则：以 Vaultwarden 的字段名、`object`、null/数组语义、HTTP 状态码和错误结构为唯一契约；本轮不再为错误增加自定义别名或兜底字段。

## 1. 结论摘要

附件上传本身已成功（R2 对象、附件元数据和 `POST /api/ciphers/{id}/attachment/{attachmentId}` 均返回 200），但 iOS 在“完成/保存 cipher”阶段仍可能失败。服务端日志确认：

```text
POST /api/ciphers/{id}/attachment/v2                 200
POST /api/ciphers/{id}/attachment/{attachmentId}     200
PUT  /api/ciphers/{id}                               200
```

因此不是上传网络失败或权限 401，而是客户端渲染/保存完成阶段对服务端响应或更新语义不满意。本轮对照 Vaultwarden 修复了以下会影响该路径的差异，并移除了上一轮为定位问题加入的非 Vaultwarden 兼容逻辑。

## 2. 本轮修复

| # | 接口/逻辑 | 之前 | Vaultwarden | 本轮处理 |
| --- | --- | --- | --- | --- |
| 1 | `POST /api/ciphers/{id}/attachment/{attachmentId}` | 接受 `data` 以外的 `file`/任意 File 字段和 octet-stream | 只接受 multipart `data`（可选 `key`） | 删除额外字段/octet-stream 兼容，只保留 `data` |
| 2 | `POST /api/sends/{id}/file/{fileId}` | 同上有额外文件字段兼容 | 只接受 `data` | 恢复只接受 `data` |
| 3 | `PUT /api/ciphers/{id}` 的 `attachments2` | 完全忽略 | 更新已存在附件的 `key`/`fileName`；缺失附件警告跳过；跨 cipher 附件停止 | 已实现 `updateAttachmentMetadata`，并在返回 cipher 前应用 |
| 4 | 附件 JSON 的 `url` | `origin/api/ciphers/{cipher}/attachment/{id}/download` | 同步响应中为 `origin/attachments/{cipher}/{id}` | 改为 Vaultwarden URL，并新增根路径 `GET /attachments/{cipherId}/{attachmentId}` 鉴权下载路由 |
| 5 | `lastKnownRevisionDate` | 非法日期返回 400，任何落后都返回 400 | 非法日期仅告警并忽略；服务端时间领先客户端超过 1 秒才拒绝 | 改为 Vaultwarden 语义 |
| 6 | `/api/accounts/prelogin/password` | 额外挂载了 API 前缀别名 | Vaultwarden 只有 `/identity/accounts/prelogin/password` | 删除 `/api` 下的非 Vaultwarden 别名，保留 identity 路径 |

## 3. 路由与逻辑对照

### 3.1 Identity / 注册 / 登录

| 端点 | Cloudwarden | Vaultwarden | 结论 |
| --- | --- | --- | --- |
| `POST /identity/accounts/prelogin` | 已实现 | 已实现 | 请求 `{email}`；响应 `kdf/kdfIterations/kdfMemory/kdfParallelism/kdfSettings/salt` |
| `POST /identity/accounts/prelogin/password` | 已实现 | 已实现 | 同一 prelogin handler |
| `POST /identity/connect/token` | 已实现 | 已实现 | password/refresh token、2FA 挑战、错误结构按 Vaultwarden |
| `POST /identity/accounts/register/finish` | 已实现 | 已实现 | 注册主体路径 |
| `POST /identity/accounts/register/send-verification-email` | 已实现 | 已实现 | 未配置邮件时直接返回 token（Vaultwarden 同分支） |
| `POST /identity/accounts/register/verification-email-clicked` | 已实现 | 已实现 | 校验 token/email |
| `/identity/accounts/register` | 已删除 | 无 | 2026-12-08 删除旧入口 |
| `/api/accounts/register` | 已删除 | 无 | 2026-12-08 删除旧入口 |

注册请求字段已按 Vaultwarden 支持：

- 当前格式：`masterPasswordAuthentication` + `masterPasswordUnlock` + `userAsymmetricKeys`
- 旧格式：`masterPasswordHash` + `userSymmetricKey` + `userAsymmetricKeys`
- 当前格式的 `masterPasswordAuthenticationHash` / `masterKeyWrappedUserKey`
- v2：`accountKeys.publicKeyEncryptionKeyPair` / `signatureKeyPair` / `securityState`

上一轮发现的 iOS 私有键问题已修复：`userAsymmetricKeys` 不再被忽略，注册后 `private_key/public_key` 正确落库；旧的空密钥账号已清理。

### 3.2 账户 / 设备 / profile

| 端点 | 状态 |
| --- | --- |
| `GET /api/accounts/profile` | 字段集合与 Vaultwarden `ProfileResponseModel` 对齐：`id/name/email/emailVerified/premium/premiumFromOrganization/culture/twoFactorEnabled/securityStamp/key/privateKey/accountKeys/organizations/object`；沙箱环境 `organizations` 为 `[]` |
| `PUT/POST /api/accounts/profile` | 支持 Vaultwarden 的 name/culture 更新；返回 profile |
| `GET /api/accounts/revision-date` | 返回 `{object:"profile", revisionDate:<ms>}` |
| `GET/POST /api/accounts/keys` | v1/v2 account keys 读写 |
| `GET /api/devices`、`GET /api/devices/identifier/{id}` | 返回 device JSON |
| `PUT/POST /api/devices/identifier/{id}/token` | 更新 push token，204 |
| `PUT/POST /api/devices/identifier/{id}/clear-token` | 清 token，204 |
| `GET /api/devices/knowndevice` | 依据 `X-Request-Email`/`X-Device-Identifier` 返回布尔 |

### 3.3 Sync / cipher / folder

| 端点 | 状态 |
| --- | --- |
| `GET /api/sync` | 返回 `profile/ciphers/folders/collections/domains/object` 等 Vaultwarden 结构；无组织时为 `collections:[]` |
| `GET /api/ciphers` | `{data,object:"list",continuationToken:null}` |
| `POST /api/ciphers`、`POST /api/ciphers/create` | 支持 login/secureNote/card/identity/sshKey/bankAccount/driversLicense/passport 与 blob `data` |
| `GET/PUT/POST /api/ciphers/{id}` | 更新支持 `attachments2`；`GET` 返回完整 cipherDetails |
| `DELETE /api/ciphers/{id}` | 清理附件 R2 后删除，204 |
| `POST/PUT /api/ciphers/{id}/delete`、`/restore`、`/archive`、`/unarchive` | 软删除/恢复/归档 |
| `DELETE /api/ciphers`、`POST/PUT /api/ciphers/delete` | 批量软删除 |
| `POST/PUT /api/ciphers/move` | 批量移动文件夹 |
| `POST /api/ciphers/import` | 导入 cipher |
| `POST /api/ciphers/purge` | 永久清空 |
| `GET/POST /api/folders`、`GET/PUT/POST/DELETE /api/folders/{id}` | 文件夹 CRUD；删除前清理映射 |
| `GET /api/settings/domains`、`POST/PUT` | 等价域设置 |

Cipher JSON 与 Vaultwarden `Cipher::to_json` 对齐：

- `object:"cipherDetails"`，日期 6 位微秒 UTC
- `attachments` 无附件为 `null`，有附件为数组
- `fields`/`passwordHistory` 无值为 `null`
- `permissions:{delete,restore}`、`organizationUseTotp:true`、`collectionIds:[]`
- 仅对应类型的 `login/card/...` 非 null，其余为 null
- v1 不返回 `data`；v2 blob 才返回 `data` 且 `name:null`

### 3.4 附件

| 端点 | 状态 |
| --- | --- |
| `POST /api/ciphers/{id}/attachment/v2` | 登记附件，返回 `object:"attachment-fileUpload"`、`attachmentId`、`fileUploadType:0`、`url:/ciphers/{id}/attachment/{aid}`、`cipherResponse` |
| `POST /api/ciphers/{id}/attachment/{attachmentId}` | 只接受 multipart `data`；大小与元数据允许 1 MiB 偏差；写 R2；200 空体 |
| `POST /api/ciphers/{id}/attachment` | legacy multipart：`data` + `key`，创建元数据并上传 |
| `GET /api/ciphers/{id}/attachment/{attachmentId}` | 附件 JSON，下载 URL 走根路径 `/attachments/...` |
| `GET /api/ciphers/{id}/attachment/{attachmentId}/download` | 鉴权代理下载 |
| `GET /attachments/{cipherId}/{attachmentId}` | 新增，与 Vaultwarden 同步 JSON 中的附件 URL 对齐 |
| `DELETE /api/ciphers/{id}/attachment/{attachmentId}`、`POST .../delete` | 删除元数据+R2 对象 |

### 3.5 Sends

| 端点 | 状态 |
| --- | --- |
| `GET /api/sends`、`GET /api/sends/{id}` | Send JSON |
| `POST /api/sends` | 文本 Send |
| `POST /api/sends/file/v2` | 文件 Send 元数据，返回直接上传 URL |
| `POST /api/sends/{id}/file/{fileId}` | 只接受 multipart `data`；文件名/大小/access token 校验 |
| `POST /api/sends/access`、`POST /api/sends/access/file/{fileId}` | 匿名访问及短期下载 token |
| `GET /api/sends/{id}/{fileId}` | 短期 token 下载 |
| `PUT /api/sends/{id}`、`DELETE /api/sends/{id}`、`PUT .../remove-password` | 更新/删除/移除密码 |

### 3.6 2FA / 账户安全

| 端点 | 状态 |
| --- | --- |
| `GET /api/two-factor` | 已启用 provider 列表 |
| `POST/PUT /api/two-factor/get-authenticator`、`/authenticator`、`/disable` | TOTP |
| `POST /api/two-factor/get-recover`、`/recover` | 恢复码 |
| `POST /api/two-factor/send-email-login`、`/send-email`、`/get-email`、`PUT/DELETE /two-factor/email` | 明确 501：邮件供应商未接入 |
| `POST /api/accounts/verify-password` | 校验主密码哈希 |
| `POST /api/accounts/password` | 修改密码并轮换 security stamp |
| `POST /api/accounts/kdf` | 修改 KDF |
| `POST /api/accounts/security-stamp` | 轮换 security stamp |
| `POST /api/accounts/password-hint` | 更新 hint |

### 3.7 Auth Requests / Emergency Access

- `POST /api/auth-requests`、`GET /api/auth-requests/pending`、`GET /api/auth-requests`、`GET/PUT /api/auth-requests/{id}`、`GET /api/auth-requests/{id}/response` 已按 Vaultwarden 的 `masterPasswordHash`、`deviceIdentifier`、`requestApproved` 语义实现。
- Emergency Access 的 trusted/granted 列表、invite、accept/approve/reject/view/takeover 路径已实现；邮件未配置时邀请明确失败。

## 4. 错误、状态码与日期

- 普通 API 错误使用 Vaultwarden `ErrorModel`：`message`、`validationErrors`、`errorModel`、`error`、`error_description`、`exceptionMessage`、`exceptionStackTrace`、`innerExceptionMessage`、`object:"error"`。
- 未匹配 `/api/*` 返回 Vaultwarden 嵌套 404 `{error:{code,reason,description}}`。
- 删除/清空/部分更新使用 204；创建/更新返回 JSON；附件上传成功 200 空体。
- 日期统一 RFC3339 UTC，6 位微秒。
- 已修正 `lastKnownRevisionDate`：无法解析时忽略而不是 400，服务端时间领先超过 1 秒才拒绝。

## 5. 仍存在的差异（明确不伪装为已对齐）

1. `/identity/accounts/register` 和 `/api/accounts/register` 已删除；注册只保留 Vaultwarden 的 `send-verification-email` / `verification-email-clicked` / `finish`。
2. 未实现邮件服务，因此邮箱验证、邮箱 2FA、找回密码邮件、Emergency Access 邮件邀请均返回明确 501/错误，而不是 Vaultwarden 的邮件成功路径。
3. 组织/集合/SSO/通知 WebSocket 不在 P0–P3 个人 Vault 范围；组织相关响应字段为个人 vault 的空值。
4. 图标服务 `/icons/{host}/icon.png` 未实现；iOS 请求会得到 404，当前作为非阻塞降级处理。
5. Cipher 的组织转移/管理员附件接口未实现；个人 cipher 的 `organizationId` 仅接受 null。

## 6. 注册邮件与 Web Vault（本轮新增）

### 6.1 注册策略

- `SIGNUPS_ALLOWED`、`SIGNUPS_DOMAINS_WHITELIST` 保持 Vaultwarden 语义。
- `SIGNUPS_VERIFY=true` 时注册必须完成邮件验证：
  1. `send-verification-email` 发送 30 分钟 token 链接，并返回 `204`；
  2. 链接进入 Web Vault `/#/finish-signup/?email=...&token=...&fromEmail=true`；
  3. `verification-email-clicked` 校验 token；
  4. `register/finish` 必须携带 `emailVerificationToken`，用户落库时写入 `verified_at`。
- 邮件通过 Resend SDK 发送；`MAIL_ENABLED=true`、`RESEND_API_KEY`、`MAIL_FROM` 缺一不可。邮件发送失败返回 503，不静默放行。
- 旧 `/identity/accounts/register`、`/api/accounts/register` 已删除。

### 6.2 Web Vault

- 前端代码不进入仓库；`scripts/web-vault/prepare.mjs` 按版本下载 Vaultwarden 官方 patch 产物，校验 SHA256，去除 source map，生成 `web-vault-dist/`。
- 使用 **Workers Static Assets** 托管，不使用 R2；`run_worker_first` 保留 `/api/*`、`/identity/*`、`/attachments/*`、`/icons/*`、`/notifications/*` 给 Worker。
- 为降低部署体积，默认仅保留 `en/en_GB/en_IN/zh_CN/zh_TW` 语言包；`WEB_VAULT_ALL_LOCALES=true` 可保留全部。
- 不包含 Vaultwarden 管理员页面；Web Vault 产物本身只含用户端 SPA。

## 7. 验证

- 本轮全量测试：见提交时输出；新增/更新覆盖：
  - iOS 注册 `userAsymmetricKeys`/`userSymmetricKey`
  - `attachments2` 更新附件 key/fileName
  - Vaultwarden 格式附件 URL
  - `lastKnownRevisionDate` 1 秒容忍和非法日期忽略
  - 仅 multipart `data` 的附件/Sends 上传
- 生产日志已确认附件元数据创建、文件上传、cipher PUT 均为 200；若 iOS 仍报错，需要客户端错误详情（错误文本/分享日志）才能区分响应解码与本地解密。

## 8. 相关提交

- `560e605` iOS 注册三段流程
- 邮件验证（Resend）与 Web Vault（Workers Static Assets + `prepare.mjs`）
- `b72e084` 认证哈希别名
- `0a0b9ab` iOS 注册密钥字段 / SDK prelogin
- 本轮提交：附件/PUT 对齐（见 git log）
