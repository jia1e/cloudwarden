# P3 设备授权与紧急访问实现说明

- 状态：已实现（分支 `feat/p3-auth`）
- 契约基准：Vaultwarden `388b74e`（`accounts.rs` Auth Requests、`emergency_access.rs`、两个 model 文件）
- 迁移：`migrations/0006_auth_requests_emergency.sql`
- 测试：`tests/p3-auth-requests.spec.ts`、`tests/p3-emergency-access.spec.ts`

## 1. Auth Requests（设备授权）

### 端点

| Method | 路径 | 鉴权 | 行为 |
| --- | --- | --- | --- |
| POST | `/api/auth-requests` | 匿名 | 校验 email、设备归属与 Device-Type，创建请求 |
| GET | `/api/auth-requests/:id` | Bearer | 仅请求所属用户可见 |
| PUT | `/api/auth-requests/:id` | Bearer | 批准或拒绝；批准必须校验主密码哈希 |
| GET | `/api/auth-requests/:id/response?code=` | 匿名 | 轮询授权结果；校验 accessCode/IP/Device-Type |
| GET | `/api/auth-requests` | Bearer | 与 pending 等价 |
| GET | `/api/auth-requests/pending` | Bearer | 未批准且未过期请求 |

### 状态与安全

- 表 `auth_requests` 保存请求设备、类型、公钥、request_approved/approved_at、
  key、masterPasswordHash、authentication_date、IP 等字段。
- `accessCode` 只保存 SHA-256 摘要，比较使用常量时间比较；请求 15 分钟过期。
- 批准请求必须来自当前登录设备（`deviceIdentifier == JWT.device`），并校验
  用户主密码哈希；批准结果落库后由匿名响应端点轮询取回，**不依赖 WebSocket**。
- 登录端点接受 `authRequest` 表单字段：此时 `password` 字段是 accessCode，
  服务端校验批准状态、5 分钟登录窗口、IP、accessCode，并在通过 2FA 后原子
  写入 `authentication_date`，保证一次授权只能登录一次。
- 拒绝会删除记录；拒绝响应仍按 Vaultwarden 返回 `responseDate` 与
  `requestApproved:false`。

## 2. Emergency Access（紧急访问）

### 端点

`GET /api/users/:id/public-key`（确认联系人时获取被授权人 RSA 公钥）、
`GET /api/emergency-access/trusted`、`/granted`、`GET/PUT/POST/DELETE
/api/emergency-access/:id`、`/invite`、`/:id/reinvite`、`/:id/accept`、
`/:id/confirm`、`/:id/initiate`、`/:id/approve`、`/:id/reject`、`/:id/view`、
`/:id/takeover`、`/:id/password`、`/:id/policies`。

### 状态机

```
Invited(0) → Accepted(1) → Confirmed(2)
                              ↓ grantee initiate
                    RecoveryInitiated(3)
                       ↓ grantor approve / 等待期结束（惰性）
                    RecoveryApproved(4)
```

- 等待期 1–90 天。Workers 没有长驻定时任务，读路径/访问动作会把超过等待期的
  `RecoveryInitiated` 惰性提升为 `RecoveryApproved`（等价于 Vaultwarden 的
  `emergency_request_timeout_job`）。
- 确认联系人由 Web 控制台在客户端完成：输入主密码解密 grantor user key，
  通过 `/api/users/:id/public-key` 获取 grantee 公钥，使用 RSA-2048/OAEP-SHA1
  加密为 EncString type 4，再提交 `{ key }`；服务端只保存 `key_encrypted`。
- `view` 仅对 View 类型、已批准记录返回 grantor 的 ciphers 与加密 key；
  未批准时只返回 400，不泄露任何 vault 内容。
- `takeover` 仅对 Takeover 类型、已批准记录返回 grantor 的 KDF 参数、
  `keyEncrypted` 与 `salt`；密钥不在服务端解密。
- `password` 在 Takeover 已批准后可用，支持
  `authenticationData`/`unlockData` 与旧版扁平字段；更新 grantor 密码哈希、
  userKey，删除 2FA 并撤销会话。

### 邮件限制

Cloudwarden 支持 Resend（推荐）或 HTTP 邮件网关，二者配置任一即可：

- `MAIL_ENABLED=true` + `RESEND_API_KEY` + `MAIL_FROM`：邀请、恢复通知和注册/改邮箱共用 Resend。
- `MAIL_ENABLED=true` + `MAIL_WEBHOOK_URL`：接入任意 HTTP 邮件网关（优先于 Resend）。
- 未配置时 `invite`、`reinvite` 返回
  `400 {"message":"Email is not configured on this server"}`，不会静默创建用户看不到的邀请。
- 邀请邮件包含 `/#/accept-emergency?id=...&token=...` 链接；恢复通知邮件在未配置时跳过
  （与 Vaultwarden `if CONFIG.mail_enabled()` 一致），已登录用户状态机仍可用。

### 与 Vaultwarden 请求体的兼容取舍

- `accept` 在已登录用户邮箱与邀请邮箱一致时可不带邮件 token；带 token 时
  仍做 HMAC 签名、请求 id、邀请邮箱、grantor 名称/邮箱的完整校验。
- `initiate`/`approve`/`reject` 的通知邮件为 best-effort，不阻塞状态迁移。
- Auth Request 批准额外校验请求体中的 `masterPasswordHash`（Vaultwarden 仅
  存储不校验）；这是 P3 对“批准需密码”的安全加固。

## 3. 删除清理

账户删除路径会清理该用户的 `auth_requests` 与
`emergency_access`（grantor 或 grantee 任一侧），避免悬空授权。
