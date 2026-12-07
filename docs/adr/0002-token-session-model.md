# ADR-0002：访问令牌与刷新会话模型

- 状态：已接受
- 日期：2026-12-07
- 影响阶段：M1、M3

## 背景

Bitwarden 客户端把 `access_token` 当作 Bearer token，并会**解码** JWT 读取 `sub`、`name`、`email`、`email_verified`、`premium`、`client_id`；刷新时会把 access token 中的 `client_id` 回传。刷新令牌需要可撤销、可轮换，且不能以明文落库。

Vaultwarden 使用 RS256 JWT；Cloudwarden 运行在 Worker 内，管理 RSA 私钥增加复杂度和冷启动开销，且客户端不校验签名。

## 决策

1. **Access token**：HS256 JWT，`JWT_SECRET` 来自 secret；有效期 2 小时。
   - Claims：`iss`、`sub`、`iat`、`nbf`、`exp`、`client_id`、`device`、`sstamp`、`name`、`email`、`email_verified`、`premium`、`scope`、`amr`。
   - `sstamp` 与 `users.security_stamp` 绑定；修改密码/KDF 后自动失效。
   - 中间件校验签名、`exp`/`nbf`、`sub`、用户状态和安全戳。
2. **Refresh token**：32 字节密码学随机值（base64url，不透明），有效期 30 天。
   - 数据库只存 `SHA-256(refresh_token)`，与会话行绑定 `user_uuid`、`device_uuid`。
   - 每次刷新**轮换**：旧会话写 `revoked_at`，创建新会话；旧 token 立即失效。
3. **登出/撤销**：删除或标记 session；不维护 access token 黑名单（短 TTL 已足够）。
4. **设备绑定**：登录时按客户端 `deviceIdentifier` upsert 设备；refresh 校验 token 中的 `device` 与 session 一致。
5. **Cookie 不使用**：仅 Bearer，避免 CSRF；CORS 允许 Web Vault。

## 备选方案

| 方案 | 优点 | 缺点 |
| --- | --- | --- |
| RS256（Vaultwarden） | 公私钥分离 | Worker 管理私钥复杂；冷启动/包体增加；客户端不验签 |
| 不透明随机 access token + DB 查询 | 可即时撤销 | 每个请求多一次 D1 读；免费版读额度压力大 |
| 无状态 refresh（JWT） | 无需存储 | 无法撤销/轮换，泄露后长期有效 |
| 本决策（HS256 + 哈希 session） | 无状态校验 + 可撤销 | 需要 secret 轮换方案；刷新有一次 D1 写 |

## 后果

- 令牌泄露的窗口被 access TTL 限制；refresh 泄露可通过撤销/轮换缓解。
- `JWT_SECRET` 轮换会使所有 access token 失效，但 refresh 仍有效；需在运维文档中说明。
- D1 写放大：每次登录 1 行 session、每次刷新 2 行写；免费版 10 万写/天可支撑约 5 万次登录/刷新，满足个人部署。

## 验证

- 集成测试：登录→访问受保护端点→刷新→旧 refresh 失效→新 access 可用。
- 安全测试：篡改 JWT 签名、过期 token、错误 `sstamp`、禁用用户均 401。
- E2E：`bw login` → `bw status` → `bw logout`；确认服务端 session 被撤销。
