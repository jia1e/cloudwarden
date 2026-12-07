# Cloudwarden 实现路线图

- 更新日期：2026-12-07
- 当前基线：**M0 脚手架已落地**
- 兼容目标：**官方 Bitwarden 客户端**（CLI、桌面端、浏览器扩展、移动端）
- 参考实现：Vaultwarden（旧 `vaultwarden-api-list.txt` 中约 310 条路由 / 21 个文件，已备份）
- 技术栈：Cloudflare Workers + Hono + D1 + TypeScript + Zod + Vitest/Miniflare

---

## 0. 旧项目复盘（为什么推倒重来）

| 旧问题 | 实际影响 | 新路线图的调整 |
| --- | --- | --- |
| `api` 子应用从未 `app.route()` 挂载 | sync/folders/ciphers 全部 404 | M0 起用 `SELF.fetch()` 集成测试覆盖每条已实现路由 |
| `JWT_SECRET` 未配置 | 密码正确也 500 | M1 把 secrets 配置纳入验收项，启动时快速失败 |
| D1 BLOB 读出为 `number[]`，且登录用随机 salt 二次派生 | 登录必然失败 | 2.1 统一为"客户端派生、服务端只比较"，salt 不入库 |
| `kdfType === 0` 被 falsy 判断拒绝 | PBKDF2 用户无法注册 | M1 输入校验测试覆盖 0/1 两种 KDF |
| 0 测试、`tsc` 6 个错误 | 没有回归防线 | M0 建立 typecheck/test/build + CI 三件套 |
| 日志打印密码哈希与库内哈希 | 凭据材料泄露 | 从 M1 起禁止记录敏感字段，M4 做安全复查 |
| `tasks.md` 全部勾选但功能不可用 | 计划与实际脱节 | 以"可运行验收 + 测试"作为 DoD，不再以勾选为准 |

## 1. 目标与边界

### 1.1 MVP 目标

让官方 Bitwarden 客户端能够完成：

1. 配置服务器地址（`/api/config`）
2. 注册 / 登录 / 刷新令牌 / 登出
3. 同步 Vault（profile、folders、ciphers）
4. 文件夹与密码条目的增删改查、软删除、恢复、移动
5. 设备识别与会话管理
6. 基础账户安全：修改主密码、修改 KDF、查看/更新 profile、revision-date
7. TOTP 两步验证（MVP 后段）

### 1.2 明确非目标（M5 之前）

组织/集合、附件、Sends、紧急访问、Auth Requests、事件日志、管理后台、SSO/OIDC、WebAuthn、YubiKey/Duo、Web Vault 静态托管、图标代理、HIBP 查询。

> 这些功能占 Vaultwarden 路由的大头，但不是"个人密码管理器可用"的必要条件。

---

## 2. 关键协议与架构决策

| 主题 | 决策 | 理由 |
| --- | --- | --- |
| 主密码 | **客户端派生，服务端只比较** | 兼容官方客户端；服务端永远不接触明文 |
| `password_hash` 格式 | 优先常量时间比较客户端提交的 base64 哈希；若目标客户端发送 PHC 串，增加 Argon2id PHC 校验 | 旧项目混用"二次派生 + 随机 salt"导致登录必然失败；新实现必须以抓包结果为准 |
| salt | **不存储主密码 salt** | 官方客户端以 email 作为 KDF salt；服务端存储随机 salt 没有意义 |
| KDF 参数 | 注册时保存 `client_kdf_*`，prelogin 返回；服务端设置上下限 | 防止客户端提交 4GB 内存参数造成 DoS |
| Access Token | JWT HS256（`sub`/`iat`/`exp`），有效期 2 小时，密钥来自 `JWT_SECRET` | 无状态、客户端只当作 opaque token 使用 |
| Refresh Token | 32 字节随机值，**只存 SHA-256 哈希**于 `sessions`，30 天有效，刷新时轮换 | 数据库泄露不可重放；支持撤销 |
| 设备 | 登录时按 `device_identifier` upsert `devices` 并绑定会话 | 支持 known-device、2FA remember、设备列表 |
| 认证方式 | 仅 `Authorization: Bearer`，不使用 Cookie | 无 CSRF 面；CORS 对 Web Vault 开放 |
| 时间戳 | ISO-8601 UTC（`2026-12-07T12:00:00.000Z`） | Bitwarden `RevisionDate` 等字段要求 |
| 错误响应 | Identity 用 OAuth 风格 `{ error, error_description? }`；API 用 `{ error }`，必要时附 `issues` | 以客户端解析行为为准，M1 用 `bw` 验证 |
| 数据隔离 | 所有查询强制 `user_uuid` 作用域；写操作先校验归属 | 旧项目存在跨用户删除/挂载缺陷 |
| 软删除 | `deleted_at` 非空表示回收站；支持 restore | 对齐 Bitwarden 同步语义 |

---

## 3. 里程碑

### M0 — 基线脚手架（已完成 ✅）

**交付物**

- 全新仓库、pnpm 工程、Wrangler 4.171、Hono 4、Zod 4、Vitest 4 + `@cloudflare/vitest-plugin`
- `src/app.ts` 统一 CORS、日志、错误处理、路由挂载
- `GET /`、`GET /alive`、`GET /api/config`、`POST /identity/accounts/prelogin`
- `migrations/0001_init.sql`（users / devices / sessions / folders / ciphers / folders_ciphers）
- 测试 8 个：健康检查、404、CORS、config、prelogin（默认/已知用户/非法输入/坏 JSON）
- `pnpm typecheck`、`pnpm test`、`pnpm build` 全绿

**验收**：`pnpm install && pnpm db:migrate:local && pnpm dev` 可启动；`pnpm test` 8/8 通过。

**已知带出项（M1 必须先处理）**

- `wrangler.jsonc` 的 `database_id` 继承自旧库，首次部署前必须重建或重置 D1。
- `JWT_SECRET` 尚未配置（当前代码未使用）。
- `/api/config` 的 `version` 暂报 `2026.1.0`，M2 起根据目标客户端版本校准。

---

### M1 — 身份与会话（P0，已完成 ✅）

**端点**

| Method | Path | 说明 |
| --- | --- | --- |
| POST | `/identity/connect/token` | `grant_type=password` / `refresh_token` |
| POST | `/identity/accounts/prelogin` | 已实现；补充 `/api/accounts/prelogin` 别名 |
| POST | `/identity/accounts/register` | 注册（兼容 `register/finish` 流程） |
| POST | `/identity/accounts/register/finish` | 客户端可能调用的收尾端点 |
| POST | `/identity/accounts/register/send-verification-email` | 若客户端强制调用，返回可接受的空成功 |
| POST | `/identity/connect/revocation` | 登出/撤销 refresh token（按客户端行为确认） |
| GET | `/api/accounts/profile` | profile（Id/Name/Email/Key/PrivateKey/SecurityStamp 等） |
| PUT/POST | `/api/accounts/profile` | 更新 name/culture 等 |
| GET | `/api/accounts/revision-date` | 毫秒时间戳 |
| POST | `/api/accounts/verify-password` | 敏感操作前校验主密码哈希 |
| GET | `/api/devices/knowndevice` | 已知设备判断 |
| GET | `/api/devices` | 设备列表 |
| GET | `/api/devices/identifier/{id}` | 单设备 |
| PUT/POST | `/api/devices/identifier/{id}/token` | 更新 push token |
| PUT/POST | `/api/devices/identifier/{id}/clear-token` | 清除 push token |

**实现要点**

- 注册：校验 email/字段；邮箱唯一冲突返回明确错误；保存 `password_hash`、`key`、公/私钥、KDF 参数；生成 `security_stamp`。
- 登录：按 email 查用户 → 校验 `enabled` → 常量时间比较 `password` → 校验/注册设备 → 签发 access + refresh → 记录 session。
- Refresh：校验哈希、过期、未撤销、设备匹配 → 轮换 token。
- 撤销：删除/标记 session；未实现前登出只影响客户端本地。
- JWT：`sub=user.uuid`、`iat`、`exp`；中间件校验签名与过期，注入 `user`。
- 错误语义：密码错 400/401（按客户端预期），禁用用户 401/403，重复注册 409。
- 安全：绝不打印 `password`/哈希/token；比较使用常量时间实现。

**验收**

- `bw config server http://127.0.0.1:8787`
- `bw login` 成功；错误密码失败且响应可被客户端识别
- `bw logout` 后 refresh token 失效
- refresh 过期/撤销返回 400/401
- 跨用户不可访问彼此设备
- 新增测试覆盖：注册成功/重复、登录成功/失败、禁用用户、refresh 轮换、token 过期、设备 known 逻辑

**风险**：客户端版本差异、注册后的 email 验证流程、Argon2 哈希格式（必须用真实 `bw` 抓包确认）。

---

### M2 — Vault 核心（P0，已完成 ✅）

**端点**

| Method | Path | 说明 |
| --- | --- | --- |
| GET | `/api/sync` | Profile + Folders + Ciphers + Domains |
| GET/POST | `/api/folders` | 列表 / 创建 |
| GET | `/api/folders/{id}` | 详情 |
| POST/PUT | `/api/folders/{id}` | 更新（兼容两种 method） |
| POST/DELETE | `/api/folders/{id}`、`/api/folders/{id}/delete` | 删除 |
| GET/POST | `/api/ciphers`、`/api/ciphers/create` | 列表 / 创建 |
| GET | `/api/ciphers/{id}` | 详情 |
| PUT/POST | `/api/ciphers/{id}` | 更新 |
| DELETE | `/api/ciphers/{id}` | 永久删除 |
| POST/PUT | `/api/ciphers/{id}/delete` | 软删除（回收站） |
| PUT | `/api/ciphers/{id}/restore` | 恢复 |
| POST/PUT | `/api/ciphers/move` | 批量移动文件夹 |
| DELETE/POST/PUT | `/api/ciphers`、`/api/ciphers/delete` | 批量删除（按客户端行为实现） |
| GET | `/api/settings/domains` | 等价域名 |
| GET | `/api/version`、`/api/now`、`/api/alive` | 基础元信息 |

**实现要点**

- Cipher 响应必须按类型输出 `Login` / `Card` / `Identity` / `SecureNote`，并包含 `Favorite`、`Fields`、`PasswordHistory`、`Reprompt`、`Key`、`RevisionDate`、`FolderId`、`DeletedDate`。
- `folders_ciphers` 映射：一次 `LEFT JOIN` 查询所有 cipher+folder，禁止 N+1。
- 所有 cipher/folder 写操作校验 `user_uuid`；`folderId` 必须属于当前用户。
- 软删除/恢复/批量操作使用事务或 D1 `batch()`，避免半写状态。
- `sync` 支持 `excludeDomains` 等查询参数（若客户端发送）；`ContinuationToken` 先返回 `null`。
- 分页/大 vault 性能：目标 1000 条 cipher 的 sync p95 < 500ms。

**验收**

- `bw sync` 能看到注册后的空 vault
- `bw create item` / `bw list items` / `bw edit` / `bw delete` 闭环
- 文件夹创建、移动、删除后 sync 一致
- 软删除条目出现在回收站并在 restore 后恢复
- 跨用户 cipher/folder ID 全部 404
- 集成测试覆盖 CRUD、软删除、移动、越权、空 vault、1000 条性能基线

---

### M3 — 账户安全与 2FA（P1，已完成 ✅）

**端点**

| Method | Path | 说明 |
| --- | --- | --- |
| POST | `/api/accounts/password` | 修改主密码（旧哈希 + 新哈希） |
| POST | `/api/accounts/kdf` | 修改 KDF 参数（需重新加密 key） |
| POST | `/api/accounts/keys` | 更新加密 key |
| POST | `/api/accounts/security-stamp` | 安全戳轮换 |
| POST | `/api/accounts/password-hint` | 密码提示 |
| POST | `/api/accounts/api-key`、`/rotate-api-key` | API key（可选） |
| GET | `/api/two-factor` | 2FA 状态 |
| POST | `/api/two-factor/get-authenticator` | 获取 TOTP 配置 |
| POST | `/api/two-factor/authenticator` | 启用 TOTP |
| POST/PUT | `/api/two-factor/disable` | 关闭 2FA |
| POST | `/api/two-factor/get-recover`、`/recover` | 恢复码 |
| POST | `/api/two-factor/send-email-login`、`/email`、`/get-email` | 邮箱 2FA（可选） |
| GET | `/api/two-factor/get-device-verification-settings` | 设备验证设置 |

**实现要点**

- TOTP secret 以客户端提交的加密形式原样存储；服务端只负责开关与恢复码。
- 登录第二因子：token 端点支持 `twoFactorToken`/`twoFactorProvider` 字段。
- 修改密码/ KDF 后：撤销所有 session、轮换 `security_stamp`，强制客户端重新登录。
- 速率限制：登录、prelogin、verify-password、2FA 校验；优先评估 Cloudflare Rate Limiting binding 或 Durable Object 计数器。
- 失败锁定策略与审计日志（不含敏感值）。

**验收**

- 启用 TOTP 后登录需要验证码；错误验证码失败；恢复码可用
- 修改密码后旧 refresh token 失效、旧密码无法登录
- 连续失败触发限流，429 响应可被客户端识别
- 测试覆盖 2FA 开关、恢复、密码轮换、会话撤销

---

### M4 — 加固与发布（P1，开发完成 ✅，部署待凭据）

- **兼容性校准**：用 Bitwarden CLI + 桌面端 + 浏览器扩展 + 移动端各跑一遍冒烟矩阵；记录客户端版本。
- **错误模型**：统一 identity/API 错误结构；404/409/429 语义与客户端解析兼容。
- **输入与资源限制**：请求体大小、字符串长度、分页上限、KDF 上限、Argon2 内存上限。
- **日志与可观测性**：结构化日志、request id、5xx 告警、`wrangler tail` 排查手册；确保不落敏感字段。
- **部署**：新建 D1、远端 migration、`JWT_SECRET`、自定义域名、HTTPS、回滚演练。
- **备份**：D1 定期导出；恢复演练。
- **性能**：sync 1000 条、ciphers 列表、登录 Argon2 路径的 p95 基线。
- **安全复查**：越权矩阵、注入（全部参数化）、CORS 配置、密钥管理、依赖审计。

**发布门槛（Definition of Done）**

- [ ] `pnpm typecheck && pnpm test && pnpm build` 全绿
- [ ] 真实客户端冒烟矩阵全部通过
- [ ] 无跨用户读写路径
- [ ] 日志无密码/token/哈希
- [ ] 远端 DB migration 可重复执行
- [ ] 回滚步骤已验证

---

### M5 — 可选扩展（P2，按需）

按用户价值排序建议：

1. **附件**（R2 绑定；`/api/ciphers/{id}/attachment*`）
2. **Sends**（`/api/sends*`）
3. **组织 / 集合 / 成员 / 权限**（`/api/organizations*`，工作量最大）
4. **紧急访问**（`/api/emergency-access*`）
5. **Auth Requests / 无密码登录**（`/api/auth-requests*`）
6. **事件日志 / 管理后台**（`/api/events*`、`/api/admin*`）
7. **实时通知**（WebSocket / Durable Object，`/notifications/hub`）
8. **SSO/OIDC、WebAuthn、YubiKey/Duo、Web Vault 静态托管、图标代理、HIBP**

---

## 4. 端点覆盖总览

| 域 | Vaultwarden 路由量（参考） | MVP 覆盖 | 里程碑 |
| --- | --- | --- | --- |
| Identity | 9 | token / prelogin / register | M1 |
| Accounts | 39 | profile / revision / password / kdf / keys / 2FA 部分 | M1、M3 |
| Devices | 8 | known / list / token | M1 |
| Ciphers + sync | 53 | sync / CRUD / 软删除 / 移动 | M2 |
| Folders | 7 | 全部 | M2 |
| Settings/元信息 | 9 | config / domains / version / alive | M0、M2 |
| 2FA | 25 | TOTP + 恢复码 | M3 |
| 组织/集合 | 88 | 不覆盖 | M5 |
| 附件/Sends/紧急访问 | 33 | 不覆盖 | M5 |
| 管理/SSO/WebAuthn 等 | 43 | 不覆盖 | M5 |

> 数字来自旧项目备份的 Vaultwarden 路由清单，用于规模评估，不要求逐条对齐。

---

## 5. 测试策略

| 层级 | 工具 | 覆盖 |
| --- | --- | --- |
| 单元 | Vitest | 校验 schema、JWT、常量时间比较、响应映射、归属校验函数 |
| 集成 | Vitest + `@cloudflare/vitest-plugin` + Miniflare | 每个端点 200/400/401/404；D1 migration；跨用户隔离；CORS；限流 |
| 契约/冒烟 | `wrangler dev` + 官方 Bitwarden CLI | `config server` → `login` → `sync` → CRUD → `logout` |
| 兼容矩阵 | 手工 | CLI / 桌面 / 扩展 / 移动端 + 记录版本 |
| 性能 | 脚本 + 本地 D1 | 1000 ciphers sync、登录、列表分页 |
| 安全 | 测试用例 | 越权、注入、敏感日志、refresh 重放、限流 |

**原则**：每个新端点必须同时提交集成测试；每个越权路径必须有负向用例；禁止只测 happy path。

---

## 6. 发布与运维

1. `pnpm wrangler d1 create cloudwarden-db` → 更新 `database_id`
2. `openssl rand -hex 32` → `pnpm wrangler secret put JWT_SECRET`
3. `pnpm db:migrate:remote`
4. `pnpm deploy`
5. 冒烟：`bw config server https://<domain>` → `bw login` → `bw sync`
6. 监控：Workers Observability + 5xx 告警；`wrangler tail` 排障
7. 回滚：`wrangler rollback`；数据库变更保持向后兼容（只增列/加表）

---

## 7. 风险与待决事项

| 风险 | 影响 | 应对 |
| --- | --- | --- |
| 客户端版本差异 / 协议漂移 | 登录或同步失败 | 固定测试客户端版本；M1 先抓包确认哈希格式与错误结构 |
| Argon2 参数被滥用 | CPU/内存 DoS | KDF 上下限 + 登录限流 + 仅服务端需要时计算 |
| D1 查询/存储限制 | 大 vault 同步慢 | JOIN 替代 N+1；分页；必要时缓存 |
| 远端旧库 schema 冲突 | 首次部署失败 | 新建 D1 或显式重置旧库 |
| Web Vault CORS/静态资源 | 浏览器不可用 | M4 配置 CORS 白名单与静态托管 |
| 刷新令牌泄露 | 账户接管 | 只存哈希、轮换、撤销、短期 access token |
| `version` 上报不当 | 客户端启用/禁用特性 | M4 按客户端版本校准 `/api/config.version` |

**待决**

1. 远端 D1：新建库（推荐）还是重置旧库？
2. Argon2 哈希形态：以 `bw` 抓包为准，先支持 base64 + PHC 两种校验？
3. Access/refresh TTL 是否采用 2h / 30d？
4. MVP 是否包含 Web Vault 静态托管？
5. 限流实现：Cloudflare Rate Limiting binding vs Durable Object？
6. 2FA 范围：仅 TOTP，还是同时做邮箱 2FA？

---

## 8. 工作量汇总（1 名开发者估算）

| 阶段 | 内容 | 估算 |
| --- | --- | --- |
| M0 | 脚手架、schema、测试基线 | 0.5–1 天（已完成） |
| M1 | 身份、会话、设备、profile | 3–4 天 |
| M2 | sync、folders、ciphers | 4–5 天 |
| M3 | 密码/KDF/keys、TOTP、限流 | 3–4 天 |
| M4 | 兼容性、加固、部署 | 2–3 天 |
| **MVP 合计** | 个人密码管理器可用 | **约 2 周** |
| M5 | 组织/附件/Sends/通知等 | 3–6 周，按需拆分 |

---

## 9. 当前状态与下一步（2026-12-07）

**已完成**
- M1–M3 功能实现，M4 加固、文档、E2E 与性能基线完成。
- `pnpm typecheck` / `pnpm test`（130 用例）/ `pnpm build` 全绿。
- 官方 CLI 2025.10.0：登录、解锁、sync、folders/ciphers CRUD、TOTP 2FA 全部通过。
- 覆盖率：语句 90.46%、分支 76.49%、函数 96.6%、行 90.64%。
- 1000 ciphers sync p95 42.4ms。

**待环境/凭据**
1. `wrangler login` 后新建 D1，替换 `wrangler.jsonc` 的 `database_id`。
2. 配置 `JWT_SECRET`、`PASSWORD_PEPPER`，执行 `pnpm db:migrate:remote` 与 `pnpm deploy`。
3. 部署后按 `docs/testing/compatibility-matrix.md` 补测桌面端/扩展/移动端，并做生产冒烟与回滚演练。

**后续改进计划（P0–P3，已实现）**
- P0：API 严格对齐 Vaultwarden（无字段双写）、v2 密钥字段、真实客户端矩阵与契约测试。
- P1：注册开关、CORS/IP/限流、部署/备份/回滚、secret 轮换、可观测性。
- P2：账号生命周期、密码/KDF 请求对齐、cipher 扩展、2FA remember/email、邮件基础设施。
- P3：附件（R2）、Sends、通知、Auth Requests、紧急访问。

入口：[docs/improvements/README.md](improvements/README.md)。实现记录与剩余环境项见该文档。

**更后续（P4/P5，按需）**
组织/集合、SSO/OIDC、WebAuthn、管理后台、事件审计；多数据库/Vaultwarden DB 直接兼容明确不建议。
