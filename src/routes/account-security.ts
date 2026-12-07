import { Hono } from "hono";
import type { AppEnv } from "../env";

/**
 * M3（修改密码/KDF/keys/security-stamp/password-hint）路由入口。
 */
export const accountSecurityRoutes = new Hono<AppEnv>();
