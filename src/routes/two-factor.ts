import { Hono } from "hono";
import type { AppEnv } from "../env";

/**
 * M3（TOTP 2FA）路由入口。
 */
export const twoFactorRoutes = new Hono<AppEnv>();
