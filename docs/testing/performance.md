# 性能基线

> 方法：本地 `wrangler dev` + 本地 D1；脚本 `scripts/perf/sync.mjs`。
> 目标（M4）：sync 1000 ciphers p95 < 500ms；登录服务端 p95 < 100ms；列表 p95 < 300ms。

## 复现步骤

```bash
cp .dev.vars.example .dev.vars   # 填入随机 secrets
pnpm db:migrate:local
pnpm dev --port 8787 --ip 127.0.0.1   # 另开终端

node scripts/perf/sync.mjs --count 1000 --iterations 20
```

脚本会自动注册/登录 `perf@example.com`，写入 1000 条 cipher，测量 `GET /api/sync`。

## 结果

| 场景 | 数据量 | p50 | p95 | 结论 |
| --- | --- | --- | --- | --- |
| GET /api/sync | 1000 ciphers | 37.6ms | **42.4ms** | ✅ 远低于 500ms 目标 |

- 采样：20 次；min 33.3ms，max 48.4ms。
- 写入 1000 条耗时约 9.94s（并发 50）。
- 结果说明单次 JOIN 查询生效，无 N+1；生产 D1 网络延迟另计。

## 说明

- 本地 D1/Miniflare 与生产 D1 的网络延迟不同；本地结果用于发现 N+1 与明显性能退化。
- 免费版 Workers CPU 10ms/请求：sync 必须保持单次 JOIN 查询，避免逐条查询。
- 生产部署后应使用 `wrangler tail` 观察 CPU/耗时，并抽样复测。
