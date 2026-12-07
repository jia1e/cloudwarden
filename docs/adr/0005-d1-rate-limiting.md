# ADR-0005：基于 D1 的固定窗口限流

- 状态：已接受
- 日期：2026-12-07
- 影响阶段：M3

## 背景

免费版 Cloudflare 不保证提供付费级 Rate Limiting 能力；Durable Object 虽然可用，但会增加复杂度和冷启动。登录、注册、2FA 校验是暴力破解的主要入口，必须有基础限流。

## 决策

1. 使用 D1 表 `rate_limits(key TEXT, window_start INTEGER, count INTEGER, PRIMARY KEY(key, window_start))`。
2. 采用**固定窗口**（如 5 分钟），通过一条 UPSERT 原子递增：

   ```sql
   INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1)
   ON CONFLICT(key, window_start) DO UPDATE SET count = count + 1
   RETURNING count;
   ```

3. 超限返回 429 + `Retry-After`（到窗口结束的秒数）。
4. 键设计：
   - `login:ip:<ip>` 20 次/5 分钟
   - `login:email:<normalized>` 10 次/5 分钟
   - `prelogin:ip:<ip>` 60 次/5 分钟
   - `register:ip:<ip>` 5 次/小时
   - `2fa:user:<uuid>` 10 次/5 分钟
5. 过期行清理：请求路径惰性删除当前 key 的旧窗口；M4 提供可选的每日清理脚本/定时任务（免费版 Cron 可用）。
6. **失败开放**（fail-open）：限流存储异常时记录日志并放行，避免数据库故障导致完全不可登录。

## 备选方案

| 方案 | 优点 | 缺点 |
| --- | --- | --- |
| 内存计数（per isolate） | 零存储成本 | 多 isolate 不共享，攻击可绕过；冷启动清零 |
| Cloudflare Rate Limiting binding | 原生、低延迟 | 免费版可用性/配额不确定；需额外绑定 |
| Durable Object 计数 | 强一致 | 付费限制与部署复杂度 |
| D1 固定窗口（本决策） | 免费、跨 isolate 一致、实现简单 | 每次尝试一次写；窗口边界有突发；写额度受限 |

## 后果

- 每次登录/注册/2FA 尝试最多增加 1 次 D1 写；正常个人使用远低于免费额度。
- 固定窗口在边界可能允许 2 倍突发，作为 MVP 可接受；M4 评估滑动窗口或令牌桶。
- 分布式拒绝服务仍依赖 Cloudflare 边缘防护；应用层限流只防暴力破解。

## 验证

- 集成测试：超过阈值后返回 429，`Retry-After` 存在；不同 IP/邮箱互不影响。
- 失败开放测试：模拟 D1 异常（可用测试替身）时请求仍可通过。
- E2E：连续错误密码触发 429 后 CLI 显示错误而非崩溃。
