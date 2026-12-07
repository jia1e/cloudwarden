# P1：公网部署安全与运维

- 状态：草案，待审核
- 目标：让 Cloudwarden 可以安全地暴露到公网，而不是只能本机实验
- 依赖：P0 的 API 契约稳定（`/api/config.settings` 字段已存在）
- 估算：7–10 人日

## 1. 背景

当前实现具备基础安全能力（Bearer、refresh 哈希、限流、越权 404、安全头），但与 Vaultwarden 的生产运维能力仍有差距：

- 注册始终开放，没有 `SIGNUPS_ALLOWED`/域名白名单；
- CORS 固定 `*`，限流阈值硬编码；
- 没有经过演练的部署、备份、回滚流程；
- `PASSWORD_PEPPER` 无法轮换，轮换即全站无法登录；
- 缺少 request id、结构化日志和依赖审计。

P1 不新增面向客户端的业务功能（除 `/api/config.settings.disableUserRegistration` 的联动），重点是**安全默认值、可配置性、可恢复性**。

## 2. 范围

### 2.1 包含

1. 注册开关与域名白名单。
2. CORS 白名单、可信 IP、限流阈值配置化。
3. 部署、备份、恢复、回滚脚本与演练。
4. `JWT_SECRET` / `PASSWORD_PEPPER` 轮换方案。
5. request id、结构化日志、告警建议、依赖审计。
6. 安全复核清单与发布门禁。

### 2.2 不包含

- 邮件验证、密码重置、邮箱变更（P2，需要邮件基础设施）。
- 管理员后台（P4）。
- 组织/企业策略（P4）。
- 附件/Sends（P3）。

## 3. 配置项设计

配置通过 `wrangler.jsonc` 的 `vars` + `wrangler secret` + `.dev.vars` 注入；不进入代码仓库。

| 变量 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `SIGNUPS_ALLOWED` | bool | `true` | 与 Vaultwarden 默认一致；部署文档要求初始化后改为 `false` |
| `SIGNUPS_DOMAINS_WHITELIST` | string | `""` | 逗号分隔域名；空表示不限制；`*` 表示允许所有 |
| `CORS_ALLOWED_ORIGINS` | string | `*` | 逗号分隔 Origin；`*` 保持当前行为 |
| `RATE_LIMIT_LOGIN_IP` | int | `20` | 5 分钟窗口 |
| `RATE_LIMIT_LOGIN_EMAIL` | int | `10` | 5 分钟窗口 |
| `RATE_LIMIT_PRELOGIN_IP` | int | `60` | 5 分钟窗口 |
| `RATE_LIMIT_REGISTER_IP` | int | `5` | 1 小时窗口 |
| `RATE_LIMIT_2FA_USER` | int | `10` | 5 分钟窗口 |
| `JWT_SECRET` | secret | — | 必需；轮换使用 `JWT_SECRET_PREVIOUS` |
| `JWT_SECRET_PREVIOUS` | secret | 空 | 轮换期兼容旧 token；过期后删除 |
| `PASSWORD_PEPPER` | secret | — | 必需；轮换使用 `PASSWORD_PEPPER_PREVIOUS` |
| `PASSWORD_PEPPER_PREVIOUS` | secret | 空 | 轮换期兼容旧密码哈希；登录成功时渐进重写 |

> **审核点**：`SIGNUPS_ALLOWED` 默认值建议与 Vaultwarden 保持一致（true），但部署文档强制“首个账号创建后关闭”；若希望更安全，可改为默认 false，代价是首次部署需要额外初始化步骤。

## 4. 注册开关

### 4.1 API 行为（与 Vaultwarden 对齐）

- `POST /api/accounts/register` / `/identity/accounts/register` 在关闭注册时返回 **400**，错误消息为 Vaultwarden 同义文案（如 `Registration not allowed or user already exists`），使用完整 ErrorModel。
- `/api/config` 的 `settings.disableUserRegistration` 必须反映当前开关。
- 已存在用户再次注册仍返回同一错误（不泄露用户是否存在，Vaultwarden 行为）。
- 域名白名单：email 域名必须匹配；空配置不限制；`*` 允许全部。
- 关闭注册不影响登录、refresh、已有用户。

### 4.2 初始化流程

由于没有管理后台，P1 提供两种初始化方式（二选一，文档明确）：

1. **引导式**：首次部署保持 `SIGNUPS_ALLOWED=true`，通过 CLI/Web 注册首个账号，然后立即改为 `false` 并重新部署。
2. **预置式**：使用 `scripts/admin/create-user.mjs` 在本地 D1 生成用户（复用 P0 注册材料生成器），再关闭注册。

验收要求：关闭注册后，未认证的新邮箱无法创建账号；已有账号可正常登录与 sync。

## 5. CORS、IP 与限流

### 5.1 CORS

- `CORS_ALLOWED_ORIGINS=*`：保持当前允许所有 Origin（默认，避免破坏现有客户端）。
- 配置白名单：精确匹配 Origin；预检返回对应 `Access-Control-Allow-Origin`，不使用通配符。
- 允许头保持：`Authorization`、`Content-Type`、`Device-Type`、`Device-Identifier`、`X-Request-Email`、`X-Device-Identifier`、`Bitwarden-Client-Name`、`Bitwarden-Client-Version`。
- 预检 `204`，`Access-Control-Max-Age: 86400`。
- 认证仅 Bearer，不使用 Cookie，因此不引入 CSRF 风险。

### 5.2 可信 IP

- 生产：仅信任 Cloudflare 注入的 `CF-Connecting-IP`。
- 本地/测试：缺失时使用固定 `local`。
- **不信任**客户端可伪造的 `X-Forwarded-For`，除非未来支持反向代理并配置显式可信代理列表（P1 不做）。

### 5.3 限流

- 保持 ADR-0005 的 D1 固定窗口实现。
- 阈值从环境变量读取；非法/缺失回退默认值。
- 超限返回 429 + `Retry-After`；限流存储异常保持 fail-open 并记录警告（不含 IP/邮箱）。
- 新增测试：配置生效、不同 IP/邮箱隔离、注册开关组合、`Retry-After` 存在。

## 6. 部署、备份与回滚

### 6.1 目标流程

```text
wrangler login
→ 新建 D1（禁止复用旧库）
→ 更新 database_id
→ 配置 JWT_SECRET / PASSWORD_PEPPER
→ pnpm db:migrate:remote
→ pnpm deploy
→ 冒烟（CLI：config server / login / sync / CRUD）
→ D1 export 备份
→ 记录 deployment id
```

### 6.2 脚本交付

| 脚本 | 作用 |
| --- | --- |
| `scripts/release/preflight.sh` | 检查登录状态、D1 id、secrets 是否存在、工作区干净、测试/构建通过 |
| `scripts/release/deploy.sh` | 迁移 + 部署 + 冒烟，任一失败即停止 |
| `scripts/release/backup.sh` | `wrangler d1 export` 到指定目录，校验文件非空 |
| `scripts/release/rollback.sh` | 列出 deployments 并执行 `wrangler rollback <id>`，回滚后冒烟 |

脚本只做编排，不在脚本中硬编码账号/域名；参数从环境变量读取。

### 6.3 备份与恢复

- 部署前必须执行一次 D1 export；保留至少 7 天。
- 恢复流程：新建 D1 → 导入 SQL → 应用后续 migration → 冒烟。
- 备份文件按敏感数据处理（含 HMAC 后的密码哈希、加密 Vault、TOTP secret）。
- 文档记录 RPO/RTO 目标（个人部署：RPO ≤24h，RTO ≤1h）。

### 6.4 回滚

- 代码回滚：`wrangler rollback <deployment-id>`。
- 数据库只增不改；回滚代码必须能读取新 schema。
- 回滚后必须重新跑 CI 冒烟；若 schema 不兼容，采用前滚修复，不回退数据库。

## 7. Secret 轮换

### 7.1 `JWT_SECRET`

1. 配置新的 `JWT_SECRET`，同时把旧值放入 `JWT_SECRET_PREVIOUS`。
2. 验证 token 时先试新 secret，再试 previous；签发始终使用新 secret。
3. 等待 ≥ access token TTL（2 小时），删除 previous。
4. 验收：轮换期间旧 access token 仍可用；窗口结束后旧 token 401。

### 7.2 `PASSWORD_PEPPER`

1. 配置新 pepper，将旧值放入 `PASSWORD_PEPPER_PREVIOUS`。
2. 登录时先按新 pepper 校验；失败再按 previous 校验。
3. previous 校验成功后，用新 pepper 重写该用户 `password_hash`（一次 D1 写）。
4. 所有活跃用户完成一次登录后，移除 previous；未登录用户仍可用旧密码登录（继续渐进迁移）。
5. 验收：轮换期间新旧密码哈希都能登录；重写后旧 pepper 记录归零；previous 移除后未迁移用户需重置（文档说明）。

> 不采用“强制所有用户改密”方案；轮换是运维操作，不是 API 变更。

## 8. 可观测性与依赖审计

### 8.1 日志

- 每条请求：`request_id`、method、path（不含 query 中的 email）、status、duration_ms。
- 错误：request_id、异常类型、栈；不记录 body、Authorization、token、哈希、TOTP secret/code、恢复码、pepper。
- 禁止 `console.log` 输出用户输入原文；使用结构化字段。
- 5xx 比例告警建议；D1 错误单独计数。

### 8.2 依赖审计

- CI 使用官方 npm registry 执行 `pnpm audit --prod`（当前镜像缺少 audit endpoint）。
- 依赖保持最少：运行期仅 `hono` + `zod`。
- 每次依赖升级需跑全量测试 + CLI E2E。

## 9. 安全复核清单

- [ ] 注册关闭后无法创建新账号；config 字段同步。
- [ ] CORS 白名单预检正确；默认 `*` 有明确风险说明。
- [ ] 限流配置生效，429 + Retry-After。
- [ ] 不存在硬编码 secret；`.dev.vars` 未提交。
- [ ] 所有 SQL 参数化；越权矩阵全过。
- [ ] 日志无敏感字段；500 无栈。
- [ ] D1 备份可恢复；回滚演练通过。
- [ ] secret 轮换演练通过。
- [ ] 依赖审计通过或记录豁免。

## 10. 验收标准

| # | 验收项 | 预期 |
| --- | --- | --- |
| B1 | 注册开关 | `SIGNUPS_ALLOWED=false` 时注册 400，错误结构对齐 Vaultwarden；已有用户登录不受影响 |
| B2 | 域名白名单 | 非白名单邮箱注册 400；`*`/空配置行为正确 |
| B3 | CORS 白名单 | 允许 Origin 预检 204；非允许 Origin 不返回 ACAO |
| B4 | 可信 IP | 不信任 X-Forwarded-For；CF header/本地 fallback 正确 |
| B5 | 限流配置 | 修改阈值立即生效；429 + Retry-After |
| B6 | 部署脚本 | preflight/deploy/backup/rollback 可重复执行 |
| B7 | 备份恢复 | 从 export 恢复后 CLI 登录/sync 成功 |
| B8 | JWT 轮换 | previous 窗口兼容；窗口结束旧 token 失效 |
| B9 | Pepper 轮换 | 新旧哈希可登录；渐进重写；previous 可移除 |
| B10 | 日志 | 无敏感字段；request id 可串联 |
| B11 | 审计 | `pnpm audit --prod` 通过或记录豁免 |
| B12 | 公网门禁 | 安全清单全过；未通过不得开放公网 |

## 11. 风险

| 风险 | 应对 |
| --- | --- |
| 关闭注册后无法创建新用户 | 提供预置式建号脚本；文档写清初始化顺序 |
| 限流配置错误导致全站 429 | 默认值保底；配置校验；失败回退默认 |
| CORS 白名单漏配导致 Web 客户端失败 | 默认 `*`；部署文档给出常见 Origin 配置 |
| Pepper 轮换期间登录失败 | 双 pepper 校验 + 渐进重写；先在 staging 演练 |
| 回滚后 schema 不兼容 | 只增不改；回滚前确认 migration 兼容性 |

## 12. 实现记录（2026-12-08）

- 已完成：注册开关/域名白名单、CORS 白名单、可信 IP、限流配置、JWT/pepper 双密钥轮换、request id/结构化日志、release preflight/deploy/backup/rollback 脚本。
- 测试：P1 配置与轮换测试通过；`pnpm test` 177 用例。
- 未执行：真实远端迁移、部署、备份恢复与回滚演练（需 `wrangler login`）；依赖审计需官方 registry。
