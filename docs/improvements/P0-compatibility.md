# P0：泛客户端兼容（API 硬切换 + v2 密钥）

- 状态：草案，待审核
- 目标：把当前“CLI 可用”提升为“官方桌面端/扩展/移动端可用”
- 依赖：[api-alignment.md](api-alignment.md)
- 估算：10–14 人日（含真实客户端环境）

## 1. 背景

M1–M4 已通过 CLI 2025.10.0 验证，但当前 API 与 Vaultwarden 存在显式差异：

- 响应字段以 PascalCase 为主，Vaultwarden 为 lowercase/camelCase；
- `Object` 使用 `cipher`，Vaultwarden 为 `cipherDetails`；
- `Permissions` 使用 `Delete/Restore`，Vaultwarden 为 `delete/restore`；
- 错误响应为紧凑 `{error}`，Vaultwarden 为完整 `message/validationErrors/errorModel`；
- 缺少 `AccountKeys`、`accountKeys`、`userDecryption`、`signedPublicKey` 等 v2 字段；
- `/api/config` 缺少 `settings/push/sso/fillAssistRules/communication`；
- 存在非 Vaultwarden 路由别名（根 `/accounts/register`）。

CLI 因解析器只做首字母大小写兼容而通过，但这不是泛客户端兼容的证明。P0 进行**一次性 API 硬切换**，不保留双写字段。

## 2. 范围

### 2.1 包含

1. API 严格对齐规范落地（[api-alignment.md](api-alignment.md)）。
2. v2 密钥字段与 `GET/POST /api/accounts/keys`。
3. `/api/config`、profile、sync、cipher/folder/device、错误模型完整对齐。
4. 契约测试 + 真实客户端矩阵（CLI/Desktop/Extension/Mobile）。
5. 迁移、文档、E2E 脚本同步更新。
6. 移除非 Vaultwarden 业务别名。

### 2.2 不包含

- P1 的注册开关、CORS/限流配置、部署运维。
- P2 的账号生命周期、邮件、2FA remember/email、cipher 归档/导入。
- P3 的附件/Sends/通知等。
- P4 的组织/SSO/WebAuthn/管理面。

## 3. 数据变更（migration 0003）

### 3.1 `users` 新增列

| 列 | 类型 | 说明 |
| --- | --- | --- |
| `signed_public_key` | TEXT | v2 账户签名公钥；v1 为 NULL |
| `security_state` | TEXT | v2 安全状态（客户端提供） |
| `security_version` | INTEGER | 2 表示 v2；v1 为 NULL |
| `key_id` | TEXT | 用户 key 标识；可空 |
| `v2_upgrade_token` | TEXT | v2 升级令牌；可空 |

### 3.2 新增 `user_signature_key_pairs`

按 Vaultwarden `2026-10-09-120000_user_crypto_v2`：

```sql
CREATE TABLE user_signature_key_pairs (
    uuid                TEXT NOT NULL PRIMARY KEY,
    user_uuid           TEXT NOT NULL UNIQUE REFERENCES users(uuid) ON DELETE CASCADE,
    signature_algorithm INTEGER NOT NULL, -- 0=ed25519, 1=mldsa44
    signing_key         TEXT NOT NULL,
    verifying_key       TEXT NOT NULL,
    created_at          TEXT NOT NULL,
    updated_at          TEXT NOT NULL
);
```

### 3.3 注册/密钥写入

- 旧格式注册：只写 `private_key/public_key`，`signed_public_key/security_state/security_version/signature_key_pair` 为 NULL。
- 新格式注册：接受 `accountKeys` 嵌套结构，校验 v2 三项（signedPublicKey/signatureKeyPair/securityState）同时存在或同时缺失；按 Vaultwarden 行为写入。
- `GET /api/accounts/keys`：无 key pair 返回 404；有则返回 `key/publicKey/privateKey/accountKeys`。
- `POST /api/accounts/keys`：已存在 key pair 返回错误；否则写入并返回 keys 结构。

### 3.4 v1/v2 兼容边界

- v1 账户返回 `accountKeys` 时，`signedPublicKey/securityState/signatureKeyPair` 为 null，但 `object:"privateKeys"` 与 `publicKeyEncryptionKeyPair` 必须存在。
- v2 账户返回完整结构；`sync.userDecryption` 按 Vaultwarden lowercase 结构输出。
- 不根据客户端版本返回不同字段；字段全集始终返回，值按账户状态决定。

## 4. 端点与行为变更

| 端点 | P0 变更 |
| --- | --- |
| `POST /api/accounts/prelogin` | 新增；返回 lowercase `kdf*`/`kdfSettings`/`salt`，不返回 `Object` |
| `POST /identity/accounts/prelogin` | 同步上述结构 |
| `POST /identity/connect/token` | 补 `AccountKeys`；移除 `ResetMasterPassword`；JWT 补 `devicetype`；`iss` 使用 origin\|login |
| `POST /identity/accounts/register/finish` | 支持 v2 `accountKeys`；删除旧 `/api/accounts/register` 与 `/identity/accounts/register` 别名 |
| `GET /api/accounts/profile` | 改 lowercase 字段；补 `accountKeys/_status/avatarColor/organizationsNew` |
| `PUT/POST /api/accounts/profile` | 返回同一 lowercase profile |
| `GET /api/accounts/keys` | 新增 |
| `POST /api/accounts/keys` | 新增 |
| `GET /api/sync` | 改 lowercase；补 `policiesNew/userDecryption`；`domains` 字段 lowercase/null |
| `GET /api/folders*` | 改 lowercase `id/revisionDate/name/object` |
| `GET /api/ciphers*` | 改 `object:"cipherDetails"`、lowercase、`organizationUseTotp`、`archivedDate`、`permissions{delete,restore}`、类型 6–8 |
| `GET /api/devices*` | 改 lowercase `id/name/type/identifier/creationDate/lastActivityDate/isTrusted/object`；列表 `{data,continuationToken,object}`；knowndevice 返回裸布尔值并只读请求头 |
| `GET /api/config` | 补 `settings/environment.sso/fillAssistRules/push/communication`；版本 `2026.6.0` |
| 错误响应 | API 统一完整 ErrorModel；404 使用 Vaultwarden 嵌套 error；refresh/2FA 例外 |
| 时间 | 全部响应日期改为 RFC3339 6 位微秒 |

## 5. 真实客户端矩阵

| 客户端 | 环境 | 必测 |
| --- | --- | --- |
| Bitwarden CLI 2025.10.0 | 本地/HTTPS staging | 配置、登录、2FA、sync、CRUD、refresh |
| Desktop（记录版本） | HTTPS staging | 登录、解锁、sync、创建/编辑/删除、锁定/解锁 |
| Browser Extension（记录版本） | HTTPS staging + 浏览器 | 登录、sync、自动填充读取、创建条目 |
| Mobile iOS/Android（记录版本） | HTTPS staging + 真机/模拟器 | 登录、sync、2FA、创建/编辑 |

**环境要求**：P0 开始前必须有一个可访问的 HTTPS staging（Cloudflare 部署或可信隧道），因为桌面/移动端不接受纯 HTTP 自托管地址。

每个客户端记录：版本、平台、通过项、失败项、请求/响应摘要（脱敏）。失败项进入 P0 缺陷列表，修完后重跑。

## 6. 契约测试设计

新增 `tests/contracts/`：

1. **字段全集测试**：对 prelogin/token/profile/keys/sync/cipher/folder/device/config 响应做 golden JSON 断言。
2. **字段不存在测试**：断言旧字段 `Id/Name/Profile/Ciphers/Delete/Restore` 等不出现。
3. **错误结构测试**：每个错误分支断言 Vaultwarden ErrorModel/特殊结构/状态码。
4. **日期格式测试**：所有日期匹配 `^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$`。
5. **v2 账户测试**：v1/v2 注册、keys、profile、sync 的 `AccountKeys/accountKeys/userDecryption` 结构。
6. **客户端 E2E**：CLI 脚本更新；Desktop 等手工矩阵记录到 `docs/testing/e2e-log.md`。

## 7. 验收标准

| # | 验收项 | 预期 |
| --- | --- | --- |
| A1 | 旧响应字段清除 | `src/` 中不再生成 PascalCase API 字段；契约测试断言不存在 |
| A2 | prelogin | 两个路径返回 Vaultwarden lowercase 结构；未知邮箱按 Vaultwarden 确定性 KDF 选择规则 |
| A3 | token | 含 `AccountKeys`、`UserDecryptionOptions`、`Key`（有值时）；无 `ResetMasterPassword`；JWT 可解码出 `devicetype` |
| A4 | profile/keys | lowercase 全集；v1 的 accountKeys 为 null 字段结构；v2 完整 |
| A5 | sync | lowercase 全集；`userDecryption` 存在；`excludeDomains` → `domains:null` |
| A6 | cipher/folder/device | `cipherDetails`、lowercase、permissions/archivedDate/类型 6–8、设备字段全集 |
| A7 | config | 字段全集；`disableUserRegistration` 可配置；版本/环境 URL 正确 |
| A8 | 错误 | 普通 API ErrorModel；404 嵌套；refresh invalid_grant；2FA 挑战；状态码符合 Vaultwarden |
| A9 | 日期 | 全部 6 位微秒 RFC3339 |
| A10 | 路由 | 删除根 `/accounts/register`；新增 `/api/accounts/prelogin`；canonical 路径唯一 |
| A11 | CLI E2E | `pnpm e2e` / `pnpm e2e:2fa` 通过 |
| A12 | Desktop E2E | 登录、解锁、sync、CRUD 通过 |
| A13 | 扩展/移动端 | 至少完成登录 + sync + 读取；CRUD 按平台能力 |
| A14 | 无回归 | 现有鉴权/越权/限流/2FA 安全测试继续通过（断言按新结构更新） |

## 8. 交付物

- `api-alignment.md` 对应的代码改造与测试。
- migration 0003 + 更新后的本地/远端迁移。
- `tests/contracts/*` golden fixtures。
- 更新后的 `docs/architecture/protocol.md`、`docs/architecture/data-model.md`。
- 更新后的 E2E 脚本与 `docs/testing/e2e-log.md`。
- 客户端矩阵结果与已知问题清单。

## 9. 风险

| 风险 | 影响 | 应对 |
| --- | --- | --- |
| 硬切换破坏现有测试 | 大量断言重写 | 先建立契约测试，再改实现；旧测试不保留兼容层 |
| 桌面/移动端无环境 | 无法验证泛客户端 | 提前准备 HTTPS staging；无法覆盖的项明确记录为未验证，不得声称通过 |
| v2 密钥结构复杂 | 注册/keys 实现错误 | 用 Vaultwarden 源码 + 真实客户端请求样本做 golden 测试 |
| 字段大小写误判 | 客户端解析失败 | 以 Vaultwarden 源码为准；禁止“首字母容错”依赖 |
| 日期格式变化 | 客户端排序/比较异常 | 统一 formatter；测试正则校验 |
| 错误结构变化 | 客户端错误处理失败 | 逐端点契约测试，尤其 refresh/2FA/404 |

## 10. 实现记录（2026-12-08）

- 已完成：API 硬切换、完整 ErrorModel/6 位微秒日期、v2 accountKeys/keys 端点、config/profile/sync/cipher/device 契约、契约测试。
- 已验证：`pnpm test` 177 用例（含 P0 契约测试）、CLI 2025.10.0 E2E、TOTP 2FA E2E。
- 未验证：Desktop/Extension/Mobile（无 GUI/HTTPS 环境）；部署到 Cloudflare（无账号凭据）。
