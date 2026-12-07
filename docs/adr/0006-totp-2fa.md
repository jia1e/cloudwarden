# ADR-0006：TOTP 两步验证由服务端保存 secret

- 状态：已接受
- 日期：2026-12-07
- 影响阶段：M3

## 背景

Bitwarden 的 TOTP 2FA 是服务端验证的第二因子。客户端调用 `get-authenticator` 获取待激活的 Base32 secret，用户在验证器中录入后提交一次验证码完成激活；之后登录需要同时提供密码与 6 位 TOTP。

Vaultwarden 将 secret 明文存于 `twofactor.data`，并记录 `last_used` 时间步防止重放。

## 决策

1. `twofactor` 表保存 TOTP secret（Base32 文本）、`enabled`、`last_used`。
2. 激活流程：
   - `get-authenticator` 返回 `{authenticator:{enabled,key}, userVerificationToken}`；`key` 为 20 字节 Base32 secret。
   - `userVerificationToken` 使用 `JWT_SECRET` 签发的短期 HMAC token（5 分钟），绑定 `user_uuid + key + enabled`，防止越权激活。
   - `authenticator`（POST/PUT）校验 token、Base32 长度、TOTP 码后写库并生成恢复码。
3. 登录校验：
   - 查询用户启用的 provider；若无 → 直接通过。
   - 若提供 `twoFactorProvider=0` 与 `twoFactorToken`，验证 TOTP；允许 ±1 个时间步（可配置），且 `last_used` 必须严格递增。
   - 校验失败返回 400（带 `TwoFactorProviders`），不签发 token。
4. 恢复码：20 字节 Base32，存 `users.totp_recover`；`recover` 端点验证后清除 2FA 并允许登录。
5. 时间源：服务端 UTC；测试注入固定时间以稳定断言。

## 备选方案

| 方案 | 问题 |
| --- | --- |
| 客户端加密 secret 后服务端只存储密文 | 服务端无法验证 TOTP，需客户端解密后回传，违背 2FA 服务端验证模型 |
| 依赖第三方 2FA 服务 | 引入网络依赖与费用，免费版不可行 |
| 只支持恢复码 | 不满足官方客户端 2FA 流程 |

## 后果

- 数据库泄露会暴露 TOTP secret，可被用于生成验证码；但攻击者仍需主密码，且数据库泄露已意味着高风险。M4 可评估使用 `PASSWORD_PEPPER` 加密 secret。
- 免费版无需额外依赖；TOTP 计算为 HMAC-SHA1（WebCrypto 支持），成本可忽略。
- 禁止在日志中输出 secret、验证码、恢复码。

## 验证

- 单元测试：RFC 6238 测试向量（SHA-1，6 位，30 秒）。
- 集成测试：激活→登录挑战→错误码失败→正确码成功→重放同一时间步失败→恢复码可用。
- E2E：`bw login --method 0 --code <code>` 成功。
