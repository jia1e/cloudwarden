/**
 * 基于 D1 的固定窗口限流（ADR-0005）。
 *
 * 键形如 `login:ip:1.2.3.4`、`2fa:user:<uuid>`；窗口起点使用 epoch 秒。
 * 存储异常时失败开放（fail-open），避免 D1 故障导致完全无法登录。
 */

export type RateLimitBucket =
  | "login:ip"
  | "login:email"
  | "prelogin:ip"
  | "register:ip"
  | "2fa:user"
  | "send-access:ip";

export interface RateLimitPolicy {
  limit: number;
  windowSeconds: number;
}

/** 限额与窗口按 ADR-0005 / protocol.md 第 9 节。 */
export const RATE_LIMIT_POLICIES: Record<RateLimitBucket, RateLimitPolicy> = {
  "login:ip": { limit: 20, windowSeconds: 300 },
  "login:email": { limit: 10, windowSeconds: 300 },
  "prelogin:ip": { limit: 60, windowSeconds: 300 },
  "register:ip": { limit: 5, windowSeconds: 3600 },
  "2fa:user": { limit: 10, windowSeconds: 300 },
  // P3 Sends 匿名访问/密码校验：按 IP 限流，避免离线爆破。
  "send-access:ip": { limit: 30, windowSeconds: 300 },
};

export interface RateLimitDecision {
  allowed: boolean;
  /** 若被阻断，距离当前窗口结束的秒数（至少 1）。 */
  retryAfterSeconds: number;
}

/** 构造限流键：`<bucket>:<value>`。 */
export function rateLimitKey(bucket: RateLimitBucket, value: string): string {
  return `${bucket}:${value}`;
}

interface CountRow {
  count: number;
}

/**
 * 原子递增并判断是否超限。
 *
 * 固定窗口 UPSERT；同时惰性删除同一键的旧窗口行。
 */
export async function consumeRateLimit(
  db: D1Database,
  key: string,
  limit: number,
  windowSeconds: number,
  now: number = Date.now()
): Promise<RateLimitDecision> {
  const nowSeconds = Math.floor(now / 1000);
  const windowStart = Math.floor(nowSeconds / windowSeconds) * windowSeconds;
  const retryAfterSeconds = Math.max(1, windowStart + windowSeconds - nowSeconds);

  try {
    // 惰性清理当前键的过期窗口，避免表无限增长。
    await db
      .prepare("DELETE FROM rate_limits WHERE key = ? AND window_start < ?")
      .bind(key, windowStart)
      .run();

    const row = await db
      .prepare(
        `INSERT INTO rate_limits (key, window_start, count)
         VALUES (?, ?, 1)
         ON CONFLICT(key, window_start) DO UPDATE SET count = count + 1
         RETURNING count`
      )
      .bind(key, windowStart)
      .first<CountRow>();

    const count = row?.count ?? 1;
    return { allowed: count <= limit, retryAfterSeconds };
  } catch {
    // 失败开放：不阻断登录等关键路径；日志不包含键（可能含 IP/邮箱）。
    console.warn("[cloudwarden] rate limit check failed; allowing request");
    return { allowed: true, retryAfterSeconds: 0 };
  }
}

/** 按预定义 bucket 消耗一次配额。 */
export async function consumeRateLimitBucket(
  db: D1Database,
  bucket: RateLimitBucket,
  value: string,
  now: number = Date.now(),
  override?: RateLimitPolicy
): Promise<RateLimitDecision> {
  const policy = override ?? RATE_LIMIT_POLICIES[bucket];
  return await consumeRateLimit(
    db,
    rateLimitKey(bucket, value),
    policy.limit,
    policy.windowSeconds,
    now
  );
}
