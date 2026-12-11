import { base64UrlToUtf8, fromBase64Url, toBase64Url, utf8ToBase64Url } from "./base64";
import { constantTimeEqual, hmacSha256 } from "./crypto";

/** access token 的 JWT claims。客户端会解码 sub/name/email/client_id。 */
export interface AccessTokenInput {
  sub: string;
  iat: number;
  nbf: number;
  exp: number;
  client_id?: string;
  device?: string;
  devicetype?: string;
  sstamp?: string;
  name?: string;
  email?: string;
  email_verified?: boolean;
  premium?: boolean;
  scope?: string;
  amr?: string[];
  [key: string]: unknown;
}

export interface AccessTokenClaims extends AccessTokenInput {
  iss: string;
}


interface JwtHeader {
  alg: string;
  typ: string;
}

const DEFAULT_TOKEN_ISSUER = "cloudwarden|login";
const CLOCK_SKEW_SECONDS = 5;

function decodeJson<T>(segment: string): T | null {
  try {
    return JSON.parse(base64UrlToUtf8(segment)) as T;
  } catch {
    return null;
  }
}

/** 签发 HS256 access token。 */
export async function signAccessToken(
  claims: AccessTokenInput,
  secret: string,
  issuer: string = DEFAULT_TOKEN_ISSUER
): Promise<string> {
  const header: JwtHeader = { alg: "HS256", typ: "JWT" };
  const payload: AccessTokenClaims = {
    ...claims,
    iss: issuer,
    jti: typeof claims.jti === "string" ? claims.jti : crypto.randomUUID(),
  };
  const encodedHeader = utf8ToBase64Url(JSON.stringify(header));
  const encodedPayload = utf8ToBase64Url(JSON.stringify(payload));
  const signature = await hmacSha256(secret, `${encodedHeader}.${encodedPayload}`);
  return `${encodedHeader}.${encodedPayload}.${toBase64Url(signature)}`;
}

/**
 * 校验 HS256 access token。
 *
 * @param now 当前 Unix 秒；测试可注入固定时间。
 */
export async function verifyAccessToken(
  token: string,
  secret: string,
  now: number = Math.floor(Date.now() / 1000),
  expectedIssuer?: string
): Promise<AccessTokenClaims | null> {
  const parts = token.split(".");
  const [headerPart, payloadPart, signaturePart] = parts;
  if (parts.length !== 3 || !headerPart || !payloadPart || !signaturePart) {
    return null;
  }

  const header = decodeJson<JwtHeader>(headerPart);
  if (!header || header.alg !== "HS256") {
    return null;
  }

  const expected = await hmacSha256(secret, `${headerPart}.${payloadPart}`);
  const provided = fromBase64Url(signaturePart);
  if (!constantTimeEqual(expected, provided)) {
    return null;
  }

  const claims = decodeJson<AccessTokenClaims>(payloadPart);
  if (!claims || typeof claims.sub !== "string" || claims.sub.length === 0) {
    return null;
  }
  if (typeof claims.exp !== "number" || claims.exp + CLOCK_SKEW_SECONDS <= now) {
    return null;
  }
  if (typeof claims.nbf === "number" && claims.nbf > now + CLOCK_SKEW_SECONDS) {
    return null;
  }
  // 同一 JWT_SECRET 会签发 access / register / send 等不同用途的令牌，
  // 必须按用途校验 issuer，避免跨用途令牌被误当作 Bearer 凭据。
  if (expectedIssuer !== undefined && claims.iss !== expectedIssuer) {
    return null;
  }

  return claims;
}
