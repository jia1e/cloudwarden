import type { Context } from "hono";
import type { AppEnv } from "../env";
import { ApiError } from "../lib/errors";
import { getDb } from "../services/db";
import { rateLimitConfig } from "../lib/config";
import { consumeRateLimitBucket, type RateLimitBucket } from "../services/rate-limit";

/**
 * 客户端 IP：生产环境由 Cloudflare 注入 `CF-Connecting-IP`；
 * 本地开发/测试缺省为 `local`。
 */
export function getClientIp(c: Context<AppEnv>): string {
  const forwarded = c.req.header("CF-Connecting-IP");
  const ip = forwarded?.trim();
  return ip && ip.length > 0 ? ip : "local";
}

/**
 * 消耗一次限流配额；超限时返回 429 + `Retry-After`，否则返回 null。
 * 调用方在返回非 null 时直接 `return` 该响应。
 */
export async function enforceRateLimit(
  c: Context<AppEnv>,
  bucket: RateLimitBucket,
  value: string
): Promise<Response | null> {
  const decision = await consumeRateLimitBucket(
    getDb(c),
    bucket,
    value,
    Date.now(),
    rateLimitConfig(c.env, bucket)
  );
  if (decision.allowed) {
    return null;
  }
  return c.json(new ApiError(429, "Too many requests").body, 429, {
    "Retry-After": String(decision.retryAfterSeconds),
  });
}
