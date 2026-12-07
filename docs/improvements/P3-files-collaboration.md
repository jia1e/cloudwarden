# P3：文件、发送与轻协作

- 状态：草案，待审核
- 目标：补齐个人用户对文件与临时分享的需求，并评估通知/设备授权的免费版可行性
- 前提：P0 API 稳定、P1 可部署备份、P2 邮件基础设施可用（Sends/紧急访问依赖邮件）
- 估算：17–23 人日（不含通知方案调研）

## 1. 范围

| 能力 | 是否 P3 | 依赖 |
| --- | --- | --- |
| 附件（R2） | ✅ 首项 | R2 绑定、配额、加密元数据 |
| 通知（WebSocket/轮询） | ✅ 条件项 | 免费版 WebSocket/Durable Object 可行性 |
| Sends | ✅ | R2（文件 Send）、邮件（可选） |
| Auth Requests | ✅ | 匿名通知通道、设备表 |
| 紧急访问 | ✅ 最后 | 邮件、等待期、密钥移交 |
| 组织/集合 | ❌ P4 | 多租户模型 |

原则不变：所有端点、字段、状态码按 Vaultwarden；不双写；不引入付费必需组件。

## 2. 附件（Attachments）

### 2.1 端点

按 Vaultwarden `src/api/core/ciphers.rs`：

| Method | 端点 | 说明 |
| --- | --- | --- |
| POST | `/api/ciphers/{id}/attachment/v2` | 新客户端上传；响应 `object:"attachment-fileUpload"`、`attachmentId`、`url`、`fileUploadType`、`cipherResponse` |
| POST | `/api/ciphers/{id}/attachment` | 旧客户端 multipart 上传 |
| POST | `/api/ciphers/{id}/attachment/{attachmentId}` | 上传到已创建的 attachment |
| GET | `/api/ciphers/{id}/attachment/{attachmentId}` | 获取下载信息（Vaultwarden 返回 URL JSON，不重定向） |
| DELETE | `/api/ciphers/{id}/attachment/{attachmentId}` | 删除 |
| POST | `/api/ciphers/{id}/attachment/{attachmentId}/delete` | 兼容删除 |

P3 只做个人 Vault；`/admin`、`/share`、organization 附件不做（P4）。

### 2.2 存储设计

- R2 binding：`ATTACHMENTS`。
- 对象 key：`attachments/{userUuid}/{cipherUuid}/{attachmentId}`；不复用用户输入文件名作为 key。
- 元数据表：

```sql
CREATE TABLE attachments (
  id          TEXT NOT NULL PRIMARY KEY,
  cipher_uuid TEXT NOT NULL REFERENCES ciphers(uuid) ON DELETE CASCADE,
  file_name   TEXT NOT NULL,      -- 客户端加密后的文件名
  file_size   INTEGER NOT NULL,
  akey        TEXT,               -- 附件 key（客户端加密）
  created_at  TEXT NOT NULL
);
```

- 下载 URL：短期签名 URL 或 Worker 代理流；若用 R2 presigned URL，需确保绑定私有 bucket 且过期时间短。
- 删除 cipher/账户时清理 R2 对象与元数据；提供 orphan 清理脚本。
- 上传大小限制按 Vaultwarden 上限 525MB 兼容，实际部署可配置更低值；单用户总配额可配置，超限 400/413；不依赖付费 R2 额度作为安全边界。

### 2.3 API 字段

`attachments` 在 cipherDetails 中按 Vaultwarden 返回：

```json
{
  "id": "<id>",
  "url": "<download url>",
  "fileName": "<encrypted>",
  "key": "<encrypted attachment key|null>",
  "size": "12345",
  "sizeName": "12.1 KB",
  "object": "attachment"
}
```

- `size` 按 Vaultwarden 为字符串；`sizeName` 使用相同格式。
- `url` 必须是客户端可访问的完整 URL；相对路径需与 Vaultwarden 行为核对。
- 附件上传请求的 multipart 字段名、`key` 位置按 Vaultwarden 源码实现，不能用自定义字段。

### 2.4 验收

- 上传/下载/删除往返；cipher sync 中 attachments 正确。
- 未授权用户无法读取他人附件；越权返回 404。
- 大小/配额超限；R2 失败回滚元数据。
- 删除 cipher/账户后对象清理。
- CLI/Desktop 至少一个客户端完成附件上传/下载。

## 3. 通知（条件项）

### 3.1 Vaultwarden 行为

- WebSocket：`/notifications/hub?access_token=...` 与 `/notifications/anonymous-hub?token=...`。
- 消息为 SignalR 风格；客户端用通知触发 sync；通知失败不应影响核心 API。
- Vaultwarden 使用进程内广播；Workers 无长驻进程。

### 3.2 免费版可行性

| 方案 | 说明 | 结论 |
| --- | --- | --- |
| Durable Object WebSocket | 每用户/每连接一个 DO；免费版有请求/时长限制 | 需实测额度；可能可行但成本/复杂度高 |
| 轮询/按需 sync | 客户端本来会 sync；不实现推送 | 保底方案 |
| 第三方推送 | 外部依赖 | 不做 |

**建议**：P3 先实现“通知能力探测 + 优雅降级”：

- `/api/config.environment.notifications` 指向 `/notifications`；
- 若 DO 方案不可行，端点返回 501/关闭，客户端继续 sync；
- 不把通知作为 P3 门禁。

### 3.3 验收

- 通知可用时：创建/更新 cipher 后客户端在数秒内收到事件并 sync。
- 通知不可用时：客户端无报错、核心 CRUD/sync 不受影响；文档明确。

## 4. Sends

### 4.1 端点

按 Vaultwarden `src/api/core/sends.rs`：

| Method | 端点 | 说明 |
| --- | --- | --- |
| GET | `/api/sends` | 列表（`data/object/continuationToken`） |
| GET | `/api/sends/{id}` | 详情 |
| POST | `/api/sends` | 创建文本 Send |
| POST | `/api/sends/file/v2` | 创建文件 Send |
| POST | `/api/sends/{id}/file/{fileId}` | 上传文件 |
| PUT | `/api/sends/{id}` | 更新 |
| DELETE | `/api/sends/{id}` | 删除 |
| POST | `/api/sends/access` | 匿名访问（密码/OTP） |
| POST | `/api/sends/access/file/{fileId}` | 匿名文件下载 |
| GET | `/api/sends/{id}/{fileId}` | 文件下载 |
| PUT | `/api/sends/{id}/remove-password` | 移除密码 |

### 4.2 数据与存储

```sql
CREATE TABLE sends (
  uuid              TEXT PRIMARY KEY,
  user_uuid         TEXT NOT NULL REFERENCES users(uuid) ON DELETE CASCADE,
  name              TEXT NOT NULL,
  notes             TEXT,
  atype             INTEGER NOT NULL,
  data              TEXT NOT NULL,
  akey              TEXT NOT NULL,
  password_hash     TEXT,
  password_salt     TEXT,
  password_iter     INTEGER,
  max_access_count  INTEGER,
  access_count      INTEGER NOT NULL DEFAULT 0,
  disabled          INTEGER NOT NULL DEFAULT 0,
  hide_email        INTEGER NOT NULL DEFAULT 0,
  emails            TEXT,
  expiration_date   TEXT,
  deletion_date     TEXT NOT NULL,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  revision_date     TEXT NOT NULL
);
```

- 文件 Send 内容存 R2：`sends/{userUuid}/{sendId}/{fileId}`；文本 Send 存 D1 `data`。
- 访问计数/删除日期在事务中更新；防止并发超限。
- 密码验证使用 Vaultwarden 的 Send 密码哈希方案；不复用主密码 pepper。
- `to_json` 字段严格按 Vaultwarden：`id/accessId/type/name/notes/text/file/key/maxAccessCount/accessCount/password/authType/disabled/hideEmail/emails/revisionDate/expirationDate/deletionDate/object:"send"`。
- 匿名访问响应 `object:"send-access"`，不泄露创建者邮箱（按 `hideEmail`）。

### 4.3 验收

- 文本/文件 Send 创建、访问、密码错误、过期/删除、最大访问次数。
- 未授权用户不能列/改他人 Send；匿名访问只返回允许字段。
- 文件超过大小/配额；R2 失败回滚。
- 客户端（CLI/Desktop）创建/访问 Send。

## 5. Auth Requests（设备授权）

### 5.1 端点

按 Vaultwarden：

| Method | 端点 | 说明 |
| --- | --- | --- |
| POST | `/api/auth-requests` | 未认证发起（email/device/publicKey/accessCode） |
| GET | `/api/auth-requests/{id}` | 查询状态 |
| PUT | `/api/auth-requests/{id}` | 批准/拒绝（含 key/masterPasswordHash） |
| GET | `/api/auth-requests/{id}/response` | 轮询授权结果 |
| GET | `/api/auth-requests` | 列表 |
| GET | `/api/auth-requests/pending` | 待处理 |

- 匿名通知通道：`/notifications/anonymous-hub`（若通知不可用，退化为轮询）。
- 表：`auth_requests`（uuid、user_uuid、device_uuid、type、access_code、public_key、request_approved、approved_at、authentication_date、created_at、updated_at、ip）。
- 安全：access code 一次性/短时效；设备 UUID 必须属于用户；批准需密码/OTP；拒绝/过期不可恢复。

### 5.2 验收

- 发起 → 移动端/已登录端看到 pending → 批准 → 发起端拿到 response 并登录。
- 拒绝、过期、错误 access code、跨用户 device 均失败。
- 通知不可用时轮询仍可用。

## 6. 紧急访问（Emergency Access）

### 6.1 端点

按 Vaultwarden：

| Method | 端点 | 说明 |
| --- | --- | --- |
| GET | `/api/emergency-access/trusted` | 我信任的人 |
| GET | `/api/emergency-access/granted` | 可访问我的人 |
| GET/PUT/POST/DELETE | `/api/emergency-access/{id}` | 详情/更新/删除 |
| POST | `/api/emergency-access/invite` | 邀请 |
| POST | `/api/emergency-access/{id}/reinvite` | 重发邀请 |
| POST | `/api/emergency-access/{id}/accept` | 接受 |
| POST | `/api/emergency-access/{id}/confirm` | 确认 |
| POST | `/api/emergency-access/{id}/initiate` | 发起接管 |
| POST | `/api/emergency-access/{id}/approve` | 批准 |
| POST | `/api/emergency-access/{id}/reject` | 拒绝 |
| POST | `/api/emergency-access/{id}/view` | 查看 |
| POST | `/api/emergency-access/{id}/takeover` | 接管 |
| POST | `/api/emergency-access/{id}/password` | 设置密码 |
| GET | `/api/emergency-access/{id}/policies` | 策略 |

- 表字段：uuid、grantor_uuid、grantee_uuid、email、key_encrypted、atype、status、wait_time_days、recovery_initiated_at、last_notification_at、created_at、updated_at。
- 依赖邮件发送邀请/通知；未配置邮件时只能通过已登录用户列表操作，文档明确限制。
- 等待期状态机与权限校验必须逐项测试；接管后密钥移交按 Vaultwarden 流程，不在服务端解密。
- 这是 P3 中安全风险最高的功能，建议最后实现并单独安全评审。

## 7. 删除与配额

- 删除账户：附件/Sends 的 R2 对象、D1 元数据、auth requests、emergency access、通知订阅全部清理。
- 删除 cipher：附件对象/元数据清理；Sends 独立于 cipher。
- 提供 orphan 检查脚本（R2 列出对象 vs D1 记录）。
- 免费版配额：R2 存储/操作、D1 行数、Worker 请求；在部署文档给出上限与监控建议。

## 8. 验收标准（阶段门禁）

| # | 验收项 | 预期 |
| --- | --- | --- |
| D1 | 附件 CRUD | 上传/下载/删除/越权/配额全过；客户端可用 |
| D2 | 附件数据一致性 | 删除 cipher/账户后无 orphan；R2 失败回滚 |
| D3 | 通知降级 | 通知不可用时客户端无错误，CRUD/sync 正常 |
| D4 | Send 文本/文件 | 访问/密码/过期/次数限制全过 |
| D5 | Send 安全 | 匿名响应不泄露用户信息；越权 404 |
| D6 | Auth Request | 发起/批准/拒绝/过期/轮询全过 |
| D7 | 紧急访问 | 邀请/接受/等待/批准/接管/拒绝全过；单独安全评审 |
| D8 | 回归 | P0 契约、P1 安全、P2 功能、CLI E2E 全绿 |

## 9. 执行顺序与可裁剪性

1. **附件**（最高价值、依赖明确）。
2. **通知可行性验证**（1–2 天 spike；不可行则关闭，不阻塞）。
3. **Sends**（依赖 R2）。
4. **Auth Requests**（依赖通知/轮询）。
5. **紧急访问**（依赖邮件与安全评审；可单独延后）。

若 P3 预算不足，优先交付附件 + Sends；通知/Auth Requests/紧急访问可拆到后续，不改变 P0–P2 的完成定义。

## 10. 实现记录（2026-12-08）

- 附件：R2 元数据/上传/下载/删除、cipher/list/sync 批量附件、配额/越权测试通过；实现说明见 [P3-files-implementation.md](P3-files-implementation.md)。
- Sends：文本/文件、密码、过期、最大访问次数、匿名访问、R2 清理完成；未实现邮件 OTP 与定时 purge。
- Auth Requests / Emergency Access：端点与状态机完成，审批增加 masterPasswordHash 校验（比 Vaultwarden 更严格）；邮件未配置时邀请端点明确报错；说明见 [P3-auth-emergency.md](P3-auth-emergency.md)。
- 通知：`/notifications/hub` 与 `/notifications/anonymous-hub` 返回 501，客户端回退到 sync；未引入 Durable Object/WebSocket。
- 待后续：R2 orphan 扫描、Send 邮件 OTP、通知 DO 评估、紧急访问附件下载。
