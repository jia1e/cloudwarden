# 威胁模型

## 1. 资产

| 资产 | 敏感度 | 位置 |
| --- | --- | --- |
| 客户端 masterPasswordHash | 高（等价登录凭据） | 仅传输；DB 存 HMAC 后值 |
| `PASSWORD_PEPPER` | 极高 | Cloudflare secret |
| `JWT_SECRET` | 高 | Cloudflare secret |
| Access/refresh token | 高 | 客户端；DB 只存 refresh 哈希 |
| 加密 Vault 数据 | 中（服务端无法解密） | D1 |
| 用户邮箱/名称 | 中 | D1 |
| TOTP secret/恢复码 | 高 | D1（明文，见 ADR-0006） |
| 日志 | 中 | Cloudflare Observability |

## 2. 信任边界

```text
[官方客户端] --HTTPS--> [Cloudflare 边缘/WAF] --> [Worker] --> [D1]
        |                                              |
        |  客户端持有主密码/解密密钥                    | 服务端零知识
```

- 服务端**不信任**客户端提交的任何身份字段；身份只来自 JWT 与 DB。
- 服务端**不信任** cipher/folder 的归属字段；必须按当前 `user_uuid` 重新校验。
- Cloudflare 平台视为可信基础设施；D1 备份/日志视为敏感数据。

## 3. 威胁与缓解

| # | 威胁 | 影响 | 缓解 | 验证 |
| --- | --- | --- | --- | --- |
| T1 | 数据库泄露后重放客户端哈希 | 账户接管 | HMAC pepper（ADR-0001） | 单元/集成测试；DB 值非客户端哈希 |
| T2 | 暴力破解/撞库 | 账户接管 | D1 限流 + 统一错误 + 可选 Cloudflare WAF | M3 限流测试 |
| T3 | 越权访问（IDOR） | 数据泄露/破坏 | 所有查询带 user_uuid；不存在返回 404；负向测试矩阵 | M2 跨用户用例 |
| T4 | Refresh token 泄露 | 长期接管 | 只存哈希、轮换、撤销、30 天过期 | M1 刷新/撤销测试 |
| T5 | Access token 泄露 | 2 小时内访问 | 短期 JWT、sstamp 校验、密码修改后失效 | M1/M3 测试 |
| T6 | JWT secret 泄露 | 伪造任意用户 | 仅存 secret；轮换使全部 access 失效 | 运维文档 |
| T7 | Pepper 泄露 | 可离线重放（需先获取 DB） | 与 DB 分离存储；泄露后轮换需迁移方案 | 安全评审 |
| T8 | SQL 注入 | 数据泄露/破坏 | 全部参数化查询；禁止拼接 | 代码审查 + 扫描 |
| T9 | 日志泄露凭据 | 账户接管 | 禁止记录 body/token/hash/secret；测试扫描 | M4 D7 |
| T10 | 时序攻击 | 推断密码/用户 | 常量时间比较；统一错误消息 | 单元测试（功能层面） |
| T11 | TOTP 重放 | 绕过 2FA | `last_used` 严格递增；±1 步窗口 | M3 C13 |
| T12 | TOTP secret 泄露 | 2FA 失效 | 限制 DB 访问；M4 评估 pepper 加密 | 安全评审 |
| T13 | 资源耗尽（大请求/大 sync） | 429/5xx | body/字符串/批量上限；分页；免费额度监控 | M4 输入限制测试 |
| T14 | CORS 配置过宽 | 恶意站点诱导请求 | 仅 Bearer（无 Cookie）；生产可配 Origin 白名单 | M4 文档/配置 |
| T15 | 供应链攻击 | 任意代码执行 | pnpm lockfile、依赖审计、最少依赖 | M4 `pnpm audit` |
| T16 | 开放重定向/SSRF | 钓鱼/内网访问 | 服务端不外呼；config 只反射请求 origin | 代码审查 |
| T17 | 邮箱枚举 | 隐私 | prelogin 统一响应；登录统一错误 | M1 A2/A10 |
| T18 | 备份泄露 | 离线数据 | 备份加密存储、访问控制、保留期限 | 运维流程 |

## 4. 残余风险

- **TOTP secret 明文**：数据库完全泄露时 2FA 失效；M4 可引入 pepper 加密（需 ADR）。
- **固定窗口限流**：边界突发可放大 2 倍；分布式 IP 池攻击仍可能绕过。
- **CORS `*`**：个人自托管便利优先；不携带 Cookie，风险有限。
- **免费版资源上限**：大规模 DoS 依赖 Cloudflare 边缘防护，应用层限流只能缓解。
- **官方客户端版本演进**：新字段/流程可能导致兼容性回归，需要持续 E2E。

## 5. 安全检查清单（发布前）

- [ ] 无硬编码 secret；`.dev.vars` 未提交
- [ ] 所有 SQL 参数化
- [ ] 所有资源端点有归属校验与负向测试
- [ ] 密码/refresh/2FA 比较为常量时间或哈希校验
- [ ] 日志扫描无敏感字段
- [ ] 500 响应无栈/内部信息
- [ ] CORS/安全头符合 M4 要求
- [ ] 限流生效且 fail-open 行为符合预期
- [ ] 依赖审计无高危未处理
- [ ] 备份/恢复演练完成
