import type { Context } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { formatDateRequired } from "../lib/dates";
import { ApiError } from "../lib/errors";
import { constantTimeEqual, fromHex, hashPasswordForStorage, sha256Hex } from "../lib/crypto";
import { parseJson } from "../lib/validation";
import { deleteUserAccount } from "../services/account-deletion";
import { isMailEnabled, sendEmailChangeVerificationEmail } from "../services/email";
import { signAccessToken, verifyAccessToken } from "../lib/jwt";
import { getClientIp } from "../middleware/rate-limit";
import { consumeRateLimit } from "../services/rate-limit";
import { sendDeleteRecoverMail, sendEmailVerificationMail } from "../services/mail";
import { getDb } from "../services/db";
import { verifyPasswordWithRotation } from "../services/password-rotation";
import { revokeAllSessions } from "../services/sessions";
import {
  findSignatureKeyPair,
  findUserByEmail,
  findUserById,
  normalizeEmail,
  toProfileJson,
} from "../services/users";

const avatarSchema = z.object({
  avatarColor: z.string().length(7).regex(/^#[0-9a-fA-F]{6}$/u),
});

const secretSchema = z
  .object({
    masterPasswordHash: z.string().min(1).optional(),
    otp: z.string().min(1).optional(),
  })
  .passthrough();

async function verifySecret(c: Context<AppEnv>, body: unknown): Promise<void> {
  const user = c.get("userRecord");
  const parsed = secretSchema.parse(body);
  if (parsed.masterPasswordHash) {
    const valid = await verifyPasswordWithRotation(c, user, parsed.masterPasswordHash);
    if (!valid) {
      throw ApiError.badRequest("Invalid password");
    }
    return;
  }
  if (parsed.otp) {
    // P2 只实现密码校验；OTP 保护操作留待 2FA 扩展端点。
    throw ApiError.badRequest("OTP verification is not supported yet");
  }
  throw ApiError.badRequest("masterPasswordHash cannot be blank");
}

export async function updateAvatar(c: Context<AppEnv>): Promise<Response> {
  const body = await parseJson(c, avatarSchema);
  const user = c.get("userRecord");
  const db = getDb(c);
  await db
    .prepare("UPDATE users SET avatar_color = ?, updated_at = ? WHERE uuid = ?")
    .bind(body.avatarColor, new Date().toISOString(), user.uuid)
    .run();
  const updated = { ...user, avatar_color: body.avatarColor };
  const signatureKeyPair = await findSignatureKeyPair(db, user.uuid);
  return c.json(toProfileJson(updated, false, signatureKeyPair));
}

export async function getApiKey(c: Context<AppEnv>): Promise<Response> {
  const body = await parseJson(c, secretSchema);
  await verifySecret(c, body);
  const user = c.get("userRecord");
  const db = getDb(c);
  const apiKey = user.api_key ?? crypto.randomUUID().replace(/-/gu, "");
  if (!user.api_key) {
    await db
      .prepare("UPDATE users SET api_key = ?, updated_at = ? WHERE uuid = ?")
      .bind(apiKey, new Date().toISOString(), user.uuid)
      .run();
  }
  return c.json({
    apiKey,
    revisionDate: formatDateRequired(new Date().toISOString()),
    object: "apiKey",
  });
}

export async function rotateApiKey(c: Context<AppEnv>): Promise<Response> {
  const body = await parseJson(c, secretSchema);
  await verifySecret(c, body);
  const user = c.get("userRecord");
  const db = getDb(c);
  const apiKey = crypto.randomUUID().replace(/-/gu, "");
  const now = new Date().toISOString();
  await db
    .prepare("UPDATE users SET api_key = ?, updated_at = ? WHERE uuid = ?")
    .bind(apiKey, now, user.uuid)
    .run();
  return c.json({ apiKey, revisionDate: formatDateRequired(now), object: "apiKey" });
}

export async function deleteAccount(c: Context<AppEnv>): Promise<Response> {
  const body = await parseJson(c, secretSchema);
  await verifySecret(c, body);
  const user = c.get("userRecord");

  // R2 清理失败会中止删除，避免账户消失后留下无法定位的 orphan。
  await deleteUserAccount(getDb(c), c.env.ATTACHMENTS, user.uuid);
  return c.json({});
}

function randomSixDigitCode(): string {
  const value = crypto.getRandomValues(new Uint32Array(1))[0] ?? 0;
  return String(value % 1_000_000).padStart(6, "0");
}

async function hashEmailCode(pepper: string, userId: string, code: string): Promise<string> {
  return await sha256Hex(`${pepper}:${userId}:${code}`);
}

const emailTokenSchema = z
  .object({
    masterPasswordHash: z.string().min(1),
    newEmail: z.string().min(1),
  })
  .passthrough();

const changeEmailSchema = z
  .object({
    masterPasswordHash: z.string().min(1),
    newEmail: z.string().min(1),
    newMasterPasswordHash: z.string().min(1),
    key: z.string().min(1),
    token: z.string().min(1),
  })
  .passthrough();

export async function emailToken(c: Context<AppEnv>): Promise<Response> {
  const body = await parseJson(c, emailTokenSchema);
  if (!isMailEnabled(c.env)) {
    throw ApiError.badRequest("Email is not configured on this server");
  }
  const user = c.get("userRecord");
  if (!(await verifyPasswordWithRotation(c, user, body.masterPasswordHash))) {
    throw ApiError.badRequest("Invalid password");
  }

  const newEmail = normalizeEmail(body.newEmail);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(newEmail)) {
    throw ApiError.badRequest("Invalid email address");
  }
  if (newEmail === user.email.toLowerCase()) {
    throw ApiError.badRequest("New email must be different from the current email");
  }
  if (await findUserByEmail(getDb(c), newEmail)) {
    throw ApiError.badRequest("Email already in use");
  }

  const code = randomSixDigitCode();
  const tokenHash = await hashEmailCode(c.env.PASSWORD_PEPPER, user.uuid, code);
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
  await getDb(c)
    .prepare(
      `UPDATE users
          SET email_new = ?, email_new_token = ?, email_new_expires_at = ?,
              email_new_attempts = 0, updated_at = ?
        WHERE uuid = ?`
    )
    .bind(newEmail, tokenHash, expiresAt, new Date().toISOString(), user.uuid)
    .run();

  await sendEmailChangeVerificationEmail(c.env, newEmail, code);
  return c.body(null, 204);
}

export async function changeEmail(c: Context<AppEnv>): Promise<Response> {
  const body = await parseJson(c, changeEmailSchema);
  const user = c.get("userRecord");
  if (!(await verifyPasswordWithRotation(c, user, body.masterPasswordHash))) {
    throw ApiError.badRequest("Invalid password");
  }

  const newEmail = normalizeEmail(body.newEmail);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(newEmail)) {
    throw ApiError.badRequest("Invalid email address");
  }
  if (!user.email_new || !user.email_new_token || !user.email_new_expires_at) {
    throw ApiError.badRequest("No email change pending");
  }
  if (normalizeEmail(user.email_new) !== newEmail) {
    throw ApiError.badRequest("Email change mismatch");
  }
  if (Date.parse(user.email_new_expires_at) <= Date.now()) {
    throw ApiError.badRequest("Verification code expired");
  }
  if ((user.email_new_attempts ?? 0) >= 5) {
    throw ApiError.badRequest("Too many verification attempts");
  }
  if (await findUserByEmail(getDb(c), newEmail)) {
    throw ApiError.badRequest("Email already in use");
  }

  const attemptHash = await hashEmailCode(c.env.PASSWORD_PEPPER, user.uuid, body.token.trim());
  if (!constantTimeEqual(fromHex(user.email_new_token), fromHex(attemptHash))) {
    await getDb(c)
      .prepare("UPDATE users SET email_new_attempts = email_new_attempts + 1 WHERE uuid = ?")
      .bind(user.uuid)
      .run();
    throw ApiError.badRequest("Invalid verification code");
  }

  const passwordHash = await hashPasswordForStorage(body.newMasterPasswordHash, c.env.PASSWORD_PEPPER);
  const securityStamp = crypto.randomUUID();
  const now = new Date().toISOString();
  const db = getDb(c);
  await db
    .prepare(
      `UPDATE users
          SET email = ?, password_hash = ?, key = ?, verified_at = ?,
              email_new = NULL, email_new_token = NULL,
              email_new_expires_at = NULL, email_new_attempts = 0,
              security_stamp = ?, updated_at = ?
        WHERE uuid = ?`
    )
    .bind(newEmail, passwordHash, body.key, now, securityStamp, now, user.uuid)
    .run();
  await revokeAllSessions(db, user.uuid);
  return c.body(null, 204);
}

/** 账号操作邮件 token 的有效期：30 分钟。 */
const ACCOUNT_ACTION_TOKEN_TTL_SECONDS = 30 * 60;

const accountTokenSchema = z
  .object({ userId: z.string().min(1), token: z.string().min(1) })
  .passthrough();

const deleteRecoverSchema = z
  .object({ email: z.string().min(1) })
  .passthrough();

function accountActionIssuer(c: Context<AppEnv>, purpose: string): string {
  return `${new URL(c.req.url).origin}|${purpose}`;
}

/** 签发仅用于账号邮件操作的短时 JWT（与 access/send/register 的 issuer 区分）。 */
async function issueAccountActionToken(
  c: Context<AppEnv>,
  user: { uuid: string; email: string },
  purpose: "verify-email" | "delete-recover"
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return await signAccessToken(
    {
      sub: user.uuid,
      iat: now,
      nbf: now,
      exp: now + ACCOUNT_ACTION_TOKEN_TTL_SECONDS,
      purpose,
      email: user.email,
    },
    c.env.JWT_SECRET,
    accountActionIssuer(c, purpose)
  );
}

function tooManyRequests(retryAfterSeconds: number): Response {
  return Response.json(new ApiError(429, "Too many requests").body, {
    status: 429,
    headers: { "Retry-After": String(retryAfterSeconds) },
  });
}

/**
 * `POST /api/accounts/verify-email`（已登录）：给当前邮箱发送验证链接。
 * 已验证账号直接返回 204，避免重复发信。
 */
export async function verifyEmail(c: Context<AppEnv>): Promise<Response> {
  if (!isMailEnabled(c.env)) {
    throw ApiError.badRequest("Email is not configured on this server");
  }
  const user = c.get("userRecord");
  if (user.verified_at !== null) {
    return c.body(null, 204);
  }

  const decision = await consumeRateLimit(
    getDb(c),
    `verify-email:user:${user.uuid}`,
    5,
    900
  );
  if (!decision.allowed) {
    return tooManyRequests(decision.retryAfterSeconds);
  }

  const token = await issueAccountActionToken(c, user, "verify-email");
  await sendEmailVerificationMail(
    c.env,
    new URL(c.req.url).origin,
    user.email,
    user.uuid,
    token
  );
  return c.body(null, 204);
}

/** `POST /api/accounts/verify-email-token`（匿名）：消费链接中的 token，置 verified_at。 */
export async function verifyEmailToken(c: Context<AppEnv>): Promise<Response> {
  const body = await parseJson(c, accountTokenSchema);
  const claims = await verifyAccessToken(
    body.token,
    c.env.JWT_SECRET,
    undefined,
    accountActionIssuer(c, "verify-email")
  );
  if (
    !claims ||
    claims.sub !== body.userId ||
    claims.purpose !== "verify-email" ||
    typeof claims.email !== "string"
  ) {
    throw ApiError.badRequest("Invalid verification token");
  }

  const db = getDb(c);
  const user = await findUserById(db, body.userId);
  if (!user || normalizeEmail(claims.email) !== user.email) {
    throw ApiError.badRequest("Invalid verification token");
  }

  const now = new Date().toISOString();
  await db
    .prepare("UPDATE users SET verified_at = ?, updated_at = ? WHERE uuid = ? AND verified_at IS NULL")
    .bind(now, now, user.uuid)
    .run();
  return c.body(null, 204);
}

/**
 * `POST /api/accounts/delete-recover`（匿名）：向账号邮箱发送删号确认链接。
 *
 * 为避免邮箱枚举：无论邮箱是否存在都返回 204；账号不存在时不发信。
 * 投递失败也只记录日志，不改变响应。
 */
export async function deleteRecover(c: Context<AppEnv>): Promise<Response> {
  if (!isMailEnabled(c.env)) {
    throw ApiError.badRequest("Email is not configured on this server; contact the administrator");
  }
  const body = await parseJson(c, deleteRecoverSchema);
  const db = getDb(c);
  const email = normalizeEmail(body.email);

  const ipDecision = await consumeRateLimit(
    db,
    `delete-recover:ip:${getClientIp(c)}`,
    5,
    900
  );
  if (!ipDecision.allowed) {
    return tooManyRequests(ipDecision.retryAfterSeconds);
  }

  const user = await findUserByEmail(db, email);
  if (user) {
    const emailDecision = await consumeRateLimit(
      db,
      `delete-recover:email:${email}`,
      3,
      900
    );
    if (emailDecision.allowed) {
      const token = await issueAccountActionToken(c, user, "delete-recover");
      await sendDeleteRecoverMail(
        c.env,
        new URL(c.req.url).origin,
        user.email,
        user.uuid,
        token
      ).catch((error: unknown) => {
        // 不把投递失败返回给调用方，否则可据状态码判断邮箱是否注册。
        console.error("[cloudwarden] delete-recover mail failed", {
          name: error instanceof Error ? error.name : "unknown",
        });
      });
    }
  }

  return c.body(null, 204);
}

/**
 * `POST /api/accounts/delete-recover-token`（匿名）：凭邮件 token 删除账号。
 * token 绑定 userId 与邮箱，且 issuer/purpose 必须匹配。
 */
export async function deleteRecoverToken(c: Context<AppEnv>): Promise<Response> {
  const body = await parseJson(c, accountTokenSchema);
  const db = getDb(c);

  const decision = await consumeRateLimit(
    db,
    `delete-recover-token:ip:${getClientIp(c)}`,
    10,
    900
  );
  if (!decision.allowed) {
    return tooManyRequests(decision.retryAfterSeconds);
  }

  const claims = await verifyAccessToken(
    body.token,
    c.env.JWT_SECRET,
    undefined,
    accountActionIssuer(c, "delete-recover")
  );
  if (
    !claims ||
    claims.sub !== body.userId ||
    claims.purpose !== "delete-recover" ||
    typeof claims.email !== "string"
  ) {
    throw ApiError.badRequest("Invalid recovery token");
  }

  const user = await findUserById(db, body.userId);
  if (!user || normalizeEmail(claims.email) !== user.email) {
    throw ApiError.badRequest("Invalid recovery token");
  }

  await deleteUserAccount(db, c.env.ATTACHMENTS, user.uuid);
  return c.body(null, 204);
}
