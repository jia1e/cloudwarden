# Cloudwarden 改进计划：P0–P3 设计文档

- 状态：**v0.2 已实现（P0–P3）；环境受限项见各阶段文档**
- 日期：2026-12-07
- 对照基线：Vaultwarden `~/GitHub/dani-garcia/vaultwarden`（当前 `388b74e`）
- 当前实现：Cloudwarden `main`（M1–M4 已完成，CLI 2025.10.0 已验证）

## 1. 本轮范围与硬性原则

### 1.1 范围

本目录只覆盖 **P0–P3**：

| 级别 | 主题 | 是否本轮 |
| --- | --- | --- |
| P0 | 泛客户端兼容：API 严格对齐 Vaultwarden、v2 密钥字段、契约测试、真实客户端矩阵 | ✅ |
| P1 | 公网部署安全：注册开关、CORS/IP/限流、部署/备份/回滚、secret 轮换、可观测性 | ✅ |
| P2 | 个人 Vault 体验：密码/KDF 请求对齐（不含服务端 PBKDF2 升级）、账号生命周期、cipher 扩展、2FA remember/email、设备推送、邮件基础设施 | ✅ |
| P3 | 文件与轻协作：附件、Sends、通知、Auth Requests、紧急访问 | ✅ |
| P4 | 组织/集合、SSO/OIDC、WebAuthn/Passkey、管理后台、事件审计 | ❌ 后续 |
| P5 | 长尾兼容、多数据库、Vaultwarden DB 直接兼容等 | ❌ 明确不建议或按需 |

### 1.2 硬性原则（本次审核重点）

1. **API 以 Vaultwarden 为唯一契约**：路径、方法、字段名、字段大小写、`object` 值、null/空数组语义、错误结构、HTTP 状态码均按 Vaultwarden 对应源码实现。
2. **不做双写字段**：不保留 PascalCase/camelCase 两套响应，不返回兼容别名，不写“客户端 A 用这套、客户端 B 用那套”的分支。现有自定义字段（如 `Object:"prelogin"`、PascalCase `Id/Name`、紧凑 `{error}`）在 P0 中一次性移除。
3. **允许破坏性变更**：P0 是有计划的 API 硬切换；测试、E2E 脚本、协议文档同步重写。切换后必须以官方 CLI + Desktop/Extension/Mobile 重新验收。
4. **免费版约束不破**：仍运行在 Workers 免费版 + D1；不引入服务端慢哈希、付费组件或无法在免费额度内工作的后台进程。
5. **文档先行**：P0–P3 每个阶段先完成需求、接口契约、数据变更、验收用例与风险评审，再编码。
6. **TDD**：每个端点先有契约测试/失败用例，再实现；测试直接断言 Vaultwarden 字段全集与错误结构。
7. **中文文档与注释**：新增文档、代码注释、提交说明使用中文；HTTP 字段、命令、标识符保持原样。

## 2. 差异 → 计划映射

| 与 Vaultwarden 的差异 | 处理阶段 | 说明 |
| --- | --- | --- |
| PascalCase vs camelCase/lowercase、`cipher` vs `cipherDetails` | P0 | 一次性硬切换，无字段双写 |
| 缺 `AccountKeys/accountKeys/userDecryption/signedPublicKey` | P0 | v2 密钥字段 + migration |
| `/api/config`、profile、sync、device、error 结构不完整 | P0 | 按 api-alignment.md 补全 |
| 未验证 Desktop/Extension/Mobile | P0 | 真实客户端矩阵 |
| 注册始终开放、CORS `*`、限流硬编码 | P1 | 配置化与安全默认值 |
| 无部署/备份/回滚演练、secret 不能轮换 | P1 | 上线门禁 |
| 账号生命周期、2FA remember/email、cipher 归档/导入缺失 | P2 | 个人体验补齐 |
| 附件、Sends、通知、Auth Requests、紧急访问缺失 | P3 | 文件与轻协作 |
| 组织/集合、SSO、WebAuthn、管理面缺失 | P4 | 后续 |
| Vaultwarden DB/备份直接兼容 | P5 | 明确不建议 |

## 3. 文档索引

| 文档 | 内容 | 审核关注 |
| --- | --- | --- |
| [api-alignment.md](api-alignment.md) | API 严格对齐规范：路由、字段、大小写、错误、日期、token/profile/sync/cipher/config 契约 | 是否同意移除所有自定义字段与别名 |
| [P0-compatibility.md](P0-compatibility.md) | P0 需求、v2 密钥数据模型、客户端矩阵、契约测试、验收 | P0 范围是否足够/是否过大 |
| [P1-production-security.md](P1-production-security.md) | 注册开关、CORS/IP/限流、部署/备份/回滚、secret 轮换、可观测性 | 安全默认值与上线门禁 |
| [P2-personal-vault.md](P2-personal-vault.md) | 密码/KDF 请求对齐、账号生命周期、cipher 扩展、2FA remember/email、推送、邮件 | 邮件供应商/推送是否纳入 |
| [P3-files-collaboration.md](P3-files-collaboration.md) | 附件、Sends、通知、Auth Requests、紧急访问 | R2/WebSocket 免费额度与范围 |

## 4. 建议执行顺序

```text
P0（兼容性硬切换）
  ├─ P0-A API 字段/对象/错误对齐
  ├─ P0-B v2 密钥字段与 GET/POST /accounts/keys
  ├─ P0-C config/profile/sync 完整性
  └─ P0-D 真实客户端矩阵 + 契约测试
        ↓
P1（可公网部署）
  ├─ 注册开关与初始化账号
  ├─ CORS/IP/限流配置化
  └─ 部署/备份/回滚/secret 轮换/可观测性
        ↓
P2（个人体验）
  ├─ 密码/KDF 请求对齐（不含服务端 PBKDF2 升级）
  ├─ 账号生命周期 + 邮件基础设施
  ├─ cipher 扩展（类型/归档/purge/partial/import/domains）
  ├─ 2FA remember/email
  └─ 设备推送（条件项）
        ↓
P3（文件与轻协作）
  ├─ 附件（R2）
  ├─ Sends
  ├─ 通知
  ├─ Auth Requests
  └─ 紧急访问
```

**P0 与 P1 可部分并行**，但公网暴露必须同时满足两者门禁；P2 依赖 P0 的 API 契约稳定；P3 依赖 P1 的部署/备份与 P2 的邮件基础设施（Sends/紧急访问需要邮件）。

## 5. 审核清单（请逐项确认）

### 4.1 API 对齐

- [ ] 同意 **移除双写/别名**，P0 一次性切换为 Vaultwarden 字段名与大小写。
- [ ] 同意 `cipherDetails`、`profile`、`sync` 等响应采用 Vaultwarden 的 lowercase/camelCase，而不是当前 PascalCase。
- [ ] 同意错误响应采用 Vaultwarden `message/validationErrors/errorModel/...` 结构（identity refresh 与 2FA 挑战例外）。
- [ ] 同意时间格式统一为 RFC3339 UTC、6 位微秒（如 `2026-12-07T12:34:56.123456Z`）。
- [ ] 同意移除非 Vaultwarden 的业务路由别名（健康检查 `/`、`/alive` 保留为运维端点）。
- [ ] 同意 P0 引入 v2 密钥字段（`AccountKeys`、`userDecryption`、`signedPublicKey` 等）并新增 migration。

### 4.2 安全与运维

- [ ] 同意 P1 默认 `SIGNUPS_ALLOWED=true`（与 Vaultwarden 一致）并在部署文档中要求初始化后关闭，还是默认 `false`？
- [ ] 同意 CORS 从 `*` 改为可配置白名单（默认仍允许 `*` 以免破坏现有客户端）。
- [ ] 同意限流阈值配置化，保留当前默认值。
- [ ] 同意 secret 轮换采用“双 pepper 校验 + 登录时渐进重写”，而非一次性强制改密。
- [ ] 同意部署/备份/回滚必须完成演练后才算 P1 完成。

### 4.3 P2/P3 范围

- [ ] 同意 P2 邮件基础设施作为条件项：邮件供应商未定时，邮箱验证/密码重置/邮箱变更不做门禁。
- [ ] 同意设备推送不接 Bitwarden 推送中继，只做 token 存储与端点（避免外部依赖）。
- [ ] 同意 P3 先做附件与 Sends，再做通知/Auth Requests/紧急访问。
- [ ] 同意组织/集合、SSO、WebAuthn、管理后台留到 P4，不纳入本轮。

## 6. 实现状态（2026-12-08）

- P0：API 硬切换、v2 密钥、契约测试完成；CLI E2E 通过。Desktop/Extension/Mobile 因无 GUI/HTTPS 环境未实测。
- P1：注册开关、CORS/IP/限流、secret 轮换、部署/备份/回滚脚本、request id 完成；远端部署未执行（无 Cloudflare 凭据）。
- P2：账号生命周期、密码/KDF 嵌套请求、cipher 扩展、2FA remember、域名写入完成；邮件供应商未接入，邮箱验证/邮箱 2FA 为禁用态。
- P3：附件、Sends、Auth Requests、紧急访问完成；通知端点明确返回 501 降级；Send 邮件 OTP、附件 orphan 扫描为后续项。
- 测试：见 `docs/testing/e2e-log.md` 与最终提交记录。

## 7. 变更控制

- 审核通过后，编码阶段若需偏离本文档，必须：
  1. 新增 ADR 或在对应文档记录“决策/理由/代价”；
  2. 更新验收用例；
  3. 在提交说明中标注影响的客户端与 API。
- 未经确认，不得新增 Vaultwarden 之外的响应字段，也不得恢复双写字段。
- P0 切换完成后，`docs/architecture/protocol.md` 与现有 M1–M4 测试需要同步重写；旧字段只保留在历史文档中，不再作为契约。

## 8. 当前不做

- 不追求与 Vaultwarden 数据库/备份直接兼容（密码存储、JWT、schema 均不同）。
- 不把服务端 PBKDF2/Argon2 加回登录路径（违反免费版 CPU 约束）。
- 不做多数据库适配、管理 UI、企业合规等 P4/P5 内容。
