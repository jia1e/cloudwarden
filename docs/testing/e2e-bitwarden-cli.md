# Bitwarden CLI 端到端测试手册

## 1. 基线

- 客户端：Bitwarden CLI **2025.10.0**（`bw --version`）
- 服务端：本地 `pnpm dev`，默认 `http://127.0.0.1:8787`
- 数据目录：`BITWARDENCLI_APPDATA_DIR=/tmp/cw-bw`（隔离，避免污染个人配置）

## 2. 准备

```bash
cd /Users/zhang/cloudwarden
rm -rf /tmp/cw-bw && mkdir -p /tmp/cw-bw
pnpm db:migrate:local
pnpm dev --port 8787 --ip 127.0.0.1   # 另开终端
```

创建测试用户（服务端注册接口 + 客户端哈希），可用 `scripts/e2e/register.mjs`（M4 提供）：

```bash
node scripts/e2e/register.mjs user@example.com password123 --url http://127.0.0.1:8787
```

脚本必须使用与客户端一致的算法：`PBKDF2(masterKey, password, 1)`，Argon2 用户同理。

## 3. 用例

### E2E-1 配置服务器与登录

```bash
export BITWARDENCLI_APPDATA_DIR=/tmp/cw-bw
bw config server http://127.0.0.1:8787
bw login user@example.com password123 --raw
bw status
```

预期：

- `bw config server` 返回保存成功；`/api/config` 200。
- `bw login` 输出 session key（base64）。
- `bw status` 为 `unlocked`（或 `locked` 取决于客户端行为；必须能解锁 vault）。

失败排查：查看 Worker 日志，确认 `POST /identity/connect/token` 状态；检查 token 响应 `Key`/`PrivateKey` 非空。

### E2E-2 同步与读取

```bash
export BW_SESSION="$(bw login user@example.com password123 --raw)"
bw sync
bw list items
bw list folders
```

预期：无错误；空 vault 返回空列表。

### E2E-3 创建/编辑/删除条目（M2）

根据 CLI 能力使用模板：

```bash
bw get template item > item.json
# 修改 item.json：type/name/login.username/login.password（加密值由客户端处理）
cat item.json | bw encode | bw create item
bw list items
```

若 CLI 对模板字段要求交互，则用直接 API 创建并仅用 CLI 验证读取；写入路径由集成测试覆盖。最终 E2E 脚本必须明确采用哪种方式。

### E2E-4 2FA（M3）

1. 通过 API 启用 TOTP（脚本从 `get-authenticator` 拿 secret）。
2. 计算当前 TOTP：

   ```bash
   node scripts/e2e/totp.mjs <BASE32_SECRET>
   ```

3. 登录：

```bash
bw login user@example.com password123 --method 0 --code 123456 --raw
```

预期：成功；错误 code 失败并提示。

### E2E-5 刷新与登出

```bash
bw logout
bw status   # unauthenticated
```

并验证服务端：旧 refresh token 调用 `connect/token` 返回 400 `invalid_grant`。

## 4. 结果记录

每次 E2E 在提交说明或 `docs/testing/e2e-log.md` 记录：

- 日期、CLI 版本、服务端提交
- 通过的用例编号
- 失败项与日志摘要
- 已知限制（如 CLI 不调用服务端登出）

## 5. 常见问题

| 现象 | 排查 |
| --- | --- |
| `bw config server` 报 ECONNREFUSED | Worker 未启动或端口不符 |
| login 提示 "Username or password is incorrect" | 用户名/密码/注册哈希算法；查 DB 是否有用户、HMAC pepper 是否一致 |
| login 后 status 为 locked 或无法 sync | token 响应缺 `Key`/`PrivateKey`，或 JWT 缺 `sub`/`client_id` |
| sync 报解析错误 | 响应字段大小写/类型与 protocol 不一致 |
| 2FA 一直挑战 | TOTP 时间偏差；服务端允许 ±1 步；检查 secret 大小写/Base32 |
| `bw` 读取个人配置 | 未设置 `BITWARDENCLI_APPDATA_DIR` |

## 6. 清理

```bash
bw logout || true
rm -rf /tmp/cw-bw
# 可选：删除本地 D1 测试数据
```
