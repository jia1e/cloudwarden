import type { Context } from "hono";
import type { AppEnv } from "../env";
import { randomBytes, verifyPasswordHash } from "../lib/crypto";
import { ApiError } from "../lib/errors";
import { signAccessToken } from "../lib/jwt";
import { base32Decode, base32Encode, verifyTotp } from "../lib/totp";
import { enforceRateLimit } from "../middleware/rate-limit";
import { getDb } from "../services/db";
import { ACCESS_TOKEN_TTL_SECONDS, createSession, randomToken } from "../services/sessions";
import {
  clearTwoFactorForUser,
  findEnabledTotpProvider,
  recoveryCodeMatches,
  signUserVerificationToken,
  verifyUserVerificationToken,
} from "../services/twofactor";
import { findUserByEmail, upsertDevice } from "../services/users";
import type { UserRecord } from "../types";

/**
 * TOTP 2FA 管理端点（protocol.md 第 7 节）。
 *
 * 除 `/two-factor/recover`（恢复码登录）外全部要求 Bearer 鉴权。
 */

const TOTP_ATYPE = 0;
const DEFAULT_DEVICE_TYPE = 14;

function asObject(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

async function readJsonObject(c: Context<AppEnv>): Promise<Record<string, unknown>> {
  let text: string;
  try {
    text = await c.req.text();
  } catch {
    throw ApiError.badRequest("Invalid JSON body");
  }
  if (text.trim().length === 0) {
    return {};
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw ApiError.badRequest("Invalid JSON body");
  }
  const obj = asObject(parsed);
  if (!obj) {
    throw ApiError.badRequest("Invalid JSON body");
  }
  return obj;
}

function pickString(obj: Record<string, unknown>, ...names: string[]): string | undefined {
  for (const name of names) {
    const value = obj[name];
    if (typeof value === "string" && value.length > 0) {
      return value;
    }
  }
  return undefined;
}

function pickNumber(obj: Record<string, unknown>, ...names: string[]): number | undefined {
  for (const name of names) {
    const value = obj[name];
    if (typeof value === "number" && Number.isFinite(value)) {
      return value;
    }
    if (typeof value === "string" && /^\d+$/u.test(value)) {
      return Number.parseInt(value, 10);
    }
  }
  return undefined;
}

function requireString(value: string | undefined, field: string): string {
  if (!value || value.trim().length === 0) {
    throw ApiError.badRequest(`${field} cannot be blank`);
  }
  return value;
}

/** 校验当前主密码哈希。 */
async function verifyMasterPassword(
  c: Context<AppEnv>,
  body: Record<string, unknown>
): Promise<void> {
  const user = c.get("userRecord");
  const clientHash = requireString(
    pickString(body, "masterPasswordHash", "master_password_hash"),
    "masterPasswordHash"
  );
  const valid = await verifyPasswordHash(clientHash, user.password_hash, c.env.PASSWORD_PEPPER);
  if (!valid) {
    throw ApiError.badRequest("Invalid password");
  }
}

function normalizeSecret(secret: string): string {
  return secret.replace(/[\s=]/gu, "").toUpperCase();
}

function buildUserDecryptionOptions(user: UserRecord): Record<string, unknown> {
  return {
    HasMasterPassword: true,
    MasterPasswordUnlock: {
      Kdf: {
        KdfType: user.client_kdf_type,
        Iterations: user.client_kdf_iter,
        Memory: user.client_kdf_memory,
        Parallelism: user.client_kdf_parallelism,
      },
      MasterKeyEncryptedUserKey: user.key,
      MasterKeyWrappedUserKey: user.key,
      Salt: user.email,
    },
    Object: "userDecryptionOptions",
  };
}

function buildTokenResponse(
  user: UserRecord,
  accessToken: string,
  refreshToken: string,
  scope: string
): Record<string, unknown> {
  return {
    access_token: accessToken,
    expires_in: ACCESS_TOKEN_TTL_SECONDS,
    token_type: "Bearer",
    refresh_token: refreshToken,
    PrivateKey: user.private_key,
    Key: user.key,
    Kdf: user.client_kdf_type,
    KdfIterations: user.client_kdf_iter,
    KdfMemory: user.client_kdf_memory,
    KdfParallelism: user.client_kdf_parallelism,
    ForcePasswordReset: false,
    MasterPasswordPolicy: null,
    ResetMasterPassword: false,
    scope,
    UserDecryptionOptions: buildUserDecryptionOptions(user),
  };
}

/** 恢复码登录：与密码登录相同的 token 结构。 */
async function issueRecoveryTokens(
  c: Context<AppEnv>,
  user: UserRecord,
  deviceId: string,
  clientId: string,
  scope: string
): Promise<{ accessToken: string; refreshToken: string }> {
  const now = Math.floor(Date.now() / 1000);
  const accessToken = await signAccessToken(
    {
      sub: user.uuid,
      iat: now,
      nbf: now,
      exp: now + ACCESS_TOKEN_TTL_SECONDS,
      client_id: clientId,
      device: deviceId,
      sstamp: user.security_stamp,
      name: user.name,
      email: user.email,
      email_verified: user.verified_at !== null,
      premium: true,
      scope,
      amr: ["Application"],
    },
    c.env.JWT_SECRET
  );
  const refreshToken = randomToken(32);
  await createSession(getDb(c), { userId: user.uuid, deviceId, refreshToken });
  return { accessToken, refreshToken };
}

// ---------------------------------------------------------------------------
// 端点
// ---------------------------------------------------------------------------

/** GET /api/two-factor */
export async function listTwoFactor(c: Context<AppEnv>): Promise<Response> {
  const user = c.get("userRecord");
  const { results } = await getDb(c)
    .prepare("SELECT atype, enabled FROM twofactor WHERE user_uuid = ? ORDER BY atype ASC")
    .bind(user.uuid)
    .all<{ atype: number; enabled: number }>();

  return c.json({
    data: results.map((row) => ({
      Type: row.atype,
      Enabled: row.enabled === 1,
      Object: "twoFactor",
    })),
    object: "list",
    continuationToken: null,
  });
}

/** POST /api/two-factor/get-authenticator */
export async function getAuthenticator(c: Context<AppEnv>): Promise<Response> {
  const body = await readJsonObject(c);
  await verifyMasterPassword(c, body);
  const user = c.get("userRecord");
  const db = getDb(c);

  const provider = await db
    .prepare("SELECT enabled, data FROM twofactor WHERE user_uuid = ? AND atype = ?")
    .bind(user.uuid, TOTP_ATYPE)
    .first<{ enabled: number; data: string }>();

  const enabled = provider?.enabled === 1;
  const key = provider?.data ?? base32Encode(randomBytes(20));
  const userVerificationToken = await signUserVerificationToken(
    c.env.JWT_SECRET,
    user.uuid,
    key,
    enabled
  );

  return c.json({ authenticator: { enabled, key }, userVerificationToken });
}

/** POST/PUT /api/two-factor/authenticator */
export async function updateAuthenticator(c: Context<AppEnv>): Promise<Response> {
  const body = await readJsonObject(c);
  const user = c.get("userRecord");
  const db = getDb(c);

  const key = normalizeSecret(requireString(pickString(body, "key"), "key"));
  const code = requireString(pickString(body, "token", "code"), "token");
  const userVerificationToken = requireString(
    pickString(body, "userVerificationToken", "user_verification_token"),
    "userVerificationToken"
  );

  let secretBytes: Uint8Array;
  try {
    secretBytes = base32Decode(key);
  } catch {
    throw ApiError.badRequest("Invalid authenticator key");
  }
  if (secretBytes.length !== 20) {
    throw ApiError.badRequest("Invalid authenticator key");
  }

  const provider = await db
    .prepare("SELECT enabled FROM twofactor WHERE user_uuid = ? AND atype = ?")
    .bind(user.uuid, TOTP_ATYPE)
    .first<{ enabled: number }>();
  const expectedEnabled = provider?.enabled === 1;

  const tokenValid = await verifyUserVerificationToken(
    c.env.JWT_SECRET,
    userVerificationToken,
    user.uuid,
    key,
    expectedEnabled
  );
  if (!tokenValid) {
    throw ApiError.badRequest("Invalid user verification token");
  }

  // 激活时的 TOTP 校验同样按用户维度限流（ADR-0005）。
  const limited = await enforceRateLimit(c, "2fa:user", user.uuid);
  if (limited) {
    return limited;
  }

  const verification = await verifyTotp(key, code, 0, Date.now());
  if (!verification.valid) {
    throw ApiError.badRequest("Invalid TOTP code");
  }

  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO twofactor (uuid, user_uuid, atype, enabled, data, last_used, created_at, updated_at)
       VALUES (?, ?, ?, 1, ?, ?, ?, ?)
       ON CONFLICT(user_uuid, atype) DO UPDATE SET
         enabled = 1,
         data = excluded.data,
         last_used = excluded.last_used,
         updated_at = excluded.updated_at`
    )
    .bind(
      crypto.randomUUID(),
      user.uuid,
      TOTP_ATYPE,
      key,
      verification.step,
      now,
      now
    )
    .run();

  // 激活时生成恢复码（若已存在则保留）。
  const recoverRow = await db
    .prepare("SELECT totp_recover FROM users WHERE uuid = ?")
    .bind(user.uuid)
    .first<{ totp_recover: string | null }>();
  if (!recoverRow?.totp_recover) {
    await db
      .prepare("UPDATE users SET totp_recover = ?, updated_at = ? WHERE uuid = ?")
      .bind(base32Encode(randomBytes(20)), now, user.uuid)
      .run();
  }

  return c.json({ authenticator: { enabled: true, key } });
}

/** POST/PUT /api/two-factor/disable */
export async function disableTwoFactor(c: Context<AppEnv>): Promise<Response> {
  const body = await readJsonObject(c);
  const user = c.get("userRecord");
  const db = getDb(c);

  const clientHash = pickString(body, "masterPasswordHash", "master_password_hash");
  const otp = pickString(body, "otp", "twoFactorToken", "two_factor_token");

  if (clientHash !== undefined) {
    const valid = await verifyPasswordHash(clientHash, user.password_hash, c.env.PASSWORD_PEPPER);
    if (!valid) {
      throw ApiError.badRequest("Invalid password");
    }
  } else if (otp !== undefined) {
    const provider = await findEnabledTotpProvider(db, user.uuid);
    if (!provider) {
      throw ApiError.badRequest("Two factor is not enabled");
    }
    const limited = await enforceRateLimit(c, "2fa:user", user.uuid);
    if (limited) {
      return limited;
    }
    const verification = await verifyTotp(provider.data, otp, 0, Date.now());
    if (!verification.valid) {
      throw ApiError.badRequest("Invalid TOTP code");
    }
  } else {
    throw ApiError.badRequest("masterPasswordHash or otp is required");
  }

  await clearTwoFactorForUser(db, user.uuid);
  return c.json({});
}

/** POST /api/two-factor/get-recover */
export async function getRecoverCode(c: Context<AppEnv>): Promise<Response> {
  const body = await readJsonObject(c);
  await verifyMasterPassword(c, body);
  const user = c.get("userRecord");
  const db = getDb(c);

  const provider = await findEnabledTotpProvider(db, user.uuid);
  if (!provider) {
    throw ApiError.badRequest("Two factor is not enabled");
  }

  let code = user.totp_recover;
  if (!code) {
    code = base32Encode(randomBytes(20));
    await db
      .prepare("UPDATE users SET totp_recover = ?, updated_at = ? WHERE uuid = ?")
      .bind(code, new Date().toISOString(), user.uuid)
      .run();
  }

  return c.json({ code, object: "twoFactorRecover" });
}

/** POST /api/two-factor/recover（公开端点，使用恢复码登录）。 */
export async function recoverAccount(c: Context<AppEnv>): Promise<Response> {
  const body = await readJsonObject(c);
  const email = requireString(pickString(body, "email"), "email");
  const recoveryCode = requireString(
    pickString(body, "recoveryCode", "recovery_code"),
    "recoveryCode"
  );

  const db = getDb(c);
  const user = await findUserByEmail(db, email);
  if (!user) {
    throw ApiError.badRequest("Invalid recovery code");
  }

  // 恢复码同样按用户维度限流，避免暴力猜测。
  const limited = await enforceRateLimit(c, "2fa:user", user.uuid);
  if (limited) {
    return limited;
  }

  const valid = await recoveryCodeMatches(user.totp_recover, recoveryCode);
  if (!valid) {
    throw ApiError.badRequest("Invalid recovery code");
  }

  await clearTwoFactorForUser(db, user.uuid);

  const deviceIdentifier =
    pickString(body, "deviceIdentifier", "device_identifier") ?? `recovery-${crypto.randomUUID()}`;
  const deviceName = pickString(body, "deviceName", "device_name") ?? "recovery";
  const deviceType = pickNumber(body, "deviceType", "device_type") ?? DEFAULT_DEVICE_TYPE;
  const device = await upsertDevice(db, {
    uuid: deviceIdentifier,
    userUuid: user.uuid,
    name: deviceName,
    atype: deviceType,
  }).catch(() => {
    throw ApiError.badRequest("Invalid device");
  });

  const scope = pickString(body, "scope") ?? "api offline_access";
  const clientId = pickString(body, "client_id", "clientId") ?? "cli";
  const { accessToken, refreshToken } = await issueRecoveryTokens(
    c,
    user,
    device.uuid,
    clientId,
    scope
  );

  return c.json(buildTokenResponse(user, accessToken, refreshToken, scope));
}
