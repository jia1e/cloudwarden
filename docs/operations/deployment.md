# 部署与运维手册

## 1. 前置条件

- Cloudflare 账号（免费计划即可）。
- `pnpm install` 完成；`pnpm wrangler login` 已登录。
- 仓库中 `wrangler.jsonc` 的 `database_id` 当前继承自旧项目，**部署前必须替换**。

## 2. 首次部署

### 2.1 创建 D1

```bash
pnpm wrangler d1 create cloudwarden-db
```

将输出的 `database_id` 写入 `wrangler.jsonc`：

```jsonc
"d1_databases": [{
  "binding": "DB",
  "database_name": "cloudwarden-db",
  "database_id": "<新的 database_id>",
  "migrations_dir": "migrations"
}]
```

> 不要复用旧库：旧 schema 与本项目 migration 不兼容，会出现 `table already exists`。

### 2.2 创建 R2（附件/Sends）

```bash
pnpm wrangler r2 bucket create cloudwarden-attachments
```

`wrangler.jsonc` 已声明 `ATTACHMENTS` binding；本地会由 Miniflare 模拟。若不需要附件，可删除该 binding 并关闭相关能力。

Web Vault 使用 Workers Static Assets，不占用 R2；无需创建 `cloudwarden-web-vault`。

### 2.3 配置 secrets

```bash
openssl rand -hex 32   # JWT_SECRET
openssl rand -hex 32   # PASSWORD_PEPPER
pnpm wrangler secret put JWT_SECRET
pnpm wrangler secret put PASSWORD_PEPPER
# 注册邮件（Resend）
pnpm wrangler secret put RESEND_API_KEY
```

可选轮换密钥：`JWT_SECRET_PREVIOUS`、`PASSWORD_PEPPER_PREVIOUS`（见第 7 节）。

注册相关 vars：

- `SIGNUPS_ALLOWED`：注册总开关。
- `SIGNUPS_DOMAINS_WHITELIST`：域名白名单；非空时覆盖总开关。
- `SIGNUPS_VERIFY=true`：要求邮箱验证；此时必须配置 `MAIL_ENABLED=true`、`RESEND_API_KEY`、`MAIL_FROM`。
- `MAIL_FROM`：已在 Resend 验证的发件人（例如 `Cloudwarden <noreply@example.com>`）。
- `MAIL_REPLY_TO`：可选回复地址。
- 不配置 `PUBLIC_URL`：邮件服务使用请求 origin 生成验证链接。
- Web Vault：静态入口为 `web/dist`；`web/` 是 React Console 源码。当前生产仍从 `cloudwarden_clients` release 下载完整 Web Vault 到 `web/dist` 作为回退。

本地开发复制 `.dev.vars.example` 为 `.dev.vars` 并填入相同的键（值可不同）。

**pepper 丢失 = 所有用户无法登录**；必须存入密码管理器/密钥库，禁止提交仓库。

注册开关与 CORS 通过 `wrangler.jsonc` 的 `vars` 配置：

- `SIGNUPS_ALLOWED=true|false`：首账号创建后建议改为 `false` 并重新部署。
- `SIGNUPS_DOMAINS_WHITELIST`：逗号分隔域名；空或 `*` 不限制。
- `CORS_ALLOWED_ORIGINS`：逗号分隔 Origin；空或 `*` 允许所有。
- `RATE_LIMIT_*`：覆盖默认限流阈值（见 `docs/improvements/P1-production-security.md`）。

### 2.4 远端 migration

```bash
pnpm db:migrate:remote
# 等价于 wrangler d1 migrations apply cloudwarden-db --remote
```

确认输出包含全部 migration 且状态为 success。

### 2.5 准备 Web Vault（可选，deploy 会自动执行）

前端代码不进入 Cloudwarden 仓库。默认部署 `web/index.html` 占位页。启用前端时：

```bash
gh variable set DEPLOY_WEB_VAULT --repo jia1e/cloudwarden --body true
gh variable set WEB_VAULT_RELEASE_TAG --repo jia1e/cloudwarden --body cloudwarden-web-v2026.11.1-1
gh variable set DEPLOY_WEB_VAULT --repo jia1e/cloudwarden --body true
```

CI 从 `jia1e/cloudwarden_clients` release 下载 `cloudwarden_web_v<version>.tar.gz`，解压到 `web/dist/`。独立前端仓库负责官方 Web Vault 源码、Cloudwarden 品牌和 release；`web/` 中的 React Console 是后续替代方案。

### 2.6 部署

```bash
pnpm deploy
```

记录输出的 Worker URL；若使用自定义域名，先在 Cloudflare Dashboard 绑定并等待证书生效。

### 2.7 冒烟

```bash
curl -s https://<domain>/api/config | head
bw config server https://<domain>
BITWARDENCLI_APPDATA_DIR=/tmp/cw-prod bw login <user> <password> --raw
BITWARDENCLI_APPDATA_DIR=/tmp/cw-prod bw sync
```

验收：config 的 api/identity URL 正确；login 成功；sync 无解析错误。

## 3. 发布检查清单

- [ ] `pnpm typecheck && pnpm test && pnpm build` 全绿
- [ ] 新 migration 已在本地空库验证
- [ ] `JWT_SECRET`、`PASSWORD_PEPPER` 已配置且未变更（除非计划轮换）
- [ ] 已创建 R2 bucket（附件/Sends 需要）
- [ ] 注册开关/CORS/限流配置符合预期
- [ ] 部署前已做 D1 导出备份（`pnpm release:backup`）
- [ ] 部署后 CLI 冒烟通过
- [ ] 观察 5 分钟错误率/CPU；`wrangler tail` 无异常

## 4. 备份与恢复

### 导出

```bash
pnpm wrangler d1 export cloudwarden-db --remote --output backup-$(date +%F).sql
```

建议每日执行并保留 7 天；免费版可用 GitHub Actions 定时任务 + R2/对象存储（自选）。

### 恢复

1. 新建 D1（或清空目标库）。
2. `wrangler d1 execute <db> --remote --file backup.sql`。
3. 应用后续 migration（如备份早于最新 schema）。
4. 冒烟验证登录与 sync。

> 恢复会包含 `password_hash`（HMAC 后）与加密数据；备份文件按敏感数据处理。

## 5. 回滚

```bash
pnpm wrangler deployments list
pnpm wrangler rollback <deployment-id>
```

- schema 变更只增不改，旧代码可读取新库（新增列有默认值/可空）。
- 若 rollback 后出现 500，检查是否依赖了新列；必要时前滚修复，不回退 schema。

## 6. 监控与排障

| 项 | 方式 |
| --- | --- |
| 日志 | `pnpm wrangler tail`；Observability 面板 |
| 错误 | 5xx 比例；统一错误响应不含内部信息 |
| 性能 | CPU 时间、请求耗时；免费版 10ms/请求 |
| D1 | 读写行数、存储；免费额度见架构文档 |
| 限流 | 429 比例；异常升高说明攻击或配置错误 |

### 常见问题

| 现象 | 排查 |
| --- | --- |
| 部署后 login 500 | `JWT_SECRET`/`PASSWORD_PEPPER` 是否缺失；`wrangler tail` 看异常 |
| login 400 密码错误 | 用户是否用旧密码库；pepper 是否变更；注册哈希算法 |
| 所有请求 401 | access token 过期/security_stamp 变更；重新登录 |
| migration 冲突 | 是否复用了旧 D1；新建库重来 |
| 429 频繁 | 限流阈值或攻击；检查 `rate_limits` 键 |
| 免费额度耗尽 | 请求/写行数；优化或升级计划 |

## 7. Secret 轮换

| Secret | 影响 | 步骤 |
| --- | --- | --- |
| `JWT_SECRET` | 所有 access token 失效（refresh 仍有效） | 新值写入 `JWT_SECRET`，旧值写入 `JWT_SECRET_PREVIOUS`；等待 2h 后删除 previous |
| `PASSWORD_PEPPER` | 所有用户密码校验失效 | 新值写入 `PASSWORD_PEPPER`，旧值写入 `PASSWORD_PEPPER_PREVIOUS`；登录时自动重写；全部用户迁移后删除 previous |

## 8. 成本与限额

- Workers 免费：100,000 请求/天、10ms CPU/请求。
- D1 免费：5 GB、5,000,000 行读/天、100,000 行写/天。
- 个人使用（1–5 用户）远低于额度；sync 频率与 cipher 数量是主要变量。
- 超出限额时 Cloudflare 会限流/报错；监控 429/5xx。

## 9. CI/CD（可选）

GitHub Actions 可执行 `pnpm install/typecheck/test/build`；自动部署需要：

- `CLOUDFLARE_API_TOKEN`、`CLOUDFLARE_ACCOUNT_ID` secrets；
- 仅在 `main` 分支且测试通过后 `wrangler deploy`；
- 部署前备份 D1（需 API token 权限）。

## 10. 实际部署记录（2026-12-08）

| 项 | 值 |
| --- | --- |
| Worker | `cloudwarden`（旧 `cloudwarden` 与 `cloudwarden-prod` 均已删除，同名 Worker 已重建） |
| URL | https://cloudwarden.jia1e.workers.dev |
| D1 | 复用空的 `cloudwarden-db`（`c22a1c05-82ba-49f8-9db0-56061ebcb3e6`），已应用 0001–0006 |
| Secrets | `JWT_SECRET`、`PASSWORD_PEPPER`、`RESEND_API_KEY` 已配置；JWT/pepper 备份在 `~/cloudwarden-deploy-secrets-20261208-042125.env`（chmod 600） |
| 注册 | `SIGNUPS_VERIFY=true`，Resend 邮件验证；旧注册别名已删除 |
| Web Vault | 已启用 `DEPLOY_WEB_VAULT=true`；使用 `cloudwarden_clients` release `cloudwarden-web-v2026.11.1-1`，部署到 `web/dist/` |
| Web Console | Phase 1 骨架已落地；尚未切换生产 |
| GitHub | https://github.com/jia1e/cloudwarden；CI/CD workflow 已通过（test + deploy + smoke） |
| CI 凭证 | `CLOUDFLARE_API_TOKEN` 当前为临时 Wrangler OAuth token，需替换为 Cloudflare Dashboard 创建的长期 API Token |
| 冒烟 | `/api/config`、`/api/version`、注册、CLI 登录、`bw sync`、R2 附件上传/下载通过 |
| R2 | 已启用；`cloudwarden-attachments` 已创建并绑定，附件上传/下载冒烟通过 |

### 说明

- 2026-12-08 已删除旧 `cloudwarden` 并以同名重建；新 Worker 使用 `web/index.html` 占位入口。GitHub Actions 部署需长期 Cloudflare API Token。
- 2026-12-08 已启用 R2、创建 `cloudwarden-attachments`，并用 `wrangler.jsonc`（含 R2 binding）重新部署；附件上传/下载验证通过。
- 现有 `~/.cloudflared/config.yml` 指向的 tunnel UUID `6315…` 已不存在；实际 tunnel `gomoku`（`6562…`）无活动连接，hostname `mariosmushroom.daydayhappy.fun` 尚未接入本 Worker。
