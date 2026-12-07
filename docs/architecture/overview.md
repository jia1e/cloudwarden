# 架构总览

## 1. 目标与约束

Cloudwarden 是在 **Cloudflare Workers 免费版**上运行的 Bitwarden 兼容个人密码管理器服务端：

- 兼容官方 Bitwarden 客户端（CLI / 桌面端 / 浏览器扩展 / 移动端）。
- 服务端零知识：不接收、不存储主密码明文；Vault 数据由客户端端到端加密。
- 单 Worker + 单 D1 数据库，无独立服务器、无容器、无付费绑定。
- 所有用户级 API 强制 `user_uuid` 作用域；默认拒绝跨用户访问。
- 文档、注释、测试全部随代码交付。

### 1.1 免费版硬约束

| 资源 | 免费额度 | 架构影响 |
| --- | --- | --- |
| Workers 请求 | 100,000 次/天 | 合并查询、减少客户端轮询；不实现 WebSocket 通知（M5 再评估） |
| Workers CPU | **10 ms/请求** | **禁止服务端 PBKDF2/Argon2 等慢哈希**；登录只做 HMAC-SHA256 与常量时间比较 |
| Worker 体积 | 3 MiB（gzip 后） | 不引入重量级加密库；Argon2 仅在 M5 需要时按需加载 |
| D1 存储 | 5 GB | 单库、按用户分表索引；二进制附件不落 D1 |
| D1 读 | 5,000,000 行/天 | sync 使用一次 JOIN 查询，禁止 N+1 |
| D1 写 | 100,000 行/天 | 登录不写审计表；会话按需写入并定期清理 |
| 子请求 | 50 次/请求（免费） | 单请求内数据库查询数受控 |

> 约束来源：Cloudflare Workers/D1 免费计划（2025 年）。实现不得依赖付费特性（Durable Objects、R2、Queues、WebSocket 通知等），M5 如需使用必须单独评估。

## 2. 组件图

```mermaid
flowchart LR
  subgraph Clients[官方 Bitwarden 客户端]
    CLI[bw CLI]
    DESK[Desktop]
    EXT[Browser Extension]
    MOB[Mobile]
  end

  subgraph Worker[Cloudflare Worker]
    APP[Hono App]
    CORS[CORS / Logger]
    ID[Identity 路由]
    API[API 路由]
    AUTH[Bearer 鉴权中间件]
    H[Handlers]
    S[Services]
    L[lib: crypto / jwt / errors]
  end

  D1[(D1: cloudwarden-db)]

  Clients -->|HTTPS| APP
  APP --> CORS --> ID
  APP --> CORS --> API
  API --> AUTH --> H
  ID --> H
  H --> S --> L
  S --> D1
```

## 3. 请求生命周期

### 3.1 身份请求（无 Bearer）

```text
POST /identity/accounts/prelogin
  → 校验 email → 查 users → 返回 KDF 参数（未知邮箱返回默认值）

POST /identity/connect/token (form-urlencoded)
  → 解析 grant_type
  → password: 查用户 → 校验 enabled → 常量时间比较 password_hash → 设备 upsert
               → 2FA 检查（M3）→ 签发 access/refresh → 写 sessions
  → refresh_token: 校验 refresh 哈希/过期/撤销 → 轮换 → 新 access/refresh
```

### 3.2 业务请求（Bearer）

```text
GET /api/sync
  → authMiddleware: 解析 Bearer JWT → 验签 → 校验 exp/nbf → 查用户
                     → 校验 JWT.sstamp == users.security_stamp → c.set("user")
  → handler: 按 user_uuid 查询 → 组装响应
```

鉴权失败统一返回 `401 {"error":"Unauthorized"}`；安全戳不匹配视为凭据失效。

## 4. 模块职责

```text
src/
├── app.ts                 # 应用组装：CORS、日志、错误处理、路由挂载（只由核心维护者修改）
├── index.ts               # Worker 入口
├── env.ts                 # Bindings / Variables 类型
├── types.ts               # 跨模块共享类型
├── lib/
│   ├── errors.ts          # ApiError + 统一错误响应
│   ├── validation.ts      # Zod 解析与 400 映射
│   ├── crypto.ts          # HMAC、常量时间比较、随机数
│   ├── jwt.ts             # HS256 签发/校验、base64url
│   └── totp.ts            # TOTP（M3）
├── middleware/
│   ├── auth.ts            # Bearer 鉴权、用户加载、安全戳校验
│   └── rate-limit.ts      # 登录/注册/2FA 限流（M3）
├── services/
│   ├── db.ts              # D1 访问入口
│   ├── users.ts           # 用户查询/创建/更新/密码校验
│   ├── sessions.ts        # refresh token 哈希、轮换、撤销
│   ├── devices.ts         # 设备 upsert/列表
│   ├── ciphers.ts         # cipher 查询与映射（M2）
│   └── twofactor.ts       # 2FA 查询/校验（M3）
├── handlers/
│   ├── identity.ts        # prelogin/token/register（M1）
│   ├── accounts.ts        # profile/revision/verify-password/password/kdf/keys（M1/M3）
│   ├── devices.ts         # 设备 API（M1）
│   ├── vault.ts           # sync（M2）
│   ├── folders.ts         # 文件夹 CRUD（M2）
│   ├── ciphers.ts         # 密码条目 CRUD（M2）
│   └── twofactor.ts       # 2FA API（M3）
└── routes/                # 按 URL 前缀分组；各阶段只改自己的路由文件
```

**文件所有权**用于并行开发：M1 只改 `handlers/identity|accounts|devices`、`services/users|sessions|devices`、`middleware/auth`、`routes/identity|api`（仅挂载自己的子路由）；M2 只改 `handlers/vault|folders|ciphers`、`services/ciphers`、`routes/vault`；M3 只改 `handlers/twofactor`、`services/twofactor`、`lib/totp`、`middleware/rate-limit`、`routes/account-security|two-factor`。共享文件（`app.ts`、`env.ts`、`lib/*`、migration）由核心提前定型。

## 5. 免费版实现策略

| 问题 | 决策 |
| --- | --- |
| 主密码校验 | 客户端派生 `masterPasswordHash`，服务端用 HMAC-SHA256 + `PASSWORD_PEPPER` 存储/比较；不做服务端 KDF |
| 访问令牌 | HS256 JWT，2 小时；验签 + exp/nbf + 安全戳 |
| 刷新令牌 | 32 字节随机值，仅存 SHA-256 哈希；30 天；轮换 |
| sync 查询 | cipher + folder 映射一次 `LEFT JOIN`，避免 N+1 |
| 限流 | D1 固定窗口计数（M3），不依赖付费 Rate Limiting 绑定 |
| 附件/通知 | 不在 M1–M4 范围 |
| 日志 | 仅 method/path/status/耗时与异常栈；禁止请求体与敏感值 |

## 6. 可观测性与运维

- `wrangler.jsonc` 已开启 Observability；生产用 `wrangler tail` 排障。
- 统一错误处理记录异常栈，不向客户端泄露内部信息。
- 健康检查：`GET /alive`、`GET /api/alive`。
- 部署、回滚、D1 备份见 [operations/deployment.md](../operations/deployment.md)。

## 7. 演进路线

- **M1**：身份、会话、设备、profile。
- **M2**：sync、folders、ciphers。
- **M3**：密码/KDF/keys、TOTP 2FA、限流。
- **M4**：官方客户端兼容矩阵、加固、发布。
- **M5**（非本期）：附件（R2）、Sends、组织/集合、通知等。

详细验收标准见 [requirements/](../requirements/)。
