import type { Context } from "hono";
import type { AppEnv } from "../env";

/** 为每个请求生成 request id，并输出不含敏感字段的结构化访问日志。 */
export async function observabilityMiddleware(
  c: Context<AppEnv>,
  next: () => Promise<void>
): Promise<void> {
  const requestId = crypto.randomUUID();
  c.header("X-Request-Id", requestId);
  const started = Date.now();
  const method = c.req.method;
  const path = new URL(c.req.url).pathname;

  try {
    await next();
  } finally {
    console.log(
      JSON.stringify({
        level: "info",
        request_id: requestId,
        method,
        path,
        status: c.res.status,
        duration_ms: Date.now() - started,
      })
    );
  }
}
