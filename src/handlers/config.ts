import type { Context } from "hono";
import type { AppEnv } from "../env";
import { isRegistrationDisabled } from "../lib/config";
import { isMailEnabled } from "../services/email";
import { isEmailConfigured } from "../services/mail";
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
    server: {
      name: "Cloudwarden",
      url: "https://github.com/cloudwarden/cloudwarden",
    },
    settings: {
      disableUserRegistration: isRegistrationDisabled(c.env),
      suppressOnboardingInterstitials: false,
    },
    environment: {
      vault: origin,
      api: `${origin}/api`,
      identity: `${origin}/identity`,
      notifications: `${origin}/notifications`,
      sso: "",
      cloudRegion: null,
      fillAssistRules: null,
    },
    push: {
      pushTechnology: 0,
      vapidPublicKey: null,
    },
    featureStates: {
      "pm-19148-innovation-archive": true,
      "pm-27060-password-prelogin-from-sdk": false,
    },
    cloudwarden: {
      emailChangeEnabled: isMailEnabled(c.env),
      emergencyInviteEnabled: isEmailConfigured(c.env),
    },
    communication: null,
    object: "config",
  });
}
