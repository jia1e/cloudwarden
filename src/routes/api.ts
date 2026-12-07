import { Hono } from "hono";
import type { AppEnv } from "../env";
import { getKnownDevice } from "../handlers/devices";
import { getConfig } from "../handlers/config";
import { prelogin, register } from "../handlers/identity";
import { SERVER_VERSION } from "../lib/version";
import { accountRoutes } from "./account";
import { accountSecurityRoutes } from "./account-security";
import { authRequestRoutes } from "./auth-requests";
import { deviceRoutes } from "./devices";
import { emergencyAccessRoutes } from "./emergency-access";
import { fileRoutes } from "./files";
import { twoFactorRoutes } from "./two-factor";
import { vaultRoutes } from "./vault";

export const apiRoutes = new Hono<AppEnv>();

// 公开端点
apiRoutes.get("/config", getConfig);
apiRoutes.get("/alive", (c) => c.json({ status: "ok" }));
apiRoutes.get("/version", (c) => c.json(SERVER_VERSION));
apiRoutes.get("/now", (c) => c.json(new Date().toISOString()));
apiRoutes.get("/devices/knowndevice", getKnownDevice);
apiRoutes.post("/accounts/register", register);
apiRoutes.post("/accounts/prelogin", prelogin);
apiRoutes.post("/accounts/prelogin/password", prelogin);

// 受保护端点（各路由自行挂载 authMiddleware，避免通配中间件影响公开端点）
apiRoutes.route("/", accountRoutes);
apiRoutes.route("/", deviceRoutes);
apiRoutes.route("/", vaultRoutes);
apiRoutes.route("/", accountSecurityRoutes);
apiRoutes.route("/", twoFactorRoutes);
apiRoutes.route("/", fileRoutes);
apiRoutes.route("/", authRequestRoutes);
apiRoutes.route("/", emergencyAccessRoutes);
