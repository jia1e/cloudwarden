# ADR-0004：错误模型与客户端兼容策略

- 状态：已接受
- 日期：2026-12-07
- 影响阶段：M1–M4

## 背景

Bitwarden 客户端对错误响应有特定解析逻辑：

- 刷新令牌失败必须是 HTTP 400 且 `error = "invalid_grant"`，否则 CLI 不会清理本地登录态。
- 2FA 挑战是 HTTP 400，并携带 `TwoFactorProviders` / `TwoFactorProviders2`。
- 普通 API 错误读取 `error` 或 `Message` 字段。
- 客户端响应字段解析只做首字母大小写兼容；字段命名错误会导致静默失败。

## 决策

1. **Identity 错误**：`{"error":"<可读消息>"}`；refresh 固定 `{"error":"invalid_grant"}`。
2. **API 错误**：`{"error":"<消息>"}`；校验失败额外附 `issues:[{path,message}]`（客户端会忽略）。
3. **2FA 挑战**：HTTP 400 + `TwoFactorProviders`（数组）+ `TwoFactorProviders2`（对象）+ `error`。
4. **状态码约定**：
   - 400 参数/凭据错误（Bitwarden 历史行为）
   - 401 未认证/令牌失效
   - 403 已认证但禁止（MVP 基本不用）
   - 404 资源不存在或不属于当前用户
   - 409 冲突（重复注册）
   - 429 限流
   - 500 仅未预期异常，响应固定 `{"error":"Internal Server Error"}`，日志记录栈
5. **字段兼容**：
   - prelogin 同时返回 PascalCase 与 camelCase 两套 KDF 字段 + `kdfSettings`。
   - token 返回 PascalCase（CLI 2025.10 实测）并保留 `Key` 与 `UserDecryptionOptions`。
   - sync/cipher/folder 采用 Bitwarden 传统字段名（`Id`、`Name`、`RevisionDate`、`Object` 等）。
   - 允许并忽略未知请求字段；不新增会改变客户端语义的字段。
6. **CORS**：允许任意 Origin；暴露必要头；预检 204。个人自托管场景以可用性优先。
7. **不泄露内部信息**：SQL 错误、栈、pepper、token、请求体不进入响应与日志。

## 备选方案

| 方案 | 问题 |
| --- | --- |
| 全部使用 REST 规范状态码（401/403/422） | 客户端按 400 处理凭据错误，可能不显示错误 |
| 统一 `{code,message}` 自定义结构 | 客户端无法解析 |
| 严格只返回一套大小写字段 | 不同客户端版本可能失败 |

## 后果

- 兼容性优先于 REST 纯粹性；文档明确列出每个端点的状态码。
- 2FA 和 refresh 的错误路径必须有集成测试，避免回归。
- 新增客户端版本时，先用 `docs/testing/e2e-bitwarden-cli.md` 的抓包方法确认字段，再扩展。

## 验证

- 集成测试断言 refresh 错误体精确等于 `{"error":"invalid_grant"}`。
- 集成测试断言 2FA 挑战状态 400 且包含两个 provider 字段。
- E2E：错误密码登录 CLI 输出可读错误；refresh 失效后 CLI 自动登出。
