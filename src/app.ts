import { Hono } from "hono";
import { cors } from "hono/cors";
import { logger } from "hono/logger";
import type { AppEnv } from "./env";
import { register } from "./handlers/identity";
import { ApiError } from "./lib/errors";
import { hardeningMiddleware } from "./middleware/security";
import { apiRoutes } from "./routes/api";
import { identityRoutes } from "./routes/identity";

export const app = new Hono<AppEnv>();

app.use("*", logger());
app.use("*", hardeningMiddleware);
app.use(
  "*",
  cors({
    origin: "*",
    allowMethods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allowHeaders: [
      "Authorization",
      "Content-Type",
      "Accept",
      "Device-Type",
      "Device-Identifier",
      "X-Request-Email",
      "X-Device-Identifier",
      "Bitwarden-Client-Name",
      "Bitwarden-Client-Version",
    ],
    maxAge: 86_400,
  })
);

app.get("/", (c) => c.json({ service: "cloudwarden", status: "ok" }));
app.get("/alive", (c) => c.json({ status: "ok" }));

// 官方 Web/CLI 的注册路径为 /accounts/register；另外两个别名由路由层提供。
app.post("/accounts/register", register);

app.route("/identity", identityRoutes);
app.route("/api", apiRoutes);

app.notFound((c) => c.json({ error: "Not Found" }, 404));

app.onError((error, c) => {
  if (error instanceof ApiError) {
    return c.json(error.body, error.status);
  }

  // 记录栈但不记录请求体/凭据。
  console.error("[cloudwarden] unhandled error", error);
  return c.json({ error: "Internal Server Error" }, 500);
});
