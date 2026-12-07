# M2 需求：Vault 核心（sync / folders / ciphers）

- 阶段：M2（P0）
- 估算：4–5 人日
- 依赖：M1（鉴权、用户/设备）、ADR-0003、ADR-0004
- 协议契约：[architecture/protocol.md](../architecture/protocol.md) 第 6 节
- 状态：✅ 已完成（2026-12-07；B1–B15 测试通过，CLI E2E 通过）

## 1. 背景与目标

完成个人 Vault 的读取与写入闭环：客户端可以同步全部数据，创建/编辑/删除/恢复/移动文件夹与密码条目。服务端只存储客户端加密后的字段，不解析明文。

## 2. 范围

### 2.1 包含

- `GET /api/sync`
- `GET/POST /api/folders`；`GET/PUT/POST/DELETE /api/folders/{id}`；`POST /api/folders/{id}/delete`
- `GET/POST /api/ciphers`；`POST /api/ciphers/create`
- `GET/PUT/POST/DELETE /api/ciphers/{id}`
- `POST/PUT /api/ciphers/{id}/delete`（软删除）
- `PUT /api/ciphers/{id}/restore`（恢复）
- `POST/PUT /api/ciphers/move`（批量移动）
- `DELETE/POST/PUT /api/ciphers`、`/api/ciphers/delete`（批量删除，按 CLI 实际调用实现）
- `GET /api/settings/domains`
- `GET /api/version`、`/api/now`
- 归属校验、软删除过滤、folder 映射、sync 组装
- CLI E2E：`bw sync`、`bw list items`、`bw create item`、`bw edit item`、`bw delete item`

### 2.2 不包含

- 附件、Sends、组织/集合、回收站自动清理、事件日志
- 组织 cipher 权限、collection 映射
- `GET /api/ciphers/{id}/details` 之外的组织管理端点

## 3. 数据变更

不新增 migration；依赖：

- `folders`、`ciphers`、`folders_ciphers`
- `ciphers.type`、`data`、`fields`、`favorite`、`reprompt`、`key`、`password_history`、`deleted_at`
- 索引：`idx_ciphers_user_updated`、`idx_ciphers_user_deleted`、`idx_folders_ciphers_folder`

## 4. 接口与行为

### 4.1 Sync

请求：`GET /api/sync`（Bearer）。支持可选 `excludeDomains=true`。

响应：

```json
{
  "Profile": { ... },
  "Folders": [ ... ],
  "Ciphers": [ ... ],
  "Collections": [],
  "Policies": [],
  "Sends": [],
  "Domains": { "EquivalentDomains": [], "GlobalEquivalentDomains": [] },
  "Object": "sync"
}
```

- 只返回当前用户、未软删除的 ciphers 与全部 folders。
- 一次查询取 ciphers，一次查询取 folder 映射，禁止 N+1。
- `Domains` 为 `null` 当 `excludeDomains=true`。
- 大 vault：1000 条 cipher 时 p95 < 500ms（本地 D1）。

### 4.2 文件夹

| 方法 | 路径 | 行为 |
| --- | --- | --- |
| GET | `/api/folders` | `{data,object:"list",continuationToken:null}` |
| GET | `/api/folders/{id}` | 单文件夹或 404 |
| POST | `/api/folders` | 创建，body `{name}`，返回 folder |
| PUT/POST | `/api/folders/{id}` | 更新 name，返回 folder |
| DELETE/POST | `/api/folders/{id}`、`/delete` | 删除，204 |

- `name` 必须存在且非空；长度上限 1000 字符。
- 删除文件夹时：删除 `folders_ciphers` 映射（外键 CASCADE），cipher 不删除。
- 跨用户返回 404。

### 4.3 Cipher 创建/更新

请求字段（camelCase）：`type`、`name`、`notes`、`favorite`、`folderId`、`organizationId`（MVP 必须为 null）、`login`/`card`/`identity`/`secureNote`/`sshKey`、`fields`、`passwordHistory`、`reprompt`、`key`、`lastKnownRevisionDate`。

- `type` ∈ 1..5；`name` 必填；`notes` 可空。
- `login` 等类型对象原样存入 `data`；不能自动转换/解密。
- `folderId` 必须属于当前用户；否则 400。
- `favorite` 布尔 → 0/1；`reprompt` 0/1。
- 创建返回 200/201 均可（按 CLI 实测；默认 200）。
- 更新校验 `lastKnownRevisionDate`（若提供）：与当前 `updated_at` 不一致时返回 409 或按文档约定（MVP 采用"客户端提供且落后则 409"）。

### 4.4 Cipher 响应

字段见 protocol 6.2。关键映射：

| 响应字段 | 来源 |
| --- | --- |
| `Id` | `uuid` |
| `Type` | `type` |
| `Name` / `Notes` | 列 |
| `FolderId` | `folders_ciphers.folder_uuid`（无则 null） |
| `Favorite` | 0/1 → bool |
| `Reprompt` | 列 |
| `Fields` | `fields` JSON 解析（默认 []） |
| `PasswordHistory` | `password_history` JSON 解析（默认 []） |
| `Login` / `Card` / `Identity` / `SecureNote` / `SshKey` | `data` JSON 中对应键 |
| `RevisionDate` | `updated_at` |
| `CreationDate` | `created_at` |
| `DeletedDate` | `deleted_at` |
| `Attachments` | null（M5） |
| `Object` | `"cipher"` |
| `Edit` / `ViewPassword` | true / true（个人 vault） |
| `Key` | 列 `key` |

- 列表接口只返回未删除条目；`/delete` 与 restore 操作需返回含 `DeletedDate` 的条目。

### 4.5 删除/恢复/移动

| 操作 | 端点 | 语义 |
| --- | --- | --- |
| 软删除 | `POST/PUT /api/ciphers/{id}/delete` | 设置 `deleted_at=now`，join 保留 |
| 永久删除 | `DELETE /api/ciphers/{id}` | 删除 cipher 与 join |
| 恢复 | `PUT /api/ciphers/{id}/restore` | `deleted_at=NULL` |
| 批量移动 | `POST/PUT /api/ciphers/move` | body `{ids:[], folderId}`；校验 folder 归属 |
| 批量删除 | `DELETE /api/ciphers`、`POST/PUT /api/ciphers/delete` | body `{ids:[]}`；软删除 |

- 所有操作先校验 cipher 属于当前用户；不存在 → 404。
- 不允许软删除已删除条目（幂等返回 200）。
- `move` 的 folderId 为 null 表示移出文件夹。

### 4.6 其他

- `GET /api/settings/domains` → `{EquivalentDomains:[],GlobalEquivalentDomains:[],Object:"domains"}`（MVP 空实现）。
- `GET /api/version` → 版本字符串（与 `/api/config.version` 一致）。
- `GET /api/now` → 当前时间 ISO 字符串。

## 5. 验收标准

| # | 验收项 | 预期 |
| --- | --- | --- |
| B1 | 空 vault sync | 200；Folders/Ciphers 空数组；Profile 正确 |
| B2 | 创建 folder | 200；sync 可见；`RevisionDate` 有效 |
| B3 | 更新/删除 folder | 同步反映；删除后 cipher 仍存在但 `FolderId=null` |
| B4 | 创建 login cipher | 200；响应 `Login` 与请求一致；`FolderId` 正确 |
| B5 | 创建 secure note/card | 类型字段正确；不串类型 |
| B6 | 更新 cipher | `RevisionDate` 增大；sync 反射 |
| B7 | 软删除 | 列表/sync 不可见；`DeletedDate` 非空 |
| B8 | 恢复 | 重新可见且 `DeletedDate=null` |
| B9 | 永久删除 | 再次 GET 404；join 行删除 |
| B10 | 移动 cipher | folderId 变更；跨用户 folder 400 |
| B11 | 批量移动/删除 | 仅影响当前用户目标；其他用户数据不变 |
| B12 | 跨用户 cipher/folder | GET/PUT/DELETE 全部 404 |
| B13 | 非法 type/name 缺失 | 400 |
| B14 | 非法 folderId | 400 |
| B15 | sync 查询无 N+1 | 代码审查 + 查询计数测试（≤3 次查询） |
| B16 | 1000 条 cipher sync | 本地 p95 < 500ms（记录数据） |
| B17 | CLI `bw sync` | 成功；`bw list items` 能看到服务端条目 |
| B18 | CLI 创建/更新/删除 | 按 M2.3 脚本通过 |
| B19 | 响应字段大小写/类型 | 与 protocol 6.2 一致；客户端无解析错误 |
| B20 | 日志 | 不含 cipher 名称/notes/加密载荷 |

## 6. 测试计划

- `tests/m2-folders.spec.ts`：B2–B3、B12、B14、鉴权。
- `tests/m2-ciphers.spec.ts`：B4–B11、B13、B19。
- `tests/m2-sync.spec.ts`：B1、B7–B8、B15。
- `tests/m2-performance.spec.ts`：B16（可选标记为慢测试）。
- E2E：`bw sync` + `bw list items`；写入路径按 CLI 实际能力实现后启用。

## 7. 风险

| 风险 | 应对 |
| --- | --- |
| cipher 字段形态随客户端版本变化 | 原样保存/回显 `data`，只映射外层字段 |
| CLI 创建命令交互复杂 | 优先用模板 + `bw encode` 脚本；不行则用直接 API 测写入，CLI 测读取 |
| `lastKnownRevisionDate` 冲突语义 | MVP 先实现"落后则 409"，文档记录 |
| 大 vault 超时 | 一次查询 + 限制单用户 cipher 数（M4 观察） |

## 8. 实现与验证记录

- 集成测试：`tests/m2-sync.spec.ts`（7）、`tests/m2-folders.spec.ts`（7）、`tests/m2-ciphers.spec.ts`（18），共 32 例通过。
- CLI E2E：`pnpm e2e` 覆盖创建文件夹/条目、编辑、删除、sync 反射；详见 `docs/testing/e2e-log.md`。
- 性能：1000 ciphers sync p95 42.4ms（本地）。
- E2E 发现并修复：cipher 响应补 `Permissions`；vault 写操作推进 `users.updated_at`（否则 CLI 跳过 sync）。
- 查询数：sync 固定 4 次 D1 查询（鉴权、2FA 状态、cipher JOIN、folders），与 cipher 数量无关。

## 9. DoD

- [ ] `pnpm typecheck` / `pnpm test` 通过
- [ ] B1–B19 有自动化或 E2E 证据
- [ ] sync 无 N+1（查询计数测试）
- [ ] 文档与实现一致
- [ ] 无敏感日志

## 9. 实现说明（M2）

- 代码：`src/handlers/vault.ts`（sync/domains）、`src/handlers/folders.ts`、`src/handlers/ciphers.ts`、`src/services/ciphers.ts`、`src/services/folders.ts`、`src/routes/vault.ts`。
- sync 查询：鉴权加载用户 1 次 + `ciphers LEFT JOIN folders_ciphers` 1 次 + folders 1 次，共 3 次 D1 查询；`tests/m2-sync.spec.ts` 通过 spy 断言为 3 次。
- `data` 只保存与当前 `type` 匹配的类型对象（login/secureNote/card/identity/sshKey），响应按 type 输出对应 PascalCase 字段，避免类型载荷互串。
- 更新为局部合并语义：缺省字段保留原值；`folderId: null` 表示移出文件夹；`type` 改变但未提供类型对象时清空 `data`。
- `lastKnownRevisionDate` 早于服务端 `updated_at` → 409，非法时间 → 400；所有写操作保证 `RevisionDate` 严格递增（同毫秒 +1ms）。
- 单条软删除/恢复返回 200 + 完整 cipher（含 `DeletedDate`）；批量 move/delete 成功返回 204。`GET /api/ciphers/{id}` 对软删除条目返回 404。
- 批量操作 `ids` 上限 500；按 D1 绑定参数上限分块查询/写入；任一 id 不存在或属于他人时整体 404，不产生半写。
- 测试：`tests/m2-sync.spec.ts`、`tests/m2-folders.spec.ts`、`tests/m2-ciphers.spec.ts` 共 32 个用例，覆盖 B1–B15。
