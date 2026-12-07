import { Hono } from "hono";
import type { AppEnv } from "../env";
import { getConfig } from "../handlers/config";

export const apiRoutes = new Hono<AppEnv>();

apiRoutes.get("/config", getConfig);
apiRoutes.get("/alive", (c) => c.json({ status: "ok" }));
