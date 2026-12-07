import { Hono } from "hono";
import type { AppEnv } from "../env";
import {
  disableTwoFactor,
  emailTwoFactorUnavailable,
  getAuthenticator,
  getDeviceVerificationSettings,
  getRecoverCode,
  listTwoFactor,
  recoverAccount,
  updateAuthenticator,
} from "../handlers/twofactor";
import { authMiddleware } from "../middleware/auth";

/**
 * M3：TOTP 2FA 路由。挂载于 `/api`，因此使用 `/two-factor/...` 路径。
 * `/two-factor/recover` 使用恢复码登录，不需要 Bearer。
 */
export const twoFactorRoutes = new Hono<AppEnv>();

twoFactorRoutes.get("/two-factor", authMiddleware, listTwoFactor);

twoFactorRoutes.post("/two-factor/get-authenticator", authMiddleware, getAuthenticator);
twoFactorRoutes.post("/two-factor/authenticator", authMiddleware, updateAuthenticator);
twoFactorRoutes.put("/two-factor/authenticator", authMiddleware, updateAuthenticator);
twoFactorRoutes.post("/two-factor/disable", authMiddleware, disableTwoFactor);
twoFactorRoutes.put("/two-factor/disable", authMiddleware, disableTwoFactor);
twoFactorRoutes.post("/two-factor/get-recover", authMiddleware, getRecoverCode);

twoFactorRoutes.post("/two-factor/recover", recoverAccount);
twoFactorRoutes.get(
  "/two-factor/get-device-verification-settings",
  authMiddleware,
  getDeviceVerificationSettings
);
twoFactorRoutes.post("/two-factor/send-email-login", emailTwoFactorUnavailable);
twoFactorRoutes.post("/two-factor/get-email", authMiddleware, emailTwoFactorUnavailable);
twoFactorRoutes.post("/two-factor/send-email", authMiddleware, emailTwoFactorUnavailable);
twoFactorRoutes.put("/two-factor/email", authMiddleware, emailTwoFactorUnavailable);
twoFactorRoutes.delete("/two-factor/email", authMiddleware, emailTwoFactorUnavailable);
