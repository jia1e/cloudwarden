# ADR-0003：D1 单库、追加式 migration 与 JSON 载荷

- 状态：已接受
- 日期：2026-12-07
- 影响阶段：M0–M4

## 背景

Cloudwarden 需要在不使用付费组件的前提下存储用户、设备、会话、文件夹、密码条目和 2FA 配置。Bitwarden 的 cipher 载荷是客户端加密后的结构化 JSON，服务端不应解析内容；组织/附件等复杂关系不在 M1–M4 范围。

## 决策

1. **单一 D1 数据库**，schema 由 `migrations/` 追加式维护；不使用 KV、R2、Durable Objects。
2. 关系型字段（用户、设备、会话、文件夹、cipher 归属、软删除、时间戳）建列并加索引；客户端加密载荷（`data`、`fields`、`password_history`）以 TEXT JSON 原样保存。
3. 文件夹与 cipher 多对多关系使用 `folders_ciphers` 关联表（兼容 Bitwarden 语义：cipher 可属于多个 folder，MVP 实际只用一个）。
4. 软删除使用 `deleted_at`；`updated_at` 即客户端 `RevisionDate`。
5. 所有查询按 `user_uuid` 过滤；禁止 N+1，sync 使用一次 cipher 查询 + 一次关联查询。
6. 每个 migration 只追加；已提交的 migration 不再修改。

## 备选方案

| 方案 | 优点 | 缺点 |
| --- | --- | --- |
| 为每种 cipher 类型建列 | 查询强类型 | 字段多、客户端演进频繁、迁移成本高 |
| 把整个 cipher 存单 JSON 列 | 最灵活 | 无法按 favorite/deleted 过滤、索引差 |
| 混合：关系列 + JSON 载荷（本决策） | 可查询 + 灵活 | 需要维护映射代码 |
| KV/R2 存 vault | 无 DB 大小限制 | 无事务/查询能力，免费额度不适合随机读 |

## 后果

- D1 行大小受 SQLite 限制（单行 ≤ 1MB 左右）；单个 cipher 加密载荷远小于此，安全。
- `sync` 响应大小由 API 内存与客户端决定；1000 条 cipher 目标 p95 < 500ms（M2/M4 验证）。
- 附件（M5）必须使用 R2，不进入 D1。
- 备份使用 `wrangler d1 export`；恢复按 migration 顺序重放。

## 验证

- `pnpm db:migrate:local` 在空库成功；`tests/setup.ts` 每个测试文件自动应用 migration。
- 集成测试覆盖：用户隔离、软删除过滤、文件夹归属校验、sync 一致性。
- 查询计划检查：sync 不出现逐条 cipher 的 folder 查询（代码审查 + 测试计数）。
