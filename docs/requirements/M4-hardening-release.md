# M4 需求：加固、兼容性验证与发布

- 阶段：M4（P1）
- 估算：2–3 人日
- 依赖：M1–M3
- 状态：✅ 开发完成（2026-12-07；部署待用户 Cloudflare 凭据）

## 1. 背景与目标

M1–M3 完成后，功能已可被官方客户端使用；M4 负责把"能跑"变成"可发布"：官方客户端矩阵验证、错误与边界加固、性能基线、可观测性、部署与回滚流程、文档收口。

## 2. 范围

### 2.1 包含

- **兼容性矩阵**：Bitwarden CLI 2025.10.0（必测）、桌面端、浏览器扩展、移动端（至少手动冒烟并记录版本）。
- **E2E 自动化**：`scripts/e2e/` 下可重复执行的 CLI 脚本，覆盖注册→登录→sync→CRUD→2FA→logout。
- **输入与资源限制**：请求体大小、字符串长度、端口/URL 校验、分页上限。
- **错误模型收口**：所有端点状态码与错误体符合 ADR-0004；500 不泄露内部信息。
- **可观测性**：结构化日志（请求 id、耗时、状态）、5xx 告警建议、`wrangler tail` 排障手册。
- **安全复查**：越权矩阵、注入、令牌、pepper/secret 管理、日志脱敏、依赖审计。
- **性能基线**：sync 1000 条、登录、ciphers 列表的 p95；记录测试方法。
- **部署**：新建 D1、远端 migration、secrets、部署、冒烟、回滚、备份。
- **文档**：README、ROADMAP、需求文档、运维手册、E2E 手册与实现一致。

### 2.2 不包含

- M5 功能扩展（附件/Sends/组织/通知/SSO/WebAuthn）。
- 多区域、高可用、企业合规。

## 3. 关键工作项

### 3.1 兼容性验证

| 客户端 | 版本 | 验证项 |
| --- | --- | --- |
| Bitwarden CLI | 2025.10.0 | config server、login、status、sync、list、create、edit、delete、2FA、logout |
| Desktop | 记录实测版本 | login、sync、创建/编辑条目 |
| Browser Extension | 记录实测版本 | login、sync、自动填充（读取） |
| Mobile | 记录实测版本 | login、sync |

每个客户端记录：版本、平台、通过/失败项、失败截图或日志摘要。FAIL 必须建 issue 或在文档记录已知限制。

### 3.2 输入限制

| 输入 | 限制 |
| --- | --- |
| JSON body | ≤ 256 KiB（登录/注册/2FA ≤ 32 KiB） |
| email | ≤ 256 字符，必须含 `@` |
| name | ≤ 50 字符 |
| folder name | ≤ 1000 字符 |
| cipher name/notes | ≤ 100,000 字符 |
| cipher type | 1..5 |
| `ids` 批量 | ≤ 500 |
| KDF | PBKDF2 100,000–2,000,000；Argon2id m 8,192–262,144 KiB、t 2–10、p 1–16 |
| URL/域名 | 不做外呼，无需 SSRF 白名单；`/api/config` 只反射请求 origin |

超限返回 400（或 413，按端点文档）；不得因超限导致 500。

### 3.3 安全头与 CORS

- `X-Content-Type-Options: nosniff`、`Cache-Control: no-store`（认证响应）、`Referrer-Policy: no-referrer`。
- CORS 允许 `Authorization`、`Content-Type`、`Device-Type`、`Bitwarden-Client-Name`、`Bitwarden-Client-Version`；预检 204。
- 生产建议限制 Origin 白名单（配置项），MVP 默认 `*` 并在运维文档说明。

### 3.4 日志

- 每条请求记录：`method`、`path`、`status`、`duration_ms`、`request_id`（可选）。
- 错误记录：`request_id`、异常类型、栈；不记录 body、query 中的敏感值、Authorization、cookies。
- 禁止记录：password、masterPasswordHash、HMAC、access/refresh token、TOTP secret/code、recovery code、pepper、session hash。

### 3.5 性能基线

| 场景 | 目标 |
| --- | --- |
| 登录（PBKDF2 客户端已完成） | 服务端 p95 < 100ms（本地） |
| sync 1000 ciphers | p95 < 500ms（本地） |
| ciphers 列表 1000 条 | p95 < 300ms（本地） |
| 冷启动 | 记录首次请求耗时 |

测试方法：本地 `wrangler dev` + 脚本预热 + 20 次取 p95；结果写入 `docs/testing/performance.md`（M4 产出）。

### 3.6 发布

- 新建 D1（不复用旧库）→ 更新 `database_id`。
- `wrangler secret put JWT_SECRET`、`PASSWORD_PEPPER`。
- `pnpm db:migrate:remote` → `pnpm deploy` → 冒烟（CLI E2E）。
- 回滚：`wrangler rollback`；数据库变更只增不改，回滚代码不破坏 schema。
- 备份：部署前 `wrangler d1 export`；保留 7 天。

## 4. 验收标准

| # | 验收项 | 预期 |
| --- | --- | --- |
| D1 | CLI E2E 全流程 | 脚本一键通过，输出摘要 |
| D2 | 桌面端/扩展/移动端冒烟 | 记录版本与结果；无 P0 失败 |
| D3 | 超长/超大输入 | 400/413，不 500 |
| D4 | 非法 JSON/缺字段 | 400，错误体可控 |
| D5 | 越权矩阵 | 全部 404/401，无数据泄露 |
| D6 | 安全响应头 | 存在且不为空 |
| D7 | 敏感日志扫描 | 日志/测试输出无敏感值 |
| D8 | 500 响应 | 固定 `{"error":"Internal Server Error"}`，无栈 |
| D9 | 性能基线 | 达到 3.5 目标或记录偏差与原因 |
| D10 | 远端 migration | 空库一次成功；重复执行无副作用 |
| D11 | 部署冒烟 | CLI 对生产域名完成 login/sync |
| D12 | 回滚演练 | 回滚到上一版本后旧客户端仍可用（schema 兼容） |
| D13 | 文档一致性 | README/ROADMAP/需求/运维无失效链接与过期描述 |
| D14 | CI | typecheck/test/build 全绿 |
| D15 | 覆盖率 | 关键模块（lib/services/handlers）行覆盖 ≥ 75%，安全路径 100% 有测试 |

## 5. 风险

| 风险 | 应对 |
| --- | --- |
| 真实客户端版本差异 | 固定 CLI 版本；桌面/移动端记录版本；失败即文档化 |
| 免费版 CPU/内存 | 不在请求路径做重计算；性能测试兜底 |
| 远端旧 D1 冲突 | 强制新建库；部署清单检查 |
| CORS 放开 | 个人自托管可接受；文档提示生产可配白名单 |
| 覆盖率虚高 | 以关键路径与负向用例为准，不追求数字 |

## 6. 实现与验证记录

| 项 | 结果 |
| --- | --- |
| D1 CLI E2E | `pnpm e2e` 通过（M1/M2） |
| D2 客户端矩阵 | CLI ✅；Desktop/Extension/Mobile 未验证（无 GUI/HTTPS 环境），步骤已文档化 |
| D3 输入限制 | 安全中间件：identity 32 KiB、其他 256 KiB；M2/M3 字段/批量上限；测试覆盖 413 |
| D4 非法输入 | 400 覆盖（JSON、字段、KDF、type 等） |
| D5 越权矩阵 | M1/M2/M3 负向测试覆盖，404/401 |
| D6 安全头 | `nosniff`/`no-referrer`/`no-store`，测试覆盖 |
| D7 敏感日志 | 仅 2 处 console；不包含 body/token/hash/secret；审计通过 |
| D8 500 | 固定 `{"error":"Internal Server Error"}`，栈仅服务端日志 |
| D9 性能 | 1000 ciphers sync p95 42.4ms（目标 500ms） |
| D10 远端 migration | 未执行（无 Cloudflare 登录）；本地空库/增量库验证通过 |
| D11 部署冒烟 | 未执行（无凭据）；本地等价冒烟通过 |
| D12 回滚 | 未演练（未部署）；文档给出步骤 |
| D13 文档一致性 | 本次更新 README/ROADMAP/需求/E2E/性能/矩阵 |
| D14 CI | `typecheck` / `test` / `build` 工作流存在；本地全绿 |
| D15 覆盖率 | 语句 90.46%、分支 76.49%、函数 96.6%、行 90.64%（≥75%） |

> 未完成项均为**环境/凭据受限**（Cloudflare 登录、GUI 客户端），非代码缺失；部署后按清单补测即可。
> 依赖审计：当前 npm 镜像（registry.npmmirror.com）未实现 audit endpoint，`pnpm audit` 无法执行；
> 项目运行期依赖仅 `hono`、`zod`，锁文件固定，后续可在 CI 改用官方 registry 执行审计。

## 7. DoD

- [ ] D1–D15 有证据（脚本输出、测试报告、部署记录）
- [ ] 文档与实现一致，E2E 手册可复现
- [ ] 无 P0/P1 未修复缺陷
- [ ] 生产 URL 冒烟通过（如用户提供域名；否则本地等价验证并记录）
