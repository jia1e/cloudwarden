import type { Context } from "hono";
import type { AppEnv } from "../env";

export function getDb(c: Context<AppEnv>): D1Database {
  return c.env.DB;
}
