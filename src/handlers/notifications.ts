import type { Context } from "hono";
import type { AppEnv } from "../env";

/**
 * P3 通知端点占位。
 *
 * 免费版无法保证 Durable Object/WebSocket 的常驻连接；客户端仍会按需 sync。
 * 这里明确返回 501，避免客户端误以为连接成功；后续若实现 DO，再替换。
 */
export function notificationsUnavailable(c: Context<AppEnv>): Response {
  return c.json(
    {
      message: "Notifications are not enabled on this server",
      object: "error",
    },
    501
  );
}
