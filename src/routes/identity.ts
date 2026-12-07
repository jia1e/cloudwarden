import { Hono } from "hono";
import type { AppEnv } from "../env";
import { prelogin } from "../handlers/identity";

export const identityRoutes = new Hono<AppEnv>();

identityRoutes.post("/accounts/prelogin", prelogin);
