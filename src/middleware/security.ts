import type { Context } from "hono";
import type { AppEnv } from "../env";
import { ApiError } from "../lib/errors";

const DEFAULT_BODY_LIMIT_BYTES = 256 * 1024;
const IDENTITY_BODY_LIMIT_BYTES = 32 * 1024;

function bodyLimitFor(path: string): number {
  return path.startsWith("/identity") ? IDENTITY_BODY_LIMIT_BYTES : DEFAULT_BODY_LIMIT_BYTES;
}

/**
 * M4 加固中间件：
 * - 安全响应头（nosniff / no-referrer / 禁止缓存敏感响应）
 * - 请求体大小限制（优先 Content-Length；无长度时克隆读取后校验）
 *
 * 说明：Workers 边缘已限制请求大小；这里是应用层防线，避免超大 JSON 进入 handler。
 */
export async function hardeningMiddleware(
  c: Context<AppEnv>,
  next: () => Promise<void>
): Promise<void> {
  const path = new URL(c.req.url).pathname;

  c.header("X-Content-Type-Options", "nosniff");
  c.header("Referrer-Policy", "no-referrer");
  if (path.startsWith("/api") || path.startsWith("/identity")) {
    c.header("Cache-Control", "no-store");
  }

  if (c.req.method !== "GET" && c.req.method !== "HEAD" && c.req.method !== "OPTIONS") {
    const limit = bodyLimitFor(path);
    const contentLength = Number.parseInt(c.req.header("Content-Length") ?? "", 10);
    if (Number.isFinite(contentLength) && contentLength > limit) {
      throw new ApiError(413, { error: "Payload too large" });
    }

    if (!Number.isFinite(contentLength)) {
      const bytes = await c.req.raw.clone().arrayBuffer();
      if (bytes.byteLength > limit) {
        throw new ApiError(413, { error: "Payload too large" });
      }
    }
  }

  await next();
}
