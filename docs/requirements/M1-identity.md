# M1 需求：身份、会话与设备

- 阶段：M1（P0）
- 估算：3–4 人日
- 依赖：ADR-0001、ADR-0002、ADR-0004
- 协议契约：[architecture/protocol.md](../architecture/protocol.md)
- 状态：✅ 已完成（2026-12-07）

## 1. 背景与目标

完成官方 Bitwarden 客户端的最小登录闭环：客户端能配置服务器、预检 KDF、登录、拿到可解码的 access token、刷新令牌、读取 profile、识别设备。本阶段结束时，`bw login` / `bw status` / `bw logout` 必须对本地 Worker 成功。

## 2. 范围

### 2.1 包含

- `POST /identity/accounts/prelogin`
- `POST /identity/connect/token`（`password`、`refresh_token`）
- `POST /identity/accounts/register/finish`（Vaultwarden 正式入口；旧 `/identity/accounts/register` 与 `/api/accounts/register` 已删除）
- `GET/PUT/POST /api/accounts/profile`
- `GET /api/accounts/revision-date`
- `GET /api/devices/knowndevice`
- `GET /api/devices`、`GET /api/devices/identifier/{id}`
- `PUT/POST /api/devices/identifier/{id}/token`、`/clear-token`
- Bearer 鉴权中间件、JWT、refresh 会话、设备 upsert
- 登录/注册/刷新/鉴权的集成测试与 CLI E2E

### 2.2 不包含

- 2FA（M3，但 token 端点预留 2FA 检查点）
- 修改密码/KDF（M3）
- sync/folders/ciphers（M2）
- 邮箱验证、密码找回、组织、API key 登录、WebAuthn、SSO

## 3. 数据变更

M1 不新增 migration；使用 `0001_init.sql` 的 `users`、`devices`、`sessions`。约定：

- `users.password_hash` 存 `hex(HMAC-SHA256(PASSWORD_PEPPER, clientHash))`。
- `users.security_stamp` 注册时生成 UUID；登录 JWT 的 `sstamp` 必须匹配。
- `devices` 按 `(uuid, user_uuid)` upsert；`atype` 来自 `deviceType`（CLI=24）。
- `sessions` 保存 `refresh_token_hash = hex(SHA-256(token))`、`expires_at`、`device_uuid`。

## 4. 接口与行为

详细字段见 [protocol.md](../architecture/protocol.md) 第 3、4、5 节。补充约束：

### 4.1 Prelogin

- email：`trim().toLowerCase()`；空字符串/缺失 → 400。
- 已知用户返回其 KDF；未知用户返回 PBKDF2 600,000。
- 响应同时包含 PascalCase、camelCase、`kdfSettings`、`salt:null`。
- 不因邮箱是否存在而改变状态码。

### 4.2 Token（password）

- 只接受 `application/x-www-form-urlencoded`；同时兼容 camel/snake 字段。
- 必填：`grant_type`、`username`、`password`、`scope`、`client_id`、`deviceType`、`deviceIdentifier`、`deviceName`。
- 校验顺序：字段 → 用户存在 → 密码 → 用户启用 → 设备 upsert →（M3）2FA → 签发。
- 密码校验使用常量时间比较；失败与用户不存在返回同一错误。
- 登录成功写入 session；返回字段见 protocol 3.2。
- `expires_in` 固定 7200。
- 响应中的 `Key`、`PrivateKey` 来自用户记录；`Salt` 使用规范化 email。
- 禁止记录 `password`、HMAC、token。

### 4.3 Refresh

- `grant_type=refresh_token`。
- 校验哈希、`revoked_at IS NULL`、`expires_at > now`、`device` 匹配。
- 成功：撤销旧会话 + 创建新会话（新 refresh），返回 token 响应（不含 Key/PrivateKey/Kdf）。
- 任何失败 → 400 `{"error":"invalid_grant"}`（CLI 依赖该值清理登录态）。

### 4.4 注册

- 只接受 JSON。
- 支持旧格式与新格式（protocol 3.3）；两种格式中 hash/key 必须可提取。
- email 格式校验、唯一性（409）；KDF 参数范围校验（400）。
- 新格式 `masterPasswordUnlock.salt` / `masterPasswordAuthentication.salt` 必须等于规范化 email。
- 成功 200 `{"object":"register","captchaBypassToken":""}`。
- 不自动登录、不发邮件、不验证邮箱。

### 4.5 Profile / Revision

- `GET /api/accounts/profile` 返回 protocol 5.1 字段；`Id` 为 uuid，`SecurityStamp` 为安全戳。
- `PUT/POST`：只允许修改 `name`，长度 ≤ 50；返回更新后的 profile。
- `GET /api/accounts/revision-date` 返回 `updated_at` 的毫秒时间戳（number）。

### 4.6 设备

- `knowndevice` 为公开端点：查询参数 `email` + `deviceIdentifier`；未知邮箱返回 false。
- 受保护设备端点只能操作当前用户设备；不存在 → 404。
- 设备列表返回 `data/object/continuationToken`，字段见 protocol 5.4。
- token 更新请求体兼容 `{pushToken}`/`{push_token}`/空 body。

### 4.7 鉴权中间件

- 解析 `Authorization: Bearer`；缺失/格式错误 → 401。
- 验签失败、过期、`nbf` 未到、`sub` 缺失 → 401。
- 用户不存在/禁用、`sstamp` 不匹配 → 401。
- 成功注入 `user: { userId, deviceId, clientId }`。

## 5. 验收标准

> 每条都必须在 `tests/` 有对应自动化用例；E2E 由 `scripts/e2e` 或手工命令复现。

| # | 验收项 | 预期 |
| --- | --- | --- |
| A1 | 未知邮箱 prelogin | 200，KDF=0、迭代 600000、四套字段齐全 |
| A2 | 已知 Argon2 用户 prelogin | 返回其 kdfType/iterations/memory/parallelism |
| A3 | 缺 email / 非法 JSON | 400，错误体为 `{error}` |
| A4 | 注册旧格式 | 200；DB 有用户；`password_hash` 不等于客户端哈希明文 |
| A5 | 注册新格式 | 200；key/privateKey/KDF 正确落库 |
| A6 | 重复注册 | 409 |
| A7 | 新格式 salt ≠ email | 400 |
| A8 | KDF 参数越界 | 400 |
| A9 | 正确密码登录 | 200；access token 可解码出 sub/name/email/client_id；`Key`/`PrivateKey` 非空 |
| A10 | 错误密码/不存在用户 | 400；两者错误消息一致；不泄露用户是否存在 |
| A11 | 禁用用户 | 400 或 401（与文档一致），不签发 token |
| A12 | 缺设备字段 | 400 |
| A13 | 设备首次登录 | `devices` 新增一行；再次登录不重复 |
| A14 | access token 访问 `/api/accounts/profile` | 200，字段完整 |
| A15 | 无/伪造/过期 token | 401 |
| A16 | 修改用户 security_stamp 后旧 token | 401 |
| A17 | refresh 正常 | 200 新 access+refresh；旧 refresh 再用 → 400 invalid_grant |
| A18 | refresh 过期/撤销 | 400 invalid_grant |
| A19 | profile 更新 name | 200，再次 GET 可见；>50 字符 400 |
| A20 | revision-date | 返回 number，且随 profile 更新增大 |
| A21 | knowndevice 已知/未知 | true / false |
| A22 | 跨用户访问设备 | 404 |
| A23 | CLI `bw login` | 成功，`bw status` 显示 unlocked |
| A24 | CLI `bw logout` | 本地登录态清除；服务端 session 可撤销（如实现登出端点） |
| A25 | 日志检查 | 测试输出不含密码、HMAC、token |

> A24 的"服务端撤销"取决于官方 CLI 是否调用撤销端点；若 CLI 仅在本地登出，则验收为本地状态清除 + 文档说明。refresh 撤销通过直接调用刷新接口验证。

## 6. 测试计划

### 6.1 单元

- `lib/crypto`：HMAC 稳定性、常量时间比较、随机 token 长度/唯一性。
- `lib/jwt`：签发/验签、过期、篡改、base64url。
- 字段归一化：camel/snake 兼容、注册新旧格式提取。

### 6.2 集成（`tests/m1-*.spec.ts`）

- prelogin 4 例（A1–A3）。
- 注册 5 例（A4–A8）。
- 登录/刷新 6 例（A9–A14、A17–A18）。
- 鉴权 4 例（A15–A16、禁用、安全戳）。
- profile/设备 5 例（A19–A22）。

### 6.3 E2E

```bash
BITWARDENCLI_APPDATA_DIR=/tmp/cw-bw bw config server http://127.0.0.1:8787
BITWARDENCLI_APPDATA_DIR=/tmp/cw-bw bw login user@example.com password --raw
BITWARDENCLI_APPDATA_DIR=/tmp/cw-bw bw status
BITWARDENCLI_APPDATA_DIR=/tmp/cw-bw bw logout
```

成功标准：login 返回 session key；status 为 `unlocked`；服务端日志无密码/哈希。

## 7. 依赖与风险

| 风险 | 应对 |
| --- | --- |
| CLI 版本字段变化 | 固定 2025.10.0 为基线；抓包确认后更新 protocol 文档 |
| `Key`/`PrivateKey` 缺失导致客户端"需要迁移密钥" | 注册必须保存 key 与 privateKey；测试断言非空 |
| 刷新错误码不符合 CLI 预期 | 精确断言 `{"error":"invalid_grant"}` |
| 免费版 10ms CPU | 登录路径仅 HMAC + D1 查询；禁止 KDF |
| 响应字段大小写 | 以 protocol 文档为准；客户端兼容仅作兜底 |

## 8. 实现与验证记录

- 测试：46 个用例通过（M1 集成 + crypto/JWT 单元 + M4 加固基线）。
- CLI 2025.10.0：`bw config server` → `bw login e2e2@example.com ... --raw` → `BW_SESSION=... bw status` 返回 `unlocked`。
- 密钥材料：`scripts/e2e/lib/bitwarden-crypto.mjs` 生成与客户端一致的 masterPasswordHash、master-key 加密 user key 与 RSA 私钥。
- 已在 `feat/m2-vault`、`feat/m3-2fa` worktree 中复用本阶段基础层。

## 8.1 完成定义（DoD）

- [ ] 代码通过 `pnpm typecheck`
- [ ] `tests/m1-*.spec.ts` 全部通过（A1–A23 有映射）
- [ ] CLI E2E 按第 6.3 节通过并记录实际输出
- [ ] 文档：protocol 契约与实现一致；ADR 无新增未记录决策
- [ ] 无敏感日志；错误路径不返回内部信息
- [ ] 提交信息清晰，变更范围仅限 M1 文件
