import { Hono } from "hono";
import type { AppEnv } from "../env";
import { authMiddleware } from "../middleware/auth";
import { getProfile, getRevisionDate, updateProfile } from "../handlers/accounts";

export const accountRoutes = new Hono<AppEnv>();

accountRoutes.get("/accounts/profile", authMiddleware, getProfile);
accountRoutes.put("/accounts/profile", authMiddleware, updateProfile);
accountRoutes.post("/accounts/profile", authMiddleware, updateProfile);
accountRoutes.get("/accounts/revision-date", authMiddleware, getRevisionDate);
