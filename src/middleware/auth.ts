import type { Context } from "hono";
import type { AppEnv } from "../env";
import { constantTimeEqual } from "../lib/crypto";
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
const encoder = new TextEncoder();

/** RFC 6750 的 scheme 不区分大小写；比较仍需常量时间。 */
function bearerToken(header: string | undefined): string | null {
  if (!header) {
    return null;
  }
  const match = /^Bearer\s+(\S.*)$/iu.exec(header.trim());
  if (!match) {
    return null;
  }
  const token = match[1]!.trim();
  return token.length > 0 ? token : null;
}

function secureEqualString(a: string, b: string): boolean {
  return constantTimeEqual(encoder.encode(a), encoder.encode(b));
}

export async function authMiddleware(
  c: Context<AppEnv>,
  next: () => Promise<void>
): Promise<void> {
  const token = bearerToken(c.req.header("Authorization"));
  if (!token) {
    throw ApiError.unauthorized();
  }

  const issuer = `${new URL(c.req.url).origin}|login`;
  let claims = await verifyAccessToken(token, c.env.JWT_SECRET, undefined, issuer);
  if (!claims && c.env.JWT_SECRET_PREVIOUS) {
    claims = await verifyAccessToken(
      token,
      c.env.JWT_SECRET_PREVIOUS,
      undefined,
      issuer
    );
  }
  if (!claims) {
    throw ApiError.unauthorized();
  }

  const user = await findUserById(getDb(c), claims.sub);
  if (!user || user.enabled !== 1) {
    throw ApiError.unauthorized();
  }
  if (typeof claims.sstamp !== "string" || !secureEqualString(claims.sstamp, user.security_stamp)) {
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
