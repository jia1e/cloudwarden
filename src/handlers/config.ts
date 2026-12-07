import type { Context } from "hono";
import type { AppEnv } from "../env";
import { SERVER_VERSION } from "../lib/version";

/**
 * Bitwarden 客户端配置。
 *
 * 客户端用这些 URL 访问 vault/api/identity；全部由当前请求 origin 推导，
 * 因此可运行在任意域名、本地端口或隧道下。
 */
export function getConfig(c: Context<AppEnv>): Response {
  const { origin } = new URL(c.req.url);

  return c.json({
    version: SERVER_VERSION,
    gitHash: null,
    server: null,
    environment: {
      cloudRegion: null,
      vault: origin,
      api: `${origin}/api`,
      identity: `${origin}/identity`,
      notifications: `${origin}/notifications`,
    },
    featureStates: {},
    object: "config",
  });
}
