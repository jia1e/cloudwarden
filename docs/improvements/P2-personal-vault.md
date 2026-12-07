# P2：个人 Vault 体验与账号生命周期

- 状态：草案，待审核
- 目标：补齐个人用户高频能力，使 Cloudwarden 不再只是“能登录、能 sync”
- 前提：P0 API 契约已稳定；P1 已可公网部署
- 估算：13–18 人日（不含邮件供应商接入等待）

## 1. 范围

### 1.1 包含

1. 账号生命周期：头像、API key、邮箱变更/验证、账户删除、密码重置入口。
2. 密码/KDF 请求结构对齐 Vaultwarden（`authenticationData` / `unlockData`）。
3. Cipher 扩展：导入、partial update、归档/取消归档、purge、批量恢复、类型 6–8。
4. 等价域名写入与真实数据。
5. 2FA：remember device、邮箱 2FA、设备验证设置、OTP 请求/校验。
6. 设备 push token 存储（不接推送中继，条件项）。
7. 邮件基础设施（条件项，未定供应商时不做门禁）。

### 1.2 不包含

- 组织邀请、集合、共享 cipher（P4）。
- WebAuthn/Passkey、Duo、YubiKey（P4）。
- 管理后台、事件日志、SSO（P4）。
- 附件/Sends/通知（P3）。

## 2. 重要修正：不实现“服务端 KDF 自动升级”

上一版改进计划中的“KDF 自动升级”需要修正：

- Vaultwarden 的 `check_persist_kdf_upgrade` 升级的是**服务端密码哈希 PBKDF2 迭代数**（`users.password_iterations`），不是客户端 KDF。
- Cloudwarden 按 ADR-0001 不做服务端 PBKDF2，只做 HMAC pepper，因此**没有可升级的服务端迭代数**。
- 客户端 KDF 变更已经由 `POST /accounts/kdf` 支持；P2 只做请求/校验结构与 Vaultwarden 对齐。

**结论**：P2 不新增“服务端自动升级”行为；不为了对齐而引入违反免费版 CPU 约束的慢哈希。

## 3. 账号生命周期端点

所有端点严格按 Vaultwarden 字段/错误/状态码，禁止双写。

| Method | 端点 | 关键请求 | 响应/行为 |
| --- | --- | --- | --- |
| PUT | `/api/accounts/avatar` | `{"avatarColor":"#RRGGBB"}` | 返回完整 profile（lowercase）；长度非 7 返回 400 |
| POST | `/api/accounts/api-key` | `PasswordOrOtpData` | `{"apiKey":"...","revisionDate":"...","object":"apiKey"}` |
| POST | `/api/accounts/rotate-api-key` | `PasswordOrOtpData` | 同上，强制轮换 |
| POST | `/api/accounts/email-token` | `{masterPasswordHash,newEmail}` | 发送验证码到新邮箱；不直接改邮箱 |
| POST | `/api/accounts/email` | `{masterPasswordHash,newEmail,key,newMasterPasswordHash,token}` | 校验 token 后变更邮箱；撤销旧会话 |
| POST | `/api/accounts/verify-email` | 空 | 发送当前邮箱验证邮件 |
| POST | `/api/accounts/verify-email-token` | `{userId,token}` | 设置 `verified_at` |
| POST | `/api/accounts/delete-recover` | `{email}` | 发送删号邮件；未配置邮件时错误提示联系管理员 |
| POST | `/api/accounts/delete-recover-token` | `{userId,token}` | 凭邮件 token 删除账户 |
| POST / DELETE | `/api/accounts/delete`、`/api/accounts` | `PasswordOrOtpData` | 校验密码/OTP 后删除账户及关联数据 |
| POST | `/api/accounts/password` | Vaultwarden `ChangePassData` | 修改密码；更新 key；撤销会话 |
| POST | `/api/accounts/kdf` | `{authenticationData,unlockData,masterPasswordHash}` | 修改客户端 KDF；校验 salt/keyId |
| GET/POST | `/api/accounts/keys` | P0 已定义 | P0 完成，不重复 |

### 3.1 密码修改请求结构

按 Vaultwarden `ChangePassData`：

```json
{
  "masterPasswordHash": "<旧密码哈希>",
  "masterPasswordHint": "<可选>",
  "authenticationData": {
    "kdf": { "kdfType": 0, "iterations": 600000, "memory": null, "parallelism": null },
    "masterPasswordAuthenticationHash": "<新认证哈希>",
    "salt": "<email>"
  },
  "unlockData": {
    "kdf": { "kdfType": 0, "iterations": 600000, "memory": null, "parallelism": null },
    "masterKeyEncryptedUserKey": "<新 key>",
    "masterKeyWrappedUserKey": "<新 key>",
    "salt": "<email>"
  },
  "newMasterPasswordHash": "<兼容旧客户端>",
  "key": "<兼容旧客户端>"
}
```

规则：

- `authenticationData` 与 `unlockData` 同时存在时，KDF 必须相等，salt 必须等于用户 salt；否则 400。
- 旧字段 `newMasterPasswordHash`/`key` 仍接受（Vaultwarden 也保留），但响应/存储只有一套，不做双写。
- 密码修改后撤销全部 refresh session、轮换 security stamp；旧 access token 立即失效（Cloudwarden 当前行为，保持）。

### 3.2 KDF 修改

- 请求字段：`authenticationData`、`unlockData`、`masterPasswordHash`。
- 校验新旧 KDF、salt、keyId；成功后更新 `client_kdf_*` 与 key。
- 响应 200 空体（Vaultwarden `EmptyResult`）。
- 不做服务端 PBKDF2 重新哈希。

## 4. Cipher 扩展

| Method | 端点 | 说明 |
| --- | --- | --- |
| POST | `/api/ciphers/import` | 导入 folders/ciphers，按 Vaultwarden `ImportData` 结构 |
| POST/PUT | `/api/ciphers/{id}/partial` | 部分更新（folder/favorite/name 等），返回 cipherDetails |
| PUT | `/api/ciphers/{id}/archive`、`/api/ciphers/archive` | 归档；支持批量 |
| PUT | `/api/ciphers/{id}/unarchive`、`/api/ciphers/unarchive` | 取消归档 |
| PUT | `/api/ciphers/restore` | 批量恢复（当前只有单条） |
| POST | `/api/ciphers/purge` | 校验密码/OTP 后清空当前用户全部 cipher 与 folder（Vaultwarden 个人 vault purge 语义） |
| POST/PUT | `/api/settings/domains` | 写入等价域名；请求 `equivalentDomains`/`excludedGlobalEquivalentDomains`，成功返回 `{}` |

要求：

- 归档使用 `archivedDate` 字段；Vaultwarden 用独立 archive 表，Cloudwarden 可用 `ciphers.archived_at` 列，API 必须一致。
- `partial` 只更新允许字段，未提供字段保持不变；不得用部分更新绕过权限/归属检查。
- `import` 需事务性：文件夹/条目/关系任一失败则回滚；限制条目数（如 1000）防止免费版超时。
- 类型 6/7/8 的字段结构按 Vaultwarden `Cipher::to_json`；P0 已输出字段，P2 补创建/编辑/导入校验。
- 等价域名：`PUT/POST /api/settings/domains` 成功返回 `{}`；随后 `GET` 返回 lowercase 的等价域名结构；数据按用户存储。

## 5. 2FA 扩展

### 5.1 Remember device

- 登录请求增加 `twoFactorRemember`（Vaultwarden 同名字段）。
- 2FA 校验通过且用户勾选时：
  - 生成 `TwoFactorToken`（JWT，包含 user/device/2FA 标记）；
  - 写入 `devices.twofactor_remember`；
  - token 响应返回 `TwoFactorToken`。
- 后续登录 provider `5`（Remember）校验该 token；失效/不匹配返回 400。
- 关闭 2FA、改密、删除设备时清除 remember。
- 新增 `twofactor_incomplete` 表（用户/设备/登录时间/IP），登录未完成 2FA 时记录，成功后清除。

### 5.2 邮箱 2FA

| Method | 端点 | 说明 |
| --- | --- | --- |
| POST | `/api/two-factor/send-email-login` | 发送登录验证码 |
| POST | `/api/two-factor/get-email` | 查询邮箱 2FA 配置 |
| POST | `/api/two-factor/send-email` | 设置/发送启用验证码 |
| PUT | `/api/two-factor/email` | 启用邮箱 2FA |
| DELETE | `/api/two-factor/email` | 关闭邮箱 2FA |

- 验证码短时效、一次性；失败计入限流。
- 依赖邮件基础设施（见第 7 节）；未配置邮件时这些端点返回明确错误，不静默成功。

### 5.3 设备验证设置与 OTP

- `GET /api/two-factor/get-device-verification-settings`：按 Vaultwarden 返回。
- 受保护操作 OTP：`POST /api/accounts/request-otp`、`POST /api/accounts/verify-otp`（按 Vaultwarden 字段）。
- OTP 只用于敏感操作二次确认，不复用 TOTP secret。

## 6. 设备 push（条件项）

Vaultwarden 的移动推送依赖 Bitwarden push relay，需要额外凭据/外部服务；Cloudwarden 免费版不应把推送作为门禁。

P2 只做：

- 登录/设备 token 端点接受并存储 `pushToken`/`pushType`（如果客户端发送）；
- `devices.push_token` 已有列，保持更新/清除；
- 不接 Bitwarden relay，不实现真实推送；
- 客户端未收到推送时依赖 sync 轮询，功能不阻塞。

若后续需要真实推送，另立 P4/P5 决策，不在 P2 承诺。

## 7. 邮件基础设施（条件项）

邮箱验证、邮箱变更、删号恢复、密码重置、邮箱 2FA 都依赖邮件发送。Workers 不能直接使用传统 SMTP；可选方案：

| 方案 | 优点 | 风险/成本 |
| --- | --- | --- |
| Resend HTTP API | 接入简单、免费额度可用 | 需要域名/API key；外部依赖 |
| Cloudflare Email Routing/Email Workers | 与 Cloudflare 集成 | 发送能力/免费额度需核实，配置复杂 |
| 自建 HTTP 邮件网关 | 可控 | 需要额外服务，不符合“单 Worker”简洁性 |
| 不接邮件 | 零依赖 | 邮箱验证/重置/邮箱 2FA 不可用 |

**建议**：P2 先实现“邮件适配器接口 + `MAIL_ENABLED=false` 默认”，在供应商确定后接入；未配置邮件时：

- 注册不要求验证（`SIGNUPS_VERIFY=false`）；
- 密码提示/邮箱变更/删号恢复/邮箱 2FA 返回明确错误；
- 文档给出管理员手工重置流程。

**审核点**：是否在 P2 接入具体供应商；若不确定，P2 的邮件相关端点只做禁用态与接口抽象。

## 8. 数据变更（migration 0004）

| 变更 | 说明 |
| --- | --- |
| `users.avatar_color` | `#RRGGBB` |
| `users.api_key` | 随机 API key；展示/轮换 |
| `users.email_new` | 待验证新邮箱 |
| `users.email_new_token` | 6 位 token |
| `users.last_verifying_at` | 上次验证邮件时间 |
| `users.login_verify_count` | 验证邮件发送次数 |
| `ciphers.archived_at` | 归档时间；null 表示未归档 |
| `twofactor_incomplete` | 见 5.1，主键 `(user_uuid, device_uuid)` |
| `users.equivalent_domains` | 等价域名 JSON（与 Vaultwarden 一致） |
| `users.excluded_globals` | 排除的全局域名 type 列表 JSON，默认 `[]` |

已有 `users.verified_at`、`users.totp_recover`、`devices.twofactor_remember` 复用。

## 9. 验收标准

| # | 验收项 | 预期 |
| --- | --- | --- |
| C1 | 头像 | 合法颜色更新并返回 profile；非法长度 400 |
| C2 | API key | 首次生成、轮换、旧 key 失效；响应结构正确 |
| C3 | 邮箱变更 | 验证码流程完整；旧邮箱/新邮箱冲突处理；变更后旧会话失效 |
| C4 | 邮箱验证 | token 校验、`verified_at` 更新、profile `emailVerified=true` |
| C5 | 账户删除 | 密码/OTP 校验；关联数据清理；旧 token 失效 |
| C6 | 密码修改 | 新旧请求结构均可用；KDF/salt 校验；会话撤销 |
| C7 | KDF 修改 | 参数校验；旧客户端仍可登录；无服务端慢哈希 |
| C8 | Cipher 导入 | 成功导入 folders/ciphers；失败回滚；超限报错 |
| C9 | Partial/归档 | 只改指定字段；归档/取消归档；批量恢复；sync 反映 archivedDate |
| C10 | Purge | 密码/OTP 校验后清空个人 vault；未认证/错误密码返回 400/401 |
| C11 | 2FA remember | 勾选后返回 TwoFactorToken；provider 5 可登录；关闭 2FA 后失效 |
| C12 | 邮箱 2FA | 启用/发送/校验/关闭；未配置邮件时明确失败 |
| C13 | 设备验证/OTP | 设置读取；受保护操作 OTP 流程通过 |
| C14 | 域名 | 写入/读取一致；sync domains 正确 |
| C15 | 回归 | CLI E2E、P0 契约测试、桌面端冒烟继续通过 |

## 10. 风险

| 风险 | 应对 |
| --- | --- |
| 邮件供应商未定 | 先做适配器与禁用态，不阻塞其他 P2 项 |
| 密码修改新结构复杂 | 用 Vaultwarden 源码 + 真实客户端样本做契约测试 |
| 导入超时/超限 | 限制条目数、事务、分批；D1 批量写入 |
| 2FA remember token 泄露 | 短有效期、设备绑定、关闭 2FA 即清除 |
| push 外部依赖 | 明确不做真实推送，只存 token |

## 11. 实现记录（2026-12-08）

- 已完成：密码/KDF 嵌套请求、头像、API key、账户删除、cipher 归档/partial/import/bulk restore/purge、域名写入、2FA remember。
- 邮件供应商未接入：邮箱验证/邮箱变更/删号恢复/邮箱 2FA 端点返回明确错误；`MAIL_ENABLED` 默认关闭。
- 设备推送只存储/清理 push token，不接 Bitwarden 推送中继。
- 邮件模板、发送队列、退信处理留待供应商确定后实现。
