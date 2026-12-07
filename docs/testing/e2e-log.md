# E2E 实测记录

> 每次发布/阶段验收追加一节；记录客户端版本、服务端提交、结果与日志摘要。

## 2026-12-07 M1（身份与会话）

- 服务端：本地 `wrangler dev`，`http://127.0.0.1:8787`，D1 本地库
- 客户端：Bitwarden CLI **2025.10.0**（`/usr/local/bin/bw`）
- 账户：`e2e2@example.com`，PBKDF2 600,000，账户材料由 `scripts/e2e/lib/bitwarden-crypto.mjs` 生成
- 服务端提交：`b8b3eaa`

| 用例 | 命令 | 结果 |
| --- | --- | --- |
| 配置服务器 | `bw config server http://127.0.0.1:8787` | ✅ 保存成功；`/api/config` 200 |
| 登录 | `bw login e2e2@example.com ... --raw` | ✅ 返回 88 字符 session key |
| 解锁 | 使用登录返回的 session | ✅ `bw status` → `unlocked` |
| 读取 vault | `bw list items` | ✅ `[]`（M2 前为空 vault） |
| 登出 | `bw logout` | ✅ 本地状态清除 |

### 关键确认

- 客户端发送的 `password` 与 `PBKDF2(masterKey, password, 1)` 完全一致，服务端直接 HMAC 比较。
- `Key`（master-key 加密的 user key）必须使用正确的 HKDF-Expand 与 AES-CBC-HMAC 格式生成，否则 CLI 报
  `Failed to decrypt user key with stretched master key`。生成器已修正并记录在 `scripts/e2e/lib/bitwarden-crypto.mjs`。
- `bw login --raw` 返回的 session 需要作为 `BW_SESSION` 使用；`bw login` 后不带 session 时 status 为 `locked` 属于预期。

### 已知限制

- M2 未完成前 `bw sync` 为 404；不作为 M1 失败。
- CLI 登出目前只清理本地状态（服务端 refresh 撤销通过集成测试验证）。

## 2026-12-07 M2（Vault 核心）

- 服务端：M2 合并提交 `1858fe8`（主分支 merge `60f4cd0`）
- 客户端：Bitwarden CLI 2025.10.0；账户 `cloudwarden-e2e@example.com`

| 用例 | 命令 | 结果 |
| --- | --- | --- |
| 同步空 vault | `bw sync` / `bw list items` | ✅ 200，空列表 |
| 创建文件夹 | `bw create folder <b64>` | ✅ 返回 folder id |
| 创建登录条目 | `bw create item <b64>` | ✅ 返回 item id |
| 同步反射 | `bw sync` + `bw list items/folders` | ✅ 名称可见 |
| 编辑条目 | `bw get item` → 修改 → `bw edit item` | ✅ 新名称可见 |
| 删除条目/文件夹 | `bw delete item` / `bw delete folder` | ✅ 删除后不可见 |

### 关键修复（E2E 发现）

1. **Cipher 权限字段缺失**：CLI 删除前检查 `cipher.permissions.delete`，响应必须包含
   `Permissions: { Delete: true, Restore: true }`，否则报 "You do not have permission to delete this item."。
2. **用户修订时间未推进**：创建/编辑/删除 cipher 或 folder 后必须更新 `users.updated_at`，
   否则 CLI 调 `/api/accounts/revision-date` 认为无变化并跳过 `sync`，导致本地仍显示已删除条目。
   已在 M2 handlers 中统一 `touchUserRevision` 修复。
3. 测试脚本使用唯一资源名，避免历史遗留条目造成误判。

## 2026-12-07 M3（账户安全与 2FA）

- 服务端：M3 合并提交 `0fb8f37`（主分支 merge `ebf1461`）
- 客户端：Bitwarden CLI 2025.10.0；每次使用唯一 `mfa-e2e-<id>@example.com`

| 用例 | 命令 | 结果 |
| --- | --- | --- |
| 启用 TOTP | `node scripts/e2e/enable-2fa.mjs` | ✅ 返回 secret 与恢复码 |
| 无验证码登录 | `bw login`（无 `--code`） | ✅ 400 挑战，不使用交互避免挂起 |
| 带 TOTP 登录 | `bw --nointeraction login ... --method 0 --code <next-step>` | ✅ session + status=unlocked |
| 恢复码清理 | `enable-2fa.mjs --disable --recovery` | ✅ 2FA 清除 |

### 关键经验

- 激活会消耗当前 TOTP 时间步；CLI 登录需使用**下一个**时间步（服务端允许 ±1），否则被防重放拒绝。
- 不同用户不能复用同一 `deviceIdentifier`（设备 UUID 全局唯一）；E2E 按 email 生成。
- CLI 在收到 2FA 挑战且无输入时会交互式等待，脚本必须加 `--nointeraction` 或关闭 stdin。

## 2026-12-07 M3（账户安全与 2FA）

_待补充：TOTP 启用、CLI `--method 0` 登录、恢复码、限流。_

## 2026-12-07 M4（加固与发布）

- 全量自动化：`pnpm typecheck` / `pnpm test`（130 用例）/ `pnpm build` 通过。
- CLI 全流程：`pnpm e2e`（登录→sync→folders/ciphers CRUD→登出）通过。
- 2FA：`pnpm e2e:2fa` 通过。
- 性能：1000 ciphers sync p95 **42.4ms**（本地 D1，20 次采样）。
- 覆盖率：语句 90.46%、分支 76.49%、函数 96.6%、行 90.64%。
- 桌面端/扩展/移动端：当前环境无 GUI/HTTPS 域名，未验证；步骤见 `compatibility-matrix.md`。
- 部署：未执行（Wrangler 未登录 Cloudflare）；部署手册与清单已就绪，本地等价冒烟通过。

## 2026-12-08 P0–P3（API 对齐、安全、账号与文件协作）

- 服务端：main `249a173`（P0 `e29c910`、P1/P2 `cc18f9f`、P3 files `ebafce1`、P3 auth `d83cf3d`）
- 客户端：Bitwarden CLI 2025.10.0（本地 Worker + D1 + Miniflare R2）

| 用例 | 结果 |
| --- | --- |
| `pnpm typecheck` | ✅ 0 错误 |
| `pnpm test` | ✅ 23 个测试文件 / 177 用例 |
| `pnpm build` | ✅ 构建成功 |
| `pnpm e2e` | ✅ 登录 → sync → folders/ciphers CRUD → 登出 |
| `pnpm e2e:2fa` | ✅ TOTP 启用 → 挑战 → CLI `--method 0` → 关闭 |
| P0 契约 | ✅ `tests/p0-contract.spec.ts`：v2 accountKeys、lowercase/cipherDetails、ErrorModel、config 全集 |
| P1 安全 | ✅ 注册/CORS/限流配置与 JWT/pepper 轮换测试 |
| P2 | ✅ 嵌套 password/KDF、头像/API key/删号、归档/partial/import/restore/purge、2FA remember |
| P3 | ✅ 附件（R2）、Sends、Auth Requests、紧急访问；通知端点 501 降级 |

### 关键变更

- P0 将 API 从自定义 PascalCase 硬切换为 Vaultwarden lowercase/camelCase；`cipherDetails`、完整 ErrorModel、6 位微秒日期、v2 `AccountKeys/userDecryption` 已生效。
- P0 路由规范化：新增 `/api/accounts/prelogin`，删除根 `/accounts/register` 别名；注册走 `/api/accounts/register` 与 `/identity/accounts/register`。
- P3 附件/文件使用 R2；本地 Miniflare 模拟，生产需 `wrangler r2 bucket create cloudwarden-attachments`。
- 2FA E2E 增加 CLI state 写入重试（最多 3 次，使用下一 TOTP 时间步）。

### 覆盖率

- 语句 **85.7%**、分支 **73.63%**、函数 **93.02%**、行 **85.71%**。
- 较 M4 下降的主要原因是 P3 新增了附件/Sends/紧急访问的大量边界分支；核心 M1–M3 仍保持高覆盖。

### 环境受限项

- Desktop / Browser Extension / Mobile：无 GUI/HTTPS 环境，未实测；CLI 与契约测试通过。
- 远端 D1/R2/Worker 部署、备份恢复与回滚：无 Cloudflare 登录凭据，未执行；脚本与文档已就绪。
- 邮件供应商未接入：邮箱验证/邮箱 2FA/邮箱变更/删号恢复为禁用态；Send 邮件 OTP 未实现。
- 通知：未引入 Durable Object/WebSocket，`/notifications/*` 明确 501，客户端回退 sync。
- 依赖审计：当前 npm 镜像无 audit endpoint，未执行。

## 2026-12-08 iOS 2026.11 注册流程修复

- 现象：iOS 客户端创建账号时请求 `POST /identity/accounts/register/send-verification-email` 返回 404。
- 原因：服务端只实现了旧注册路径，缺少 Vaultwarden 新版注册三段流程。
- 修复：新增 `send-verification-email`（未配置邮件时直接返回 JSON token）、`verification-email-clicked`、`register/finish`；`register` 接受并校验 `emailVerificationToken`。
- 生产验证：`send` 返回 token → `verification-email-clicked` 200 → `finish` 200 `{object:"register"}`；测试用户已清理。
- 自动测试：`tests/p0-register-flow.spec.ts` 3 例；全量 180 例通过。
