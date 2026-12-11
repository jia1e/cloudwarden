import type { Context } from "hono";
import type { AppEnv } from "../env";
import { ApiError } from "../lib/errors";
import {
  attachmentMaxBytes,
  sendMaxBytes,
  uploadOverheadBytes,
} from "../lib/limits";

const DEFAULT_BODY_LIMIT_BYTES = 256 * 1024;
const IDENTITY_BODY_LIMIT_BYTES = 32 * 1024;

function bodyLimitFor(path: string): number {
  return path.startsWith("/identity") ? IDENTITY_BODY_LIMIT_BYTES : DEFAULT_BODY_LIMIT_BYTES;
}

/**
 * 无 Content-Length（chunked）时的上限校验：边读边计数，超过上限立即中断。
 * 只有通过校验的请求才会被完整缓冲（≤ limit），避免把任意大的请求体读入内存。
 */
async function readBodyWithLimit(c: Context<AppEnv>, limit: number): Promise<void> {
  const request = c.req.raw;
  const body = request.body;
  if (!body) {
    return;
  }

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    if (value && value.byteLength > 0) {
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel().catch(() => undefined);
        throw new ApiError(413, "Payload too large");
      }
      chunks.push(value);
    }
  }

  const buffered = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    buffered.set(chunk, offset);
    offset += chunk.byteLength;
  }
  c.req.raw = new Request(request.url, {
    method: request.method,
    headers: new Headers(request.headers),
    body: buffered,
  });
}

/**
 * P3 文件上传端点需要放行大请求体；上限由配置决定，并额外留出 multipart 开销。
 * 未匹配的路径继续使用默认 256 KiB 限制。
 */
function uploadLimitFor(path: string, method: string, env: AppEnv["Bindings"]): number | null {
  if (method !== "POST") {
    return null;
  }
  if (/^\/api\/ciphers\/[^/]+\/attachment$/u.test(path)) {
    return attachmentMaxBytes(env) + uploadOverheadBytes();
  }
  if (
    /^\/api\/ciphers\/[^/]+\/attachment\/[^/]+$/u.test(path) &&
    !path.endsWith("/v2")
  ) {
    return attachmentMaxBytes(env) + uploadOverheadBytes();
  }
  if (
    /^\/api\/sends\/[^/]+\/file\/[^/]+$/u.test(path) &&
    !path.startsWith("/api/sends/access/")
  ) {
    return sendMaxBytes(env) + uploadOverheadBytes();
  }
  return null;
}

/**
 * M4 加固中间件：
 * - 安全响应头（nosniff / no-referrer / 禁止缓存敏感响应）
 * - 请求体大小限制（优先 Content-Length；无长度时克隆读取后校验）
 * - P3 文件上传路径使用可配置的更大上限；无 Content-Length 时交由 handler 按实际字节校验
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
    const uploadLimit = uploadLimitFor(path, c.req.method, c.env);
    const limit = uploadLimit ?? bodyLimitFor(path);
    const contentLength = Number.parseInt(c.req.header("Content-Length") ?? "", 10);
    if (Number.isFinite(contentLength) && contentLength > limit) {
      throw new ApiError(413, "Payload too large");
    }

    // 上传路径不做整包缓冲（会额外占用 Workers 内存）；handler 会校验实际文件大小。
    if (!Number.isFinite(contentLength) && uploadLimit === null) {
      await readBodyWithLimit(c, limit);
    }
  }

  await next();
}
