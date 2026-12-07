import { Hono } from "hono";
import { cors } from "hono/cors";
import { logger } from "hono/logger";
import type { AppEnv } from "./env";
import { ApiError } from "./lib/errors";
import { apiRoutes } from "./routes/api";
import { identityRoutes } from "./routes/identity";

export const app = new Hono<AppEnv>();

app.use("*", logger());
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
      "Bitwarden-Client-Name",
      "Bitwarden-Client-Version",
    ],
    maxAge: 86_400,
  })
);

app.get("/", (c) => c.json({ service: "cloudwarden", status: "ok" }));
app.get("/alive", (c) => c.json({ status: "ok" }));

app.route("/identity", identityRoutes);
app.route("/api", apiRoutes);

app.notFound((c) => c.json({ error: "Not Found" }, 404));

app.onError((error, c) => {
  if (error instanceof ApiError) {
    return c.json(error.body, error.status);
  }

  // Log the stack, but never request bodies or credentials.
  console.error("[cloudwarden] unhandled error", error);
  return c.json({ error: "Internal Server Error" }, 500);
});
