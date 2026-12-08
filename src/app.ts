import { Hono } from "hono";
import { cors } from "hono/cors";
import { logger } from "hono/logger";
import type { AppEnv } from "./env";
import { corsOrigin } from "./lib/config";
import { ApiError } from "./lib/errors";
import { hardeningMiddleware } from "./middleware/security";
import { notificationsUnavailable } from "./handlers/notifications";
import { observabilityMiddleware } from "./middleware/observability";
import { apiRoutes } from "./routes/api";
import { identityRoutes } from "./routes/identity";
import { attachmentRoutes } from "./routes/files";

export const app = new Hono<AppEnv>();

app.use("*", observabilityMiddleware);
app.use("*", logger());
app.use("*", hardeningMiddleware);
app.use(
  "*",
  cors({
    origin: (origin, c) => corsOrigin(c.env, origin),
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

app.get("/notifications/hub", notificationsUnavailable);
app.get("/notifications/anonymous-hub", notificationsUnavailable);
app.route("/identity", identityRoutes);
app.route("/attachments", attachmentRoutes);
app.route("/api", apiRoutes);

app.notFound((c) =>
  c.json(
    {
      error: {
        code: 404,
        reason: "Not Found",
        description: "The requested resource could not be found.",
      },
    },
    404
  )
);

app.onError((error, c) => {
  if (error instanceof ApiError) {
    return c.json(error.body, error.status);
  }

  // 记录栈但不记录请求体/凭据。
  console.error("[cloudwarden] unhandled error", error);
  return c.json({ error: "Internal Server Error" }, 500);
});
