import type { Context } from "hono";
import type { AppEnv } from "../env";
import { base64UrlToUtf8, fromBase64Url, toBase64Url, utf8ToBase64Url } from "../lib/base64";
import { constantTimeEqual, hmacSha256 } from "../lib/crypto";
import { verifyTotp } from "../lib/totp";
import type { DeviceRecord, TokenRequest, TwoFactorRecord, UserRecord } from "../types";
import { rateLimitConfig } from "../lib/config";
import { consumeRateLimitBucket } from "./rate-limit";

/**
 * TOTP 2FA 服务层：登录挑战、provider 查询、恢复码与短时验证 token。
 *
 * 说明：`userVerificationToken` 使用独立 HMAC 格式（`uvt1.<payload>.<sig>`），
 * 不是 JWT，因此无法通过 Bearer 鉴权中间件。
 */

export const TOTP_PROVIDER = 0;
export const REMEMBER_PROVIDER = 5;
export const RECOVERY_PROVIDER = 8;

const TOTP_ATYPE = 0;
const UVT_TTL_SECONDS = 300;
const UVT_CONTEXT = "cloudwarden:2fa-uvt:";
const UVT_VERSION = "uvt1";
const encoder = new TextEncoder();

export type TwoFactorCheckResult =
  | { status: "ok" }
  | { status: "challenge"; challenge: TwoFactorChallenge }
  | { status: "invalid"; message: string; retryAfterSeconds?: number };

export interface TwoFactorChallenge {
  providers: number[];
  providers2: Record<string, unknown>;
}

function buildChallenge(hasRemember = false): TwoFactorCheckResult {
  const providers = hasRemember
    ? [TOTP_PROVIDER, REMEMBER_PROVIDER, RECOVERY_PROVIDER]
    : [TOTP_PROVIDER, RECOVERY_PROVIDER];
  const providers2: Record<string, unknown> = {};
  for (const provider of providers) {
    providers2[String(provider)] = null;
  }
  return {
    status: "challenge",
    challenge: { providers, providers2 },
  };
}

/** 查询用户已启用的 TOTP provider（atype=0）。 */
export async function findEnabledTotpProvider(
  db: D1Database,
  userId: string
): Promise<TwoFactorRecord | null> {
  return await db
    .prepare(
      `SELECT uuid, user_uuid, atype, enabled, data, last_used, created_at, updated_at
         FROM twofactor
        WHERE user_uuid = ? AND atype = ? AND enabled = 1`
    )
    .bind(userId, TOTP_ATYPE)
    .first<TwoFactorRecord>();
}

/** profile / sync 里的 TwoFactorEnabled。 */
export async function isTwoFactorEnabled(db: D1Database, userId: string): Promise<boolean> {
  return (await findEnabledTotpProvider(db, userId)) !== null;
}

/** 关闭 2FA：删除 provider、清空恢复码与设备 remember 标记。 */
export async function clearTwoFactorForUser(db: D1Database, userId: string): Promise<void> {
  const now = new Date().toISOString();
  await db.batch([
    db.prepare("DELETE FROM twofactor WHERE user_uuid = ?").bind(userId),
    db.prepare("UPDATE users SET totp_recover = NULL, updated_at = ? WHERE uuid = ?").bind(now, userId),
    db.prepare("UPDATE devices SET twofactor_remember = NULL WHERE user_uuid = ?").bind(userId),
  ]);
}

/** 恢复码规范化：忽略空白/短横线并统一大写。 */
export function normalizeRecoveryCode(code: string): string {
  return code.replace(/[\s-]/gu, "").toUpperCase();
}

/** 常量时间比较恢复码；未设置恢复码一律失败。 */
export async function recoveryCodeMatches(
  stored: string | null,
  provided: string
): Promise<boolean> {
  if (!stored) {
    return false;
  }
  return constantTimeEqual(
    encoder.encode(normalizeRecoveryCode(stored)),
    encoder.encode(normalizeRecoveryCode(provided))
  );
}

function toEpochSeconds(now: number): number {
  return Math.floor(now / 1000);
}

/**
 * 签发 5 分钟有效的 userVerificationToken，绑定 user + key + enabled。
 *
 * 仅供 `two-factor/authenticator` 激活使用；不能作为 Bearer token。
 */
export async function signUserVerificationToken(
  secret: string,
  userId: string,
  key: string,
  enabled: boolean,
  now: number = Date.now()
): Promise<string> {
  const expiresAt = toEpochSeconds(now) + UVT_TTL_SECONDS;
  const payload = utf8ToBase64Url(`${userId}|${key}|${enabled ? 1 : 0}|${expiresAt}`);
  const signature = await hmacSha256(secret, `${UVT_CONTEXT}${payload}`);
  return `${UVT_VERSION}.${payload}.${toBase64Url(signature)}`;
}

/** 校验 userVerificationToken 的签名、有效期与绑定字段。 */
export async function verifyUserVerificationToken(
  secret: string,
  token: string,
  userId: string,
  key: string,
  enabled: boolean,
  now: number = Date.now()
): Promise<boolean> {
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== UVT_VERSION) {
    return false;
  }
  const payloadPart = parts[1];
  const signaturePart = parts[2];
  if (!payloadPart || !signaturePart) {
    return false;
  }

  let payload: string;
  try {
    payload = base64UrlToUtf8(payloadPart);
  } catch {
    return false;
  }

  const fields = payload.split("|");
  if (fields.length !== 4) {
    return false;
  }
  const [tokenUser, tokenKey, tokenEnabled, expiresAtRaw] = fields;
  if (tokenUser !== userId || tokenKey !== key || tokenEnabled !== (enabled ? "1" : "0")) {
    return false;
  }

  const expiresAt = Number(expiresAtRaw);
  if (!Number.isInteger(expiresAt) || expiresAt < toEpochSeconds(now)) {
    return false;
  }

  const expected = await hmacSha256(secret, `${UVT_CONTEXT}${payloadPart}`);
  let provided: Uint8Array;
  try {
    provided = fromBase64Url(signaturePart);
  } catch {
    return false;
  }
  return constantTimeEqual(expected, provided);
}

/**
 * 登录时检查 2FA。
 *
 * - 无启用 provider → 直接通过。
 * - 未提供验证码 → 返回 TOTP 挑战（不消耗 2FA 限流）。
 * - provider=0 + token → 校验 TOTP（last_used 严格递增，防重放）。
 * - provider=8 + token → 校验恢复码，成功后清除 2FA。
 * - 校验失败按用户维度限流（10 次/5 分钟）。
 */
export async function checkTwoFactorForLogin(
  _c: Context<AppEnv>,
  db: D1Database,
  user: UserRecord,
  request: TokenRequest,
  device: DeviceRecord | null = null
): Promise<TwoFactorCheckResult> {
  const provider = await findEnabledTotpProvider(db, user.uuid);
  if (!provider) {
    return { status: "ok" };
  }

  const token = request.twoFactorToken;
  const providerType = request.twoFactorProvider;
  const rateLimitPolicy = rateLimitConfig(_c.env, "2fa:user");
  const hasRemember = Boolean(device?.twofactor_remember);

  if (providerType === REMEMBER_PROVIDER) {
    if (!token) {
      return buildChallenge(hasRemember);
    }
    if (
      device?.twofactor_remember &&
      constantTimeEqual(encoder.encode(token), encoder.encode(device.twofactor_remember))
    ) {
      device.twofactor_remember = null;
      await db
        .prepare("UPDATE devices SET twofactor_remember = NULL, updated_at = ? WHERE uuid = ? AND user_uuid = ?")
        .bind(new Date().toISOString(), device.uuid, user.uuid)
        .run();
      return { status: "ok" };
    }
    return { status: "invalid", message: "Invalid remember token" };
  }

  if (providerType === RECOVERY_PROVIDER) {
    if (!token) {
      return buildChallenge(hasRemember);
    }
    const limit = await consumeRateLimitBucket(db, "2fa:user", user.uuid, Date.now(), rateLimitPolicy);
    if (!limit.allowed) {
      return {
        status: "invalid",
        message: "Too many requests",
        retryAfterSeconds: limit.retryAfterSeconds,
      };
    }
    if (await recoveryCodeMatches(user.totp_recover, token)) {
      await clearTwoFactorForUser(db, user.uuid);
      return { status: "ok" };
    }
    return { status: "invalid", message: "Invalid recovery code" };
  }

  if (providerType === TOTP_PROVIDER && token) {
    const limit = await consumeRateLimitBucket(db, "2fa:user", user.uuid, Date.now(), rateLimitPolicy);
    if (!limit.allowed) {
      return {
        status: "invalid",
        message: "Too many requests",
        retryAfterSeconds: limit.retryAfterSeconds,
      };
    }

    const verification = await verifyTotp(provider.data, token, provider.last_used, Date.now());
    if (!verification.valid) {
      return { status: "invalid", message: "Invalid TOTP code" };
    }

    // 条件更新确保并发请求不能复用同一个时间步。
    const updated = await db
      .prepare(
        "UPDATE twofactor SET last_used = ?, updated_at = ? WHERE uuid = ? AND last_used < ?"
      )
      .bind(verification.step, new Date().toISOString(), provider.uuid, verification.step)
      .run();
    if (updated.meta.changes === 0) {
      return { status: "invalid", message: "Invalid TOTP code" };
    }
    return { status: "ok" };
  }

  return buildChallenge(hasRemember);
}


/** 生成并保存 remember token；仅设备维度保存。 */
export async function issueRememberToken(
  db: D1Database,
  userUuid: string,
  device: DeviceRecord
): Promise<string> {
  const token = crypto.randomUUID().replace(/-/gu, "") + crypto.randomUUID().replace(/-/gu, "");
  await db
    .prepare("UPDATE devices SET twofactor_remember = ?, updated_at = ? WHERE uuid = ? AND user_uuid = ?")
    .bind(token, new Date().toISOString(), device.uuid, userUuid)
    .run();
  return token;
}

/** 记录未完成 2FA 的登录；成功后清除。 */
export async function recordTwoFactorIncomplete(
  db: D1Database,
  userUuid: string,
  device: DeviceRecord,
  ip: string
): Promise<void> {
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO twofactor_incomplete
        (user_uuid, device_uuid, device_name, login_time, ip_address)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(user_uuid, device_uuid) DO UPDATE SET
         device_name = excluded.device_name,
         login_time = excluded.login_time,
         ip_address = excluded.ip_address`
    )
    .bind(userUuid, device.uuid, device.name, now, ip)
    .run();
}

export async function clearTwoFactorIncomplete(
  db: D1Database,
  userUuid: string,
  deviceUuid: string
): Promise<void> {
  await db
    .prepare("DELETE FROM twofactor_incomplete WHERE user_uuid = ? AND device_uuid = ?")
    .bind(userUuid, deviceUuid)
    .run();
}
