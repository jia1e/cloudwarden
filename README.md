# Cloudwarden

Cloudflare Workers + D1 + Hono 实现的 Bitwarden 兼容服务端。

> **当前状态：M1 已完成，M2/M3 开发中（尚不可用于真实密码管理）**
> 已实现注册、登录/刷新、设备、profile、CORS、统一错误响应与 M1 测试（46 个用例），并通过官方 Bitwarden CLI 2025.10.0 的登录/解锁验证。
> Vault 同步与 2FA 正在实现，路线图见 [docs/ROADMAP.md](docs/ROADMAP.md)，设计与验收见 [docs/](docs/README.md)。

## 技术栈

| 组件 | 版本 / 说明 |
| --- | --- |
| Runtime | Cloudflare Workers（`workerd`） |
| Web 框架 | Hono 4 |
| 数据库 | Cloudflare D1（SQLite） |
| 校验 | Zod 4 |
| 语言 | TypeScript 5（`strict`） |
| 测试 | Vitest 4 + `@cloudflare/vitest-plugin`（Miniflare，真实 Workers 运行时） |
| 工具链 | Wrangler 4 / pnpm 10 |

## 快速开始

要求：Node.js >= 22.12、pnpm 10。

```bash
pnpm install
cp .dev.vars.example .dev.vars   # 本地 secrets；生产用 wrangler secret
pnpm db:migrate:local
pnpm dev
```

验证：

```bash
curl http://127.0.0.1:8787/
curl http://127.0.0.1:8787/api/config
curl -X POST http://127.0.0.1:8787/identity/accounts/prelogin \
  -H 'Content-Type: application/json' \
  -d '{"email":"user@example.com"}'
```

## 常用命令

| 命令 | 作用 |
| --- | --- |
| `pnpm dev` | 启动本地 Worker（含本地 D1） |
| `pnpm db:migrate:local` | 对本地 D1 应用 `migrations/` |
| `pnpm test` | 运行 Vitest（自动应用 migration，每个测试文件独立数据库） |
| `pnpm test:watch` | 监听模式 |
| `pnpm typecheck` | `tsc --noEmit` |
| `pnpm build` | `wrangler deploy --dry-run` 构建检查 |
| `pnpm cf-typegen` | 重新生成 `worker-configuration.d.ts` |
| `pnpm deploy` | 部署到 Cloudflare（部署前见下文） |
| `pnpm db:migrate:remote` | 对远端 D1 应用 migration |
| `pnpm e2e` | 对本地 Worker 运行官方 CLI 端到端测试 |

## 目录结构

```text
src/
├── app.ts              # Hono 应用组装：CORS、日志、错误处理、路由挂载
├── index.ts            # Worker 入口
├── env.ts              # Hono Env 类型
├── types.ts            # 共享类型（KDF、prelogin 响应等）
├── handlers/           # 单端点业务逻辑
├── routes/             # 按 URL 前缀分组的路由
├── services/           # D1 等基础设施访问
└── lib/                # 错误模型、Zod 校验辅助
migrations/             # D1 migration（唯一 schema 来源）
tests/                  # Workers 运行时集成测试
docs/ROADMAP.md         # 实现路线图
```

## 配置与部署

### D1

`wrangler.jsonc` 中的 `database_id` 继承自旧项目。**首次部署前**请重建数据库，避免与旧 schema 冲突：

```bash
pnpm wrangler d1 create cloudwarden-db
# 将输出的 database_id 填入 wrangler.jsonc
pnpm db:migrate:remote
```

本地开发/测试只依赖 `database_name`，不需要登录 Cloudflare。

### Secrets

M1 起需要 JWT 签名密钥（当前代码尚未使用）：

```bash
openssl rand -hex 32               # 本地 .dev.vars 使用
pnpm wrangler secret put JWT_SECRET # 生产环境
```

本地复制 `.dev.vars.example` 为 `.dev.vars`（已在 `.gitignore` 中）。

### 部署检查清单

- [ ] 已创建全新 D1 并替换 `database_id`
- [ ] `JWT_SECRET` 已配置为随机值
- [ ] `pnpm db:migrate:remote` 成功
- [ ] `pnpm typecheck && pnpm test && pnpm build` 全绿
- [ ] 用官方 Bitwarden 客户端完成冒烟测试（见路线图 M1/M4）

## 已实现端点（M1）

| Method | Path | 说明 |
| --- | --- | --- |
| POST | `/identity/accounts/prelogin` | KDF 参数（新旧字段兼容） |
| POST | `/identity/connect/token` | 登录 / refresh（form-urlencoded） |
| POST | `/accounts/register`、`/identity/accounts/register`、`/api/accounts/register` | 注册（旧/新格式） |
| GET/PUT/POST | `/api/accounts/profile` | Profile（Bearer） |
| GET | `/api/accounts/revision-date` | 修订时间 |
| GET | `/api/devices/knowndevice` | 已知设备（公开） |
| GET | `/api/devices`、`/api/devices/identifier/{id}` | 设备列表/详情 |
| PUT/POST | `/api/devices/identifier/{id}/token`、`/clear-token` | push token 管理 |

## 端到端测试

```bash
# 另开终端启动 Worker
pnpm dev

# 官方 CLI（需已安装 bw）：
bash scripts/e2e/run.sh
```

测试使用隔离的 `BITWARDENCLI_APPDATA_DIR`，不会污染个人 Bitwarden 配置。

## 测试说明

- 测试运行在真实 Workers 运行时中，D1 为本地 Miniflare 实例。
- `tests/setup.ts` 通过官方 `applyD1Migrations()` 应用真实 migration，避免测试 schema 漂移。
- 每个测试文件拥有独立的 D1 存储，互不污染。
- 路由级测试通过 `SELF.fetch()` 走完整 Worker 入口（含 CORS、错误处理）。

## 安全约定

- 服务端**不接收、不记录**主密码明文；只比较客户端提交的 `masterPasswordHash`。
- 日志只记录 method/path/status 与异常栈，不记录请求体、密码哈希、Token。
- 所有资源操作必须带 `user_uuid` 作用域，禁止跨用户读写。
- 刷新令牌只存哈希；访问令牌使用短期 JWT。
- 密码比较使用常量时间实现（M1 落地）。

## 文档

- [文档索引](docs/README.md)
- [实现路线图](docs/ROADMAP.md)
- [协议契约](docs/architecture/protocol.md)
- [架构总览](docs/architecture/overview.md)
- [测试策略](docs/testing/strategy.md)
- [CLI E2E 手册](docs/testing/e2e-bitwarden-cli.md)
- [部署手册](docs/operations/deployment.md)
