# Web Vault 静态资源准备

Cloudwarden 不维护 Bitwarden Web Vault 源码。`prepare.mjs` 按版本下载 Vaultwarden 官方从 `bitwarden/clients` 对应 release 构建并 patch 的产物，校验 SHA256，去掉 source map，生成静态资源目录：

```bash
WEB_VAULT_VERSION=2026.11.0 pnpm web:vault:prepare
```

输出：

```text
web-vault-dist/       # wrangler.jsonc 的 assets.directory，未提交仓库
```

`pnpm deploy`（通过 `predeploy`）会自动执行。Cloudflare Workers Static Assets 直接托管该目录：

- 静态文件请求免费且不触发 Worker
- `/api/*`、`/identity/*`、`/attachments/*` 等路径通过 `run_worker_first` 交给 Worker
- SPA fallback 由 `not_found_handling: "single-page-application"` 提供

可选参数/环境变量：

- `WEB_VAULT_VERSION`：发布版本（默认 `2026.11.0`）
- `WEB_VAULT_ARCHIVE=/path/to/bw_web_vX.tar.gz`：使用本地归档，离线/CI 缓存
- `--version=X`：命令行覆盖版本

脚本排除 `.map`（其中最大 54 MiB，超过 Static Assets 单文件 25 MiB 限制）。当前产物约 95 MiB、274 个文件（仅排除 `.map`），低于 Workers Free 的 20,000 文件限制。

该 Web Vault 是 Vaultwarden 基于 Bitwarden 对应版本构建和 patch 的版本，未在本仓库二次修改业务代码；仅替换页面标题品牌。
