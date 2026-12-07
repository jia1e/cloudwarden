import { Hono } from "hono";
import type { AppEnv } from "../env";

/**
 * M2（sync/folders/ciphers）路由入口。
 * 由 M2 实现填充；保持本文件与 api.ts 的挂载方式稳定，便于并行开发。
 */
export const vaultRoutes = new Hono<AppEnv>();
