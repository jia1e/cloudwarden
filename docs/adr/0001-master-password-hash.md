# ADR-0001：主密码哈希采用客户端派生 + 服务端 HMAC 保护

- 状态：已接受
- 日期：2026-12-07
- 影响阶段：M1

## 背景

Bitwarden 客户端在本地完成主密码 KDF，登录时把 `masterPasswordHash` 发送到服务端。Vaultwarden 的做法是：再对收到的哈希执行一次服务端 PBKDF2（默认 600,000 次迭代）并加随机 salt 后入库。这能提高数据库泄露后的破解成本，但代价是每次登录数百毫秒 CPU。

Cloudwarden 的目标运行环境是 **Cloudflare Workers 免费版，单请求 10ms CPU**。服务端 PBKDF2 600k 或 Argon2id 都不可行。

同时，若直接存客户端哈希明文，数据库泄露后攻击者可以把该哈希原样提交给 `/identity/connect/token` 完成登录（重放），风险不可接受。

## 决策

1. 服务端**不执行** PBKDF2/Argon2；登录时只处理客户端提交的 base64 哈希。
2. 入库前计算：

   ```text
   stored = hex( HMAC-SHA256(secret=PASSWORD_PEPPER, message=clientMasterPasswordHash) )
   ```

3. 登录时对提交值计算同样的 HMAC，并用**常量时间比较**；比较失败统一返回相同错误。
4. `PASSWORD_PEPPER` 通过 `wrangler secret` 配置，不进入代码与仓库；本地开发放 `.dev.vars`，测试由 Vitest 绑定注入。
5. 不存储主密码 KDF salt；`prelogin` 返回的 KDF 参数只供客户端使用。

## 备选方案

| 方案 | 优点 | 缺点 |
| --- | --- | --- |
| 服务端 PBKDF2 加盐（Vaultwarden） | 抗离线破解更强 | 超出免费版 CPU；登录延迟高 |
| 直接存客户端哈希 | 实现最简单、CPU 最低 | 数据库泄露可重放登录 |
| 服务端 Argon2id 校验 PHC | 抗破解强 | Workers CPU/内存不可控，且客户端提交的是 base64 而非 PHC |
| 服务端 HMAC pepper（本决策） | 成本 <1ms；泄露后不可直接重放；实现简单 | pepper 轮换会使所有用户哈希失效；不增加离线破解成本 |

## 后果

- **正面**：免费版可运行；登录路径 CPU 稳定；数据库泄露不能直接重放。
- **负面**：
  - 必须安全保管 `PASSWORD_PEPPER`，丢失/轮换需要强制所有用户重置密码（或实现双 pepper 迁移）。
  - 与 Vaultwarden 的数据库不兼容（本项目不追求数据目录兼容）。
- **约束**：任何代码路径不得记录、返回客户端哈希或 HMAC 结果；测试使用固定 pepper 但不得进入生产配置。

## 验证

- 单元测试：同一客户端哈希使用相同 pepper 得到稳定 HMAC；不同 pepper 不相等。
- 集成测试：注册后用正确密码登录成功；错误密码 400；篡改 pepper 后旧密码失败。
- 实测 CLI：`bw login` 发送的 `password` 与 `PBKDF2(masterKey, password, 1)` 完全一致（见 `docs/architecture/protocol.md`）。
