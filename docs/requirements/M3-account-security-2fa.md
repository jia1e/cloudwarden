# M3 需求：账户安全、TOTP 2FA 与限流

- 阶段：M3（P1）
- 估算：3–4 人日
- 依赖：M1（身份/会话）、ADR-0002、ADR-0005、ADR-0006
- 状态：✅ 已完成（2026-12-07；C1–C20 测试/CLI E2E 通过）

## 1. 背景与目标

补齐账户自管理与第二因子：修改主密码/KDF、更新密钥、验证密码、启用/关闭 TOTP、恢复码，以及登录/注册/2FA 的基础限流。修改密码后必须使旧会话与 access token 失效。

## 2. 范围

### 2.1 包含

| Method | Path | 说明 |
| --- | --- | --- |
| POST | `/api/accounts/verify-password` | 校验 `masterPasswordHash` |
| POST | `/api/accounts/password` | 修改主密码（旧哈希 + 新哈希 + 新 key） |
| POST | `/api/accounts/kdf` | 修改 KDF 参数（需新哈希） |
| POST | `/api/accounts/keys` | 更新 encrypted private/public key |
| POST | `/api/accounts/security-stamp` | 轮换安全戳 |
| POST | `/api/accounts/password-hint` | 设置提示 |
| GET | `/api/two-factor` | 2FA provider 列表 |
| POST | `/api/two-factor/get-authenticator` | 获取/生成 TOTP secret |
| POST/PUT | `/api/two-factor/authenticator` | 激活 TOTP |
| POST/PUT | `/api/two-factor/disable` | 关闭 2FA（密码或 OTP） |
| POST | `/api/two-factor/get-recover` | 获取恢复码 |
| POST | `/api/two-factor/recover` | 用恢复码完成登录 |
| — | login token 端点 | 增加 2FA 挑战与校验 |
| — | 登录/注册/prelogin/2FA 限流 | 见 ADR-0005 |
| — | 密码/KDF 修改后撤销所有 session、轮换 security_stamp | ADR-0002 |

### 2.2 不包含

- 邮箱 2FA、WebAuthn、YubiKey、Duo
- 管理员强制 2FA、组织策略
- 账户删除、邮箱变更、API key 登录

## 3. 数据变更（migration 0002）

```sql
CREATE TABLE twofactor (
  uuid TEXT PRIMARY KEY,
  user_uuid TEXT NOT NULL REFERENCES users(uuid) ON DELETE CASCADE,
  atype INTEGER NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0,
  data TEXT NOT NULL,
  last_used INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (...),
  updated_at TEXT NOT NULL DEFAULT (...),
  UNIQUE (user_uuid, atype)
);

CREATE TABLE rate_limits (
  key TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (key, window_start)
);

ALTER TABLE devices ADD COLUMN twofactor_remember TEXT;
```

> 若 `devices` 已有 `twofactor_remember`，migration 中不得重复添加；以实际 schema 为准。

## 4. 接口与行为

### 4.1 verify-password

- 请求 `{masterPasswordHash}`。
- 用 ADR-0001 的 HMAC 比较；失败 400 `{"error":"Invalid password"}`。
- 成功 200，可返回 `{}` 或 master password policy（MVP 返回空对象）。

### 4.2 修改密码

请求（兼容两种命名）：

```json
{
  "masterPasswordHash": "<旧哈希>",
  "newMasterPasswordHash": "<新哈希>",
  "key": "<新 encrypted user key>"
}
```

行为：

1. 校验旧哈希；失败 400。
2. 校验新哈希非空、新 key 存在。
3. 更新 `password_hash = HMAC(pepper, newHash)`、`key`、`updated_at`。
4. 轮换 `security_stamp`；撤销该用户全部 sessions（`revoked_at=now`）。
5. 返回 200 `{}`（或安全戳/资料，按客户端实测；MVP 空对象）。

### 4.3 修改 KDF

请求：`{masterPasswordHash, newMasterPasswordHash, kdfType, kdfIterations, kdfMemory?, kdfParallelism?}`。

- 旧哈希校验；KDF 参数范围校验。
- 更新 KDF 与新密码哈希；轮换安全戳；撤销 sessions。
- 不改 `key`（客户端已用新主密钥重新加密）；若请求含 `key` 则一并更新。

### 4.4 keys

请求 `{encryptedPrivateKey, publicKey}`（兼容 `accountKeys` 新结构）。

- 更新 `private_key`、`public_key`；返回 200。
- 不触发安全戳轮换（与 Vaultwarden 保持一致时需实测；MVP 不轮换）。

### 4.5 security-stamp

- 轮换 `security_stamp`，撤销其他会话（可保留当前会话的 access token？MVP 统一撤销，客户端重新登录）。
- 返回 200 `{}`。

### 4.6 password-hint

- 请求 `{masterPasswordHash, hint}` 或 `{hint}`；需要密码校验。
- hint 长度 ≤ 50；返回 200。

### 4.7 TOTP

**获取/生成**

`POST /api/two-factor/get-authenticator`（body `{masterPasswordHash}` 校验）：

```json
{
  "authenticator": { "enabled": false, "key": "BASE32SECRET" },
  "userVerificationToken": "<HMAC token>"
}
```

- 若已启用，返回现有 secret 与 enabled=true。
- 未启用且不存在时生成 20 字节随机 Base32，但不落库（激活时再存）。
- `userVerificationToken`：HMAC-SHA256(JWT_SECRET, `u|uuid|key|enabled|exp`)，5 分钟。

**激活**

`POST/PUT /api/two-factor/authenticator`，body `{key, token, userVerificationToken}`：

1. 校验 verification token（绑定 user+key+enabled=false，未过期）。
2. Base32 解码后长度必须 20 字节。
3. 校验 TOTP（±1 时间步）。
4. 写 `twofactor`（atype=0，enabled=1，data=key，last_used=step）。
5. 生成 `users.totp_recover`（20 字节 Base32）若不存在。
6. 返回 `{authenticator:{enabled:true,key}}`。

**关闭**

`POST/PUT /api/two-factor/disable`，body `{masterPasswordHash}` 或 `{otp}`：

- 校验后删除 provider；清除 `totp_recover`；清理 devices 的 twofactor_remember。
- 返回 200 空对象。

**恢复码**

- `POST /api/two-factor/get-recover`（密码校验）→ `{code, object:"twoFactorRecover"}`。
- `POST /api/two-factor/recover`（body `{email, recoveryCode}`）→ 清除 2FA 后返回登录 token（与 password 登录相同结构）。
- 恢复码使用常量时间比较。

### 4.8 登录 2FA 流程

- token（password）校验密码后查询 `twofactor enabled`。
- 无启用 provider → 正常签发。
- 已启用：
  - 若提供 `twoFactorProvider=0` 且 `twoFactorToken` → 校验 TOTP；成功签发。
  - 若提供 `twoFactorProvider=5`（Remember）→ 校验设备 remember token（M3 可先不支持）。
  - 否则返回 400 挑战响应（protocol 3.5），不签发 token。
- TOTP 校验：`last_used` 严格递增；失败计数进入限流。

### 4.9 限流

按 ADR-0005：

- 登录 IP 20 次/5min、邮箱 10 次/5min。
- prelogin IP 60 次/5min。
- 注册 IP 5 次/小时。
- 2FA 用户 10 次/5min。
- 超限 429 + `Retry-After`；D1 异常 fail-open。

## 5. 验收标准

| # | 验收项 | 预期 |
| --- | --- | --- |
| C1 | verify-password 正确/错误 | 200 / 400 |
| C2 | 修改密码成功 | 新密码可登录；旧密码失败 |
| C3 | 修改密码后旧 access token | 401（安全戳变化） |
| C4 | 修改密码后旧 refresh token | 400 invalid_grant（会话撤销） |
| C5 | 修改 KDF | 新参数 prelogin 返回；登录成功 |
| C6 | KDF 越界 | 400；不修改数据 |
| C7 | 更新 keys | DB 更新；profile/sync 返回新值 |
| C8 | security-stamp 轮换 | 旧 token 401 |
| C9 | 激活 TOTP | 200；`GET /two-factor` 显示 enabled |
| C10 | 登录未带 2FA | 400 挑战；`TwoFactorProviders` 含 0 |
| C11 | 错误 TOTP | 400；不签发 token |
| C12 | 正确 TOTP | 200 签发 token |
| C13 | 同一 TOTP 重放 | 400 |
| C14 | 恢复码登录 | 清除 2FA 并签发 token |
| C15 | 关闭 2FA | 之后登录不再挑战 |
| C16 | 登录限流 | 超限 429，`Retry-After` 存在 |
| C17 | 不同 IP/邮箱互不影响 | 验证键隔离 |
| C18 | D1 限流异常 | fail-open，不阻断登录 |
| C19 | 日志 | 无 secret/验证码/恢复码/哈希 |
| C20 | CLI 2FA 登录 | `bw login --method 0 --code <totp>` 成功 |

## 6. 测试计划

- 单元：TOTP RFC 6238 向量、Base32、verification token 过期/篡改、限流键构造。
- 集成：C1–C19，重点 C3/C4/C11/C13/C16。
- E2E：启用 TOTP（API）→ CLI 登录挑战 → 生成 TOTP → 成功；恢复码流程。

## 7. 风险

| 风险 | 应对 |
| --- | --- |
| TOTP 时间漂移 | 允许 ±1 步；文档提示服务器时间同步 |
| 2FA secret 明文存储 | M4 安全评审；可选 pepper 加密（后续 ADR） |
| 修改密码后当前会话立即失效 | 客户端按 401 重新登录；E2E 验证 |
| 限流写放大 | 正常使用频率低；M4 观察 D1 写指标 |
| CLI 不调用撤销端点 | 用 refresh 接口直接验证撤销；文档说明本地登出行为 |

## 8. 实现与验证记录

- 集成/单元测试：`tests/m3-account-security.spec.ts`（12）、`m3-twofactor.spec.ts`（15）、`m3-totp.spec.ts`（20）、`m3-rate-limit.spec.ts`（5），共 52 例通过。
- CLI E2E：`pnpm e2e:2fa` 完成启用 TOTP→无码挑战→`bw login --method 0`→恢复码清理；详见 `docs/testing/e2e-log.md`。
- 限流：D1 固定窗口；测试通过 `beforeEach` 清空计数保证隔离。
- 已知：2FA secret 明文存储（ADR-0006）；恢复码登录不轮换 security_stamp；过期限流行仅惰性清理。

## 9. DoD

- [ ] `pnpm typecheck` / `pnpm test` 通过
- [ ] C1–C20 有测试或 E2E 证据
- [ ] migration 0002 可在空库/已有库执行
- [ ] 文档与实现一致
- [ ] 无敏感日志

## 9. 实现说明（feat/m3-2fa 分支）

- TOTP：`src/lib/totp.ts` 使用 WebCrypto HMAC-SHA1；Base32 无填充；`verifyTotp` 允许 ±1 时间步，并要求命中的时间步严格大于 `last_used`。
- `userVerificationToken`：格式 `uvt1.<base64url(u|uuid|key|enabled|exp)>.<HMAC-SHA256>`，HMAC 输入带 `cloudwarden:2fa-uvt:` 前缀，5 分钟有效。不是 JWT，无法通过 Bearer 鉴权。
- 恢复码：激活时生成 20 字节 Base32 恢复码；`recover` 规范化为大写并去空白后做常量时间比较。
- 限流：`src/services/rate-limit.ts` 使用 D1 固定窗口 UPSERT；D1 异常 fail-open；IP 取 `CF-Connecting-IP`，缺省 `local`。登录 2FA 校验失败按 `2fa:user:<uuid>` 计数。
- 注册限流在字段校验与重复账号检查通过后计数，使无效请求不消耗注册配额。
- password-hint：提供 `masterPasswordHash` 时校验；兼容仅 `{hint}` 的旧请求体（依赖 Bearer 会话鉴权）。hint 上限 50，空字符串清空提示。
- 已知限制：profile 响应不包含 `PublicKey`（M1 既有契约），公钥更新可通过 DB 验证；2FA 激活依赖密码 + `userVerificationToken`，未额外计入 2FA 限流。
