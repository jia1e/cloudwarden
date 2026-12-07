# P3 附件与 Sends 实现说明

- 分支：`feat/p3-files`
- 迁移：复用 `0005_attachments_sends.sql`；新增 `0006_sends_auth_type.sql`（补齐 `sends.auth_type`）。
- R2 绑定：`ATTACHMENTS`。

## 1. 附件

### 1.1 端点

| Method | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/ciphers/:id/attachment/v2` | 登记附件元数据，返回 `attachment-fileUpload` |
| POST | `/api/ciphers/:id/attachment/:attachmentId` | multipart 上传（字段 `data`） |
| POST | `/api/ciphers/:id/attachment` | 旧客户端 multipart 上传（字段 `key` + `data`） |
| GET | `/api/ciphers/:id/attachment/:attachmentId` | 返回附件 JSON（含下载 URL） |
| GET | `/api/ciphers/:id/attachment/:attachmentId/download` | 鉴权代理下载 |
| DELETE | `/api/ciphers/:id/attachment/:attachmentId` | 删除附件，返回 `{"cipher": ...}` |
| POST | `/api/ciphers/:id/attachment/:attachmentId/delete` | 兼容删除 |

- R2 key：`attachments/{userUuid}/{cipherUuid}/{attachmentId}`。
- 附件 JSON 严格按 Vaultwarden：`id/url/fileName/key/size/sizeName/object`；
  `size` 为字符串，空附件数组在 cipher 响应中返回 `null`。
- cipher 单个/列表/sync 通过批量查询读取附件，避免 N+1。
- 下载 URL 指向本 Worker 的 `/download` 端点，必须携带 Bearer token；由于 R2 binding 不提供 presign，采用 Worker 代理流。
- 越权（cipher/附件不属于当前用户）统一返回 404。
- 上传大小超限、用户配额超限返回 400；R2 写入失败时回滚附件元数据。
- 删除 cipher/账户/purge 时同步删除 R2 对象与 `attachments` 元数据。

### 1.2 配置（字节，通过 wrangler vars 或 `.dev.vars` 注入）

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `ATTACHMENT_MAX_BYTES` | 25 MiB | 单文件上限；0 表示禁用附件 |
| `ATTACHMENT_USER_QUOTA_BYTES` | 1 GiB | 单用户附件总配额；0 表示禁用 |

> Workers 单请求体上限为 100 MiB，默认值低于该上限；如需更大文件请同步调整 Worker 请求限制与内存预算。

## 2. Sends

### 2.1 端点

| Method | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/sends` | 列表（`data/object/continuationToken`） |
| POST | `/api/sends` | 创建文本 Send |
| GET | `/api/sends/:id` | 详情 |
| PUT | `/api/sends/:id` | 更新（类型不可变） |
| DELETE | `/api/sends/:id` | 删除并清理 R2 文件目录 |
| POST | `/api/sends/file/v2` | 登记文件 Send，返回 `send-fileUpload` |
| POST | `/api/sends/:id/file/:fileId` | multipart 上传文件（字段 `data`） |
| POST | `/api/sends/access` | 匿名访问文本 Send（token 或 `{accessId,password}`） |
| POST | `/api/sends/access/file/:fileId` | 匿名访问文件 Send，返回短期下载 URL |
| GET | `/api/sends/:id/:fileId?t=` | 使用短期 token 下载文件 |
| PUT | `/api/sends/:id/remove-password` | 清除密码/邮箱验证 |

- 文本内容存 D1 `sends.data`；文件存 R2，key 为 `sends/{userUuid}/{sendId}/{fileId}`。
- JSON 严格按 Vaultwarden `Send::to_json` / `to_json_access`：
  - `send`：`id/accessId/type/name/notes/text/file/key/maxAccessCount/accessCount/password/authType/disabled/hideEmail/emails/revisionDate/expirationDate/deletionDate/object`；
  - `send-access`：`id/type/name/text/file/expirationDate/creatorIdentifier/object`，`hideEmail=true` 时 `creatorIdentifier=null`。
- 密码使用 PBKDF2-HMAC-SHA256（100000 次、64 字节盐）；访问计数通过单条原子 UPDATE 自增，超过 `maxAccessCount` 后 404。
- 过期/删除日期已过/禁用返回 404；匿名访问按 IP 限流（`RATE_LIMIT_SEND_ACCESS_IP`，默认 30 次/300 秒）。
- 文件下载 URL 使用与 Vaultwarden 语义一致的短期 JWT（2 分钟，`iss=<origin>|send`），无需登录。
- 删除 Send 时清理 `sends/{userUuid}/{sendId}/` 目录；R2 失败时回滚元数据。

### 2.2 配置

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `SEND_MAX_BYTES` | 25 MiB | 单文件 Send 上限；0 表示禁用文件上传 |
| `SEND_USER_QUOTA_BYTES` | 1 GiB | 单用户文件 Send 总配额 |
| `RATE_LIMIT_SEND_ACCESS_IP` | 30 | 每 IP 每 300 秒匿名访问次数 |

## 3. 兼容性与限制

- 未配置邮件基础设施：带 `emails` 的 Send 在创建/更新时返回 Vaultwarden 原文错误
  `Email are disabled, cannot send verification code`；`authType=email` 且无邮箱的
  Send 在匿名访问时返回 404。未实现 `sends_otp` 表与验证码邮件。
- 未实现定时 purge 任务：超过 `deletionDate` 的 Send 无法访问，但记录会保留到用户删除/账户删除。
- 附件下载采用鉴权代理而非 R2 presigned URL（Workers R2 binding 无 presign）。
- 通知、Auth Requests、紧急访问不在本次范围。
- 未提供 R2 orphan 扫描脚本；删除路径已做主动清理。
