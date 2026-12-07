import { Hono } from "hono";
import type { AppEnv } from "../env";
import {
  getAuthRequest,
  getAuthRequestResponse,
  getAuthRequests,
  getPendingAuthRequests,
  postAuthRequest,
  putAuthRequest,
} from "../handlers/auth-requests";
import { authMiddleware } from "../middleware/auth";

/**
 * Auth Requests 路由（挂载在 `/api` 下）。
 *
 * - `POST /auth-requests` 与 `GET /auth-requests/:id/response` 为匿名端点；
 * - 列表/详情/批准需要 Bearer 登录；
 * - 静态路径 `/pending` 必须先于 `/:id` 注册。
 */
export const authRequestRoutes = new Hono<AppEnv>();

authRequestRoutes.post("/auth-requests", postAuthRequest);
authRequestRoutes.get("/auth-requests/pending", authMiddleware, getPendingAuthRequests);
authRequestRoutes.get("/auth-requests", authMiddleware, getAuthRequests);
authRequestRoutes.get("/auth-requests/:id/response", getAuthRequestResponse);
authRequestRoutes.get("/auth-requests/:id", authMiddleware, getAuthRequest);
authRequestRoutes.put("/auth-requests/:id", authMiddleware, putAuthRequest);
