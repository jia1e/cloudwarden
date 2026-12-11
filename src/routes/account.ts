import { Hono } from "hono";
import type { AppEnv } from "../env";
import { authMiddleware } from "../middleware/auth";
import { getProfile, getRevisionDate, updateProfile } from "../handlers/accounts";
import { getKeys, getUserPublicKey, postKeys } from "../handlers/keys";
import { setUserKeyId } from "../handlers/key-id";

export const accountRoutes = new Hono<AppEnv>();

accountRoutes.get("/accounts/profile", authMiddleware, getProfile);
accountRoutes.put("/accounts/profile", authMiddleware, updateProfile);
accountRoutes.post("/accounts/profile", authMiddleware, updateProfile);
accountRoutes.get("/accounts/revision-date", authMiddleware, getRevisionDate);
accountRoutes.get("/accounts/keys", authMiddleware, getKeys);
accountRoutes.get("/users/:id/public-key", authMiddleware, getUserPublicKey);
accountRoutes.post("/accounts/keys", authMiddleware, postKeys);
accountRoutes.post("/accounts/key-management/user-key-id", authMiddleware, setUserKeyId);

import {
  changeEmail,
  deleteAccount,
  deleteRecover,
  deleteRecoverToken,
  emailToken,
  getApiKey,
  rotateApiKey,
  updateAvatar,
  verifyEmail,
  verifyEmailToken,
} from "../handlers/account-lifecycle";

accountRoutes.put("/accounts/avatar", authMiddleware, updateAvatar);
accountRoutes.post("/accounts/api-key", authMiddleware, getApiKey);
accountRoutes.post("/accounts/rotate-api-key", authMiddleware, rotateApiKey);
accountRoutes.post("/accounts/delete", authMiddleware, deleteAccount);
accountRoutes.delete("/accounts", authMiddleware, deleteAccount);
accountRoutes.post("/accounts/email-token", authMiddleware, emailToken);
accountRoutes.post("/accounts/email", authMiddleware, changeEmail);
accountRoutes.post("/accounts/verify-email", authMiddleware, verifyEmail);
// 邮件链接可能在未登录状态打开：token 本身即凭据，无需 Bearer。
accountRoutes.post("/accounts/verify-email-token", verifyEmailToken);
accountRoutes.post("/accounts/delete-recover", deleteRecover);
accountRoutes.post("/accounts/delete-recover-token", deleteRecoverToken);
