# 测试策略

## 1. 原则

- **测试驱动**：每个需求先写失败测试（或验收脚本），再实现，最后重构。
- **真实运行时**：集成测试运行在 `@cloudflare/vitest-plugin` + Miniflare 的 Workers 运行时与本地 D1，不在 Node 里模拟。
- **真实客户端**：每阶段结束用官方 Bitwarden CLI 做端到端验证；CLI 是兼容性的最终裁判。
- **负向优先**：越权、错误凭据、过期令牌、非法输入、限流必须有用例。
- **可重复**：测试不依赖网络、外部服务、系统时间；TOTP 使用固定时间注入。

## 2. 测试分层

| 层级 | 工具 | 范围 | 运行频率 |
| --- | --- | --- | --- |
| 单元 | Vitest（Workers 运行时） | `lib/*`、归一化、TOTP、JWT、限流键 | 每次提交 |
| 集成 | Vitest + Miniflare + D1 | 路由 + 鉴权 + DB + 错误映射 | 每次提交 |
| E2E | `bw` CLI + 本地 Worker | 完整用户旅程 | 每阶段 / 发布前 |
| 性能 | 脚本 + 本地 D1 | sync/列表/登录 p95 | M4 |
| 安全 | 集成用例 + 人工清单 | 越权、令牌、日志、输入 | 每阶段 |

## 3. 目录与约定

```text
tests/
├── setup.ts              # 每个测试文件：应用 migration
├── env.d.ts              # 测试 Bindings 类型（TEST_MIGRATIONS 等）
├── helpers/
│   ├── app.ts            # SELF.fetch 封装、JSON 断言
│   ├── users.ts          # 创建用户、计算客户端哈希
│   └── auth.ts           # 登录并返回 token
├── m1-*.spec.ts
├── m2-*.spec.ts
├── m3-*.spec.ts
└── unit-*.spec.ts
```

- 每个测试文件使用独立 D1 存储（插件默认隔离），`tests/setup.ts` 自动应用 `migrations/`。
- 测试不得互相依赖顺序；共享状态必须在 `beforeEach`/`afterEach` 清理或使用唯一标识。
- 断言响应时优先断言**状态码 + 关键字段**，避免脆弱地全量快照。
- 错误用例同时断言不包含敏感字段（如 password/token）。

## 4. 测试数据与密码哈希

创建测试用户时，必须模拟官方客户端：

```ts
// tests/helpers/users.ts（示意）
const masterKey = await pbkdf2(password, email.toLowerCase(), 600_000);
const clientHash = base64(await pbkdf2(masterKey, password, 1));
```

- 提供 `createUser({ email, password, kdf })` 写入 DB（`password_hash` 使用 HMAC pepper）。
- Argon2 用户测试可只构造 DB 记录（服务端不校验 KDF），无需实现 Argon2。
- 测试 secrets 由 `vitest.config.ts` 的 `miniflare.bindings` 注入固定值；生产 secret 不进入仓库。

## 5. 时间与随机

- JWT 过期：使用可注入时钟（`lib/clock.ts` 或参数）或签发过期 token 直接测试。
- TOTP：验证函数接受 `now` 参数；测试用 RFC 6238 向量与固定时间。
- 随机 token 只断言长度/格式/唯一性，不断言具体值。

## 6. 覆盖率目标

| 范围 | 目标 |
| --- | --- |
| `src/lib`、`src/services` | 行覆盖 ≥ 85% |
| `src/handlers` | 行覆盖 ≥ 75% |
| 安全路径（鉴权、归属校验、密码/refresh/2FA） | 100% 有测试 |
| 整体 | ≥ 75% |

覆盖率用 `vitest run --coverage` 统计（M4 引入 `@vitest/coverage-v8`），报告存档；不追求为数字写无意义测试。

## 7. CI 门禁

```bash
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm build
```

- 任何一步失败即阻断合并。
- E2E 因依赖安装 `bw`，可作为本地/发布前必跑，不强制每次 PR。
- 安全扫描：`pnpm audit --prod`（M4 加入，允许记录已知豁免）。

## 8. 缺陷处理

- 发现协议不兼容：先补 E2E/集成用例，再修复；修复后更新 `protocol.md` 实测记录。
- 发现越权：立即加负向用例，修复后回归全量鉴权矩阵。
- 性能退化：记录基线对比；超过 20% 需说明。
