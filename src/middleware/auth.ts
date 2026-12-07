import type { Context } from "hono";
import type { AppEnv } from "../env";
import { ApiError } from "../lib/errors";
import { verifyAccessToken } from "../lib/jwt";
import { getDb } from "../services/db";
import { findUserById } from "../services/users";

/**
 * Bearer access token 鉴权：
 * 1. 解析并验签 JWT
 * 2. 校验 exp/nbf
 * 3. 加载用户并校验启用状态
 * 4. 校验 security_stamp（修改密码/KDF 后旧 token 失效）
 */
export async function authMiddleware(
  c: Context<AppEnv>,
  next: () => Promise<void>
): Promise<void> {
  const header = c.req.header("Authorization");
  if (!header || !header.startsWith("Bearer ")) {
    throw ApiError.unauthorized();
  }

  const token = header.slice("Bearer ".length).trim();
  if (token.length === 0) {
    throw ApiError.unauthorized();
  }

  let claims = await verifyAccessToken(token, c.env.JWT_SECRET);
  if (!claims && c.env.JWT_SECRET_PREVIOUS) {
    claims = await verifyAccessToken(token, c.env.JWT_SECRET_PREVIOUS);
  }
  if (!claims) {
    throw ApiError.unauthorized();
  }

  const user = await findUserById(getDb(c), claims.sub);
  if (!user || user.enabled !== 1) {
    throw ApiError.unauthorized();
  }
  if (typeof claims.sstamp !== "string" || claims.sstamp !== user.security_stamp) {
    throw ApiError.unauthorized();
  }

  c.set("user", {
    userId: user.uuid,
    deviceId: typeof claims.device === "string" ? claims.device : undefined,
    clientId: typeof claims.client_id === "string" ? claims.client_id : undefined,
  });
  c.set("userRecord", user);

  await next();
}
