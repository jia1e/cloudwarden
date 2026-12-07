import { Hono } from "hono";
import type { AppEnv } from "../env";
import { authMiddleware } from "../middleware/auth";
import { getProfile, getRevisionDate, updateProfile } from "../handlers/accounts";
import { getKeys, postKeys } from "../handlers/keys";

export const accountRoutes = new Hono<AppEnv>();

accountRoutes.get("/accounts/profile", authMiddleware, getProfile);
accountRoutes.put("/accounts/profile", authMiddleware, updateProfile);
accountRoutes.post("/accounts/profile", authMiddleware, updateProfile);
accountRoutes.get("/accounts/revision-date", authMiddleware, getRevisionDate);
accountRoutes.get("/accounts/keys", authMiddleware, getKeys);
accountRoutes.post("/accounts/keys", authMiddleware, postKeys);
