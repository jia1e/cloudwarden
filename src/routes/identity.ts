import { Hono } from "hono";
import type { AppEnv } from "../env";
import { prelogin, register, token } from "../handlers/identity";

export const identityRoutes = new Hono<AppEnv>();

identityRoutes.post("/accounts/prelogin", prelogin);
identityRoutes.post("/connect/token", token);
identityRoutes.post("/accounts/register", register);
