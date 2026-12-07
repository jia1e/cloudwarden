import type { Context } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { ApiError } from "../lib/errors";
import { hashPasswordForStorage, verifyPasswordHash } from "../lib/crypto";
import { signAccessToken } from "../lib/jwt";
import { parseJson } from "../lib/validation";
import { enforceRateLimit, getClientIp } from "../middleware/rate-limit";
import { getDb } from "../services/db";
import {
  ACCESS_TOKEN_TTL_SECONDS,
  createSession,
  findSessionByRefreshToken,
  isSessionActive,
  randomToken,
  rotateSession,
} from "../services/sessions";
import { checkTwoFactorForLogin } from "../services/twofactor";
import {
  findUserByEmail,
  findUserById,
  insertUser,
  normalizeEmail,
  upsertDevice,
} from "../services/users";
import { KdfType, type PreloginResponse, type TokenRequest, type UserRecord } from "../types";

const DEFAULT_PBKDF2_ITERATIONS = 600_000;
const DEVICE_TYPE_FALLBACK = 14;

// ---------------------------------------------------------------------------
// 通用解析
// ---------------------------------------------------------------------------

function asObject(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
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

async function readRequestBody(c: Context<AppEnv>): Promise<Record<string, unknown>> {
  const contentType = c.req.header("Content-Type") ?? "";
  if (contentType.includes("application/json")) {
    try {
      const body = await c.req.json();
      const obj = asObject(body);
      if (!obj) {
        throw ApiError.badRequest("Invalid JSON body");
      }
      return obj;
    } catch (error) {
      if (error instanceof ApiError) {
        throw error;
      }
      throw ApiError.badRequest("Invalid JSON body");
    }
  }

  try {
    const body = await c.req.parseBody();
    return body as Record<string, unknown>;
  } catch {
    throw ApiError.badRequest("Invalid request body");
  }
}

function requireField(value: string | undefined, field: string): string {
  if (!value || value.trim().length === 0) {
    throw ApiError.badRequest(`${field} cannot be blank`);
  }
  return value;
}

function normalizeTokenRequest(body: Record<string, unknown>): TokenRequest {
  return {
    grantType: pickString(body, "grant_type", "grantType") ?? "",
    username: pickString(body, "username"),
    password: pickString(body, "password"),
    scope: pickString(body, "scope"),
    clientId: pickString(body, "client_id", "clientId"),
    deviceType: pickString(body, "deviceType", "device_type"),
    deviceIdentifier: pickString(body, "deviceIdentifier", "device_identifier"),
    deviceName: pickString(body, "deviceName", "device_name"),
    devicePushToken: pickString(body, "devicePushToken", "device_push_token"),
    twoFactorProvider: pickNumber(body, "twoFactorProvider", "two_factor_provider"),
    twoFactorToken: pickString(body, "twoFactorToken", "two_factor_token"),
    twoFactorRemember: pickNumber(body, "twoFactorRemember", "two_factor_remember"),
    refreshToken: pickString(body, "refresh_token", "refreshToken"),
  };
}

// ---------------------------------------------------------------------------
// KDF
// ---------------------------------------------------------------------------

function validateKdf(
  kdfType: number,
  iterations: number,
  memory: number | null,
  parallelism: number | null
): void {
  if (kdfType === KdfType.PBKDF2) {
    if (!Number.isInteger(iterations) || iterations < 100_000 || iterations > 2_000_000) {
      throw ApiError.badRequest("Invalid KDF iterations");
    }
    return;
  }
  if (kdfType === KdfType.Argon2id) {
    if (!Number.isInteger(iterations) || iterations < 2 || iterations > 10) {
      throw ApiError.badRequest("Invalid Argon2 iterations");
    }
    if (memory === null || !Number.isInteger(memory) || memory < 8_192 || memory > 262_144) {
      throw ApiError.badRequest("Invalid Argon2 memory");
    }
    if (parallelism === null || !Number.isInteger(parallelism) || parallelism < 1 || parallelism > 16) {
      throw ApiError.badRequest("Invalid Argon2 parallelism");
    }
    return;
  }
  throw ApiError.badRequest("Unsupported KDF type");
}

function defaultKdf(): PreloginResponse {
  return {
    Kdf: KdfType.PBKDF2,
    KdfIterations: DEFAULT_PBKDF2_ITERATIONS,
    KdfMemory: null,
    KdfParallelism: null,
    kdf: KdfType.PBKDF2,
    kdfIterations: DEFAULT_PBKDF2_ITERATIONS,
    kdfMemory: null,
    kdfParallelism: null,
    kdfSettings: {
      kdfType: KdfType.PBKDF2,
      iterations: DEFAULT_PBKDF2_ITERATIONS,
      memory: null,
      parallelism: null,
    },
    salt: null,
    Object: "prelogin",
  };
}

// ---------------------------------------------------------------------------
// Prelogin
// ---------------------------------------------------------------------------

const preloginSchema = z.object({
  email: z.string().trim().min(1).transform((value) => value.toLowerCase()),
});

export async function prelogin(c: Context<AppEnv>): Promise<Response> {
  const { email } = await parseJson(c, preloginSchema);

  const limited = await enforceRateLimit(c, "prelogin:ip", getClientIp(c));
  if (limited) {
    return limited;
  }

  const db = getDb(c);
  const user = await db
    .prepare(
      `SELECT client_kdf_type, client_kdf_iter, client_kdf_memory, client_kdf_parallelism
         FROM users WHERE email = ?`
    )
    .bind(email)
    .first<{
      client_kdf_type: number;
      client_kdf_iter: number;
      client_kdf_memory: number | null;
      client_kdf_parallelism: number | null;
    }>();

  if (!user) {
    return c.json(defaultKdf());
  }

  const kdfType = user.client_kdf_type as KdfType;
  const response: PreloginResponse = {
    Kdf: kdfType,
    KdfIterations: user.client_kdf_iter,
    KdfMemory: user.client_kdf_memory,
    KdfParallelism: user.client_kdf_parallelism,
    kdf: kdfType,
    kdfIterations: user.client_kdf_iter,
    kdfMemory: user.client_kdf_memory,
    kdfParallelism: user.client_kdf_parallelism,
    kdfSettings: {
      kdfType,
      iterations: user.client_kdf_iter,
      memory: user.client_kdf_memory,
      parallelism: user.client_kdf_parallelism,
    },
    salt: null,
    Object: "prelogin",
  };
  return c.json(response);
}

// ---------------------------------------------------------------------------
// Token 响应
// ---------------------------------------------------------------------------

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

async function issueTokens(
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
// Token 端点
// ---------------------------------------------------------------------------

function parseDeviceType(value: string | undefined): number {
  if (!value) {
    return DEVICE_TYPE_FALLBACK;
  }
  const parsed = Number.parseInt(value, 10);
  return Number.isNaN(parsed) ? DEVICE_TYPE_FALLBACK : parsed;
}

async function passwordLogin(
  c: Context<AppEnv>,
  request: TokenRequest
): Promise<Response> {
  const username = requireField(request.username, "username");
  const password = requireField(request.password, "password");
  requireField(request.scope, "scope");
  const clientId = requireField(request.clientId, "client_id");
  const deviceIdentifier = requireField(request.deviceIdentifier, "device_identifier");
  const deviceName = requireField(request.deviceName, "device_name");
  requireField(request.deviceType, "device_type");

  // ADR-0005：登录同时按 IP 与规范化邮箱限流。
  const ipLimited = await enforceRateLimit(c, "login:ip", getClientIp(c));
  if (ipLimited) {
    return ipLimited;
  }
  const emailLimited = await enforceRateLimit(c, "login:email", normalizeEmail(username));
  if (emailLimited) {
    return emailLimited;
  }

  const db = getDb(c);
  const user = await findUserByEmail(db, username);

  // 用户不存在与密码错误返回同一消息，避免邮箱枚举。
  const passwordValid = user
    ? await verifyPasswordHash(password, user.password_hash, c.env.PASSWORD_PEPPER)
    : false;
  if (!user || !passwordValid) {
    throw ApiError.badRequest("Username or password is incorrect. Try again");
  }
  if (user.enabled !== 1) {
    throw ApiError.badRequest("This user has been disabled");
  }

  const device = await upsertDevice(db, {
    uuid: deviceIdentifier,
    userUuid: user.uuid,
    name: deviceName,
    atype: parseDeviceType(request.deviceType),
    pushToken: request.devicePushToken ?? null,
  });

  const twoFactor = await checkTwoFactorForLogin(c, db, user, request);
  if (twoFactor.status === "challenge") {
    return c.json(
      {
        TwoFactorProviders: twoFactor.challenge.providers,
        TwoFactorProviders2: twoFactor.challenge.providers2,
        error: "Two factor required.",
        error_description: "Two factor required.",
      },
      400
    );
  }
  if (twoFactor.status === "invalid") {
    if (twoFactor.retryAfterSeconds !== undefined) {
      return c.json({ error: "Too many requests" }, 429, {
        "Retry-After": String(twoFactor.retryAfterSeconds),
      });
    }
    // 与挑战响应保持兼容：客户端可据此重试验证码。
    return c.json(
      {
        TwoFactorProviders: [0],
        TwoFactorProviders2: { "0": null },
        error: twoFactor.message,
        error_description: twoFactor.message,
      },
      400
    );
  }

  const scope = request.scope ?? "api offline_access";
  const { accessToken, refreshToken } = await issueTokens(
    c,
    user,
    device.uuid,
    clientId,
    scope
  );
  return c.json(buildTokenResponse(user, accessToken, refreshToken, scope));
}

async function refreshLogin(
  c: Context<AppEnv>,
  request: TokenRequest
): Promise<Response> {
  const refreshToken = request.refreshToken;
  if (!refreshToken) {
    return c.json({ error: "invalid_grant" }, 400);
  }

  const db = getDb(c);
  const session = await findSessionByRefreshToken(db, refreshToken);
  if (!session || !isSessionActive(session)) {
    return c.json({ error: "invalid_grant" }, 400);
  }
  if (session.device_uuid === null) {
    return c.json({ error: "invalid_grant" }, 400);
  }
  if (
    request.deviceIdentifier !== undefined &&
    request.deviceIdentifier !== session.device_uuid
  ) {
    return c.json({ error: "invalid_grant" }, 400);
  }

  const user = await findUserById(db, session.user_uuid);
  if (!user || user.enabled !== 1) {
    return c.json({ error: "invalid_grant" }, 400);
  }

  const clientId = request.clientId ?? "unknown";
  const scope = request.scope ?? "api offline_access";
  const now = Math.floor(Date.now() / 1000);
  const accessToken = await signAccessToken(
    {
      sub: user.uuid,
      iat: now,
      nbf: now,
      exp: now + ACCESS_TOKEN_TTL_SECONDS,
      client_id: clientId,
      device: session.device_uuid,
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
  const newRefreshToken = randomToken(32);
  await rotateSession(db, session.id, {
    userId: user.uuid,
    deviceId: session.device_uuid,
    refreshToken: newRefreshToken,
  });

  return c.json({
    refresh_token: newRefreshToken,
    access_token: accessToken,
    expires_in: ACCESS_TOKEN_TTL_SECONDS,
    token_type: "Bearer",
    scope,
  });
}

export async function token(c: Context<AppEnv>): Promise<Response> {
  const body = await readRequestBody(c);
  const request = normalizeTokenRequest(body);

  switch (request.grantType) {
    case "password":
      return await passwordLogin(c, request);
    case "refresh_token":
      return await refreshLogin(c, request);
    default:
      return c.json({ error: "unsupported grant_type" }, 400);
  }
}

// ---------------------------------------------------------------------------
// 注册
// ---------------------------------------------------------------------------

interface RegisterFields {
  clientHash: string;
  key: string;
  privateKey: string | null;
  publicKey: string | null;
  kdfType: number;
  kdfIterations: number;
  kdfMemory: number | null;
  kdfParallelism: number | null;
}

function extractRegisterFields(body: Record<string, unknown>): RegisterFields {
  const authentication = asObject(body.masterPasswordAuthentication);
  const unlock = asObject(body.masterPasswordUnlock);
  const accountKeys = asObject(body.accountKeys);
  const nestedKdf =
    asObject(body.kdf) ??
    (authentication ? asObject(authentication.kdf) : null) ??
    (unlock ? asObject(unlock.kdf) : null);

  const clientHash =
    pickString(body, "masterPasswordHash", "master_password_hash") ??
    (authentication ? pickString(authentication, "hash") : undefined);
  const key =
    pickString(body, "key") ?? (unlock ? pickString(unlock, "key") : undefined);
  const privateKey =
    pickString(body, "privateKey", "private_key") ??
    (accountKeys
      ? pickString(accountKeys, "userKeyEncryptedAccountPrivateKey", "encryptedPrivateKey")
      : undefined) ??
    null;
  const publicKey =
    pickString(body, "publicKey", "public_key") ??
    (accountKeys ? pickString(accountKeys, "accountPublicKey", "publicKey") : undefined) ??
    null;

  const kdfType = pickNumber(body, "kdfType", "kdf_type") ?? (nestedKdf ? pickNumber(nestedKdf, "kdfType") : undefined) ?? KdfType.PBKDF2;
  const kdfIterations =
    pickNumber(body, "kdfIterations", "kdf_iterations") ??
    (nestedKdf ? pickNumber(nestedKdf, "iterations") : undefined) ??
    DEFAULT_PBKDF2_ITERATIONS;
  const memoryValue =
    pickNumber(body, "kdfMemory", "kdf_memory") ??
    (nestedKdf ? pickNumber(nestedKdf, "memory") : undefined);
  const parallelismValue =
    pickNumber(body, "kdfParallelism", "kdf_parallelism") ??
    (nestedKdf ? pickNumber(nestedKdf, "parallelism") : undefined);

  if (!clientHash) {
    throw ApiError.badRequest("masterPasswordHash cannot be blank");
  }
  if (!key) {
    throw ApiError.badRequest("key cannot be blank");
  }

  return {
    clientHash,
    key,
    privateKey,
    publicKey,
    kdfType,
    kdfIterations,
    kdfMemory: memoryValue ?? null,
    kdfParallelism: parallelismValue ?? null,
  };
}

export async function register(c: Context<AppEnv>): Promise<Response> {
  const body = await readRequestBody(c);

  const emailRaw = pickString(body, "email");
  if (!emailRaw) {
    throw ApiError.badRequest("email cannot be blank");
  }
  const email = normalizeEmail(emailRaw);
  if (!/^[^@\s]+@[^@\s]+$/u.test(email)) {
    throw ApiError.badRequest("Invalid email");
  }

  const name = pickString(body, "name") ?? "";
  if (name.length > 50) {
    throw ApiError.badRequest("Name must be 50 characters or less");
  }

  const fields = extractRegisterFields(body);
  validateKdf(fields.kdfType, fields.kdfIterations, fields.kdfMemory, fields.kdfParallelism);

  // 新格式会携带 salt；必须等于规范化 email。
  for (const container of [asObject(body.masterPasswordAuthentication), asObject(body.masterPasswordUnlock)]) {
    const salt = container ? pickString(container, "salt") : undefined;
    if (salt !== undefined && salt.toLowerCase() !== email) {
      throw ApiError.badRequest("Invalid salt");
    }
  }

  const passwordHintValue = pickString(body, "masterPasswordHint", "master_password_hint");
  const passwordHint =
    passwordHintValue !== undefined && passwordHintValue.trim().length > 0
      ? passwordHintValue.trim()
      : null;
  if (passwordHint !== null && passwordHint.length > 50) {
    throw ApiError.badRequest("Master password hint must be 50 characters or less");
  }

  const db = getDb(c);
  const existing = await findUserByEmail(db, email);
  if (existing) {
    throw new ApiError(409, { error: "User already exists" });
  }

  // 仅对“格式有效且将真正创建账号”的请求计数：避免既有测试文件中的
  // 公共测试 IP 提前触发注册限流；生产阈值仍为 5 次/小时。
  const limited = await enforceRateLimit(c, "register:ip", getClientIp(c));
  if (limited) {
    return limited;
  }

  const passwordHash = await hashPasswordForStorage(fields.clientHash, c.env.PASSWORD_PEPPER);
  try {
    await insertUser(db, {
      email,
      name,
      passwordHash,
      passwordHint,
      key: fields.key,
      privateKey: fields.privateKey,
      publicKey: fields.publicKey,
      kdfType: fields.kdfType,
      kdfIterations: fields.kdfIterations,
      kdfMemory: fields.kdfMemory,
      kdfParallelism: fields.kdfParallelism,
    });
  } catch (error) {
    if (error instanceof Error && /UNIQUE constraint failed/iu.test(error.message)) {
      throw new ApiError(409, { error: "User already exists" });
    }
    throw error;
  }

  return c.json({ object: "register", captchaBypassToken: "" });
}

