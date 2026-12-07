import { Hono } from "hono";
import type { AppEnv } from "../env";
import {
  changeKdf,
  changePassword,
  rotateSecurityStamp,
  updateKeys,
  updatePasswordHint,
  verifyPassword,
} from "../handlers/account-security";
import { authMiddleware } from "../middleware/auth";

/**
 * M3：账户安全端点（修改密码/KDF/keys/security-stamp/password-hint）。
 * 挂载于 `/api`，因此这里使用 `/accounts/...` 路径。
 */
export const accountSecurityRoutes = new Hono<AppEnv>();

accountSecurityRoutes.post("/accounts/verify-password", authMiddleware, verifyPassword);
accountSecurityRoutes.post("/accounts/password", authMiddleware, changePassword);
accountSecurityRoutes.post("/accounts/kdf", authMiddleware, changeKdf);
accountSecurityRoutes.post("/accounts/keys", authMiddleware, updateKeys);
accountSecurityRoutes.post("/accounts/security-stamp", authMiddleware, rotateSecurityStamp);
accountSecurityRoutes.post("/accounts/password-hint", authMiddleware, updatePasswordHint);
