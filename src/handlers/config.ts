import type { Context } from "hono";
import type { AppEnv } from "../env";

/**
 * Bitwarden client configuration.
 *
 * Clients use these URLs to reach the vault, API and identity services. All
 * values are derived from the incoming request origin so the server works
 * behind any hostname or local tunnel.
 */
export function getConfig(c: Context<AppEnv>): Response {
  const { origin } = new URL(c.req.url);

  return c.json({
    version: "2026.1.0",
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
