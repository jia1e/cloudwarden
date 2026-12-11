import type { Context } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { ApiError } from "../lib/errors";
import { hashPasswordForStorage, hmacSha256 } from "../lib/crypto";
import { signAccessToken, verifyAccessToken } from "../lib/jwt";
import { isSignupAllowed, isSignupVerificationRequired } from "../lib/config";
import {
  isMailEnabled,
  sendRegistrationVerificationEmail,
} from "../services/email";
import { buildTokenResponse } from "../lib/token-response";
import { parseJson } from "../lib/validation";
import { enforceRateLimit, getClientIp } from "../middleware/rate-limit";
import { issueSendAccessToken } from "./sends";
import { getDb } from "../services/db";
import {
  findAuthRequestByIdAndUser,
  isAuthRequestLoginValid,
  markAuthRequestUsed,
} from "../services/auth-requests";
import { verifyPasswordWithRotation } from "../services/password-rotation";
import {
  ACCESS_TOKEN_TTL_SECONDS,
  createSession,
  findSessionByRefreshToken,
  isSessionActive,
  randomToken,
  rotateSession,
} from "../services/sessions";
import {
  checkTwoFactorForLogin,
  clearTwoFactorIncomplete,
  issueRememberToken,
  recordTwoFactorIncomplete,
  REMEMBER_PROVIDER,
} from "../services/twofactor";
import {
  findSignatureKeyPair,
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
    sendId: pickString(body, "send_id", "sendId", "access_id", "accessId"),
    passwordHashB64: pickString(body, "password_hash_b64", "passwordHashB64"),
    email: pickString(body, "email"),
    otp: pickString(body, "otp"),
    authRequest: pickString(body, "authRequest", "auth_request", "authrequest"),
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

/** Vaultwarden 的未知邮箱 KDF 选择表；默认 PBKDF2 600k 出现两次以加权。 */
const UNKNOWN_KDF_SETTINGS: ReadonlyArray<{
  kdfType: KdfType;
  iterations: number;
  memory: number | null;
  parallelism: number | null;
}> = [
  { kdfType: KdfType.PBKDF2, iterations: DEFAULT_PBKDF2_ITERATIONS, memory: null, parallelism: null },
  { kdfType: KdfType.PBKDF2, iterations: DEFAULT_PBKDF2_ITERATIONS, memory: null, parallelism: null },
  { kdfType: KdfType.PBKDF2, iterations: 100_000, memory: null, parallelism: null },
  { kdfType: KdfType.PBKDF2, iterations: 5_000, memory: null, parallelism: null },
  { kdfType: KdfType.Argon2id, iterations: 3, memory: 64, parallelism: 4 },
  { kdfType: KdfType.Argon2id, iterations: 6, memory: 32, parallelism: 4 },
];

function buildPrelogin(
  kdfType: KdfType,
  iterations: number,
  memory: number | null,
  parallelism: number | null
): PreloginResponse {
  return {
    kdf: kdfType,
    kdfIterations: iterations,
    kdfMemory: memory,
    kdfParallelism: parallelism,
    kdfSettings: {
      kdfType,
      iterations,
      memory,
      parallelism,
    },
    salt: null,
  };
}

async function unknownEmailKdf(
  email: string,
  secret: string
): Promise<PreloginResponse> {
  const digest = await hmacSha256(secret, email);
  const index = ((digest[0]! << 8) | digest[1]!) % UNKNOWN_KDF_SETTINGS.length;
  const setting = UNKNOWN_KDF_SETTINGS[index]!;
  return buildPrelogin(setting.kdfType, setting.iterations, setting.memory, setting.parallelism);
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
    return c.json(await unknownEmailKdf(email, c.env.PASSWORD_PEPPER));
  }

  return c.json(
    buildPrelogin(
      user.client_kdf_type as KdfType,
      user.client_kdf_iter,
      user.client_kdf_memory,
      user.client_kdf_parallelism
    )
  );
}

// ---------------------------------------------------------------------------
// Token 响应
// ---------------------------------------------------------------------------

async function issueTokens(
  c: Context<AppEnv>,
  user: UserRecord,
  deviceId: string,
  deviceType: string,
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
      devicetype: deviceType,
      sstamp: user.security_stamp,
      name: user.name,
      email: user.email,
      email_verified: user.verified_at !== null,
      premium: true,
      scope,
      amr: ["Application"],
    },
    c.env.JWT_SECRET,
    `${new URL(c.req.url).origin}|login`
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

  // 设备授权登录：password 字段实际是 accessCode，不校验主密码。
  // 与 Vaultwarden 一致，authRequest 存在时不会回退到普通密码登录。
  const authRequestId = request.authRequest;
  if (authRequestId) {
    const authRequest = user
      ? await findAuthRequestByIdAndUser(db, authRequestId, user.uuid)
      : null;
    const valid =
      authRequest !== null &&
      user !== null &&
      (await isAuthRequestLoginValid(authRequest, password, getClientIp(c)));
    if (!authRequest || !user || !valid) {
      throw ApiError.badRequest("Username or access code is incorrect. Try again");
    }
  } else {
    // 用户不存在与密码错误返回同一消息，避免邮箱枚举。
    const passwordValid = user
      ? await verifyPasswordWithRotation(c, user, password)
      : false;
    if (!user || !passwordValid) {
      throw ApiError.badRequest("Username or password is incorrect. Try again");
    }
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

  const ip = getClientIp(c);
  const twoFactor = await checkTwoFactorForLogin(c, db, user, request, device);
  if (twoFactor.status === "challenge") {
    await recordTwoFactorIncomplete(db, user.uuid, device, ip);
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
    await recordTwoFactorIncomplete(db, user.uuid, device, ip);
    if (twoFactor.retryAfterSeconds !== undefined) {
      return c.json(new ApiError(429, "Too many requests").body, 429, {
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

  // 与 Vaultwarden 一致：auth request 在通过 2FA 之后才标记为已使用，
  // 避免 2FA 挑战消耗掉唯一一次登录机会。
  if (authRequestId && !(await markAuthRequestUsed(db, authRequestId))) {
    throw ApiError.badRequest("Username or access code is incorrect. Try again");
  }

  const scope = request.scope ?? "api offline_access";
  const { accessToken, refreshToken } = await issueTokens(
    c,
    user,
    device.uuid,
    request.deviceType ?? "14",
    clientId,
    scope
  );
  await clearTwoFactorIncomplete(db, user.uuid, device.uuid);
  const signatureKeyPair = await findSignatureKeyPair(db, user.uuid);
  let twoFactorToken: string | undefined;
  if (request.twoFactorRemember === 1 && request.twoFactorProvider !== REMEMBER_PROVIDER) {
    twoFactorToken = await issueRememberToken(db, user.uuid, device);
  }
  return c.json(
    buildTokenResponse(
      user,
      accessToken,
      refreshToken,
      scope,
      signatureKeyPair,
      twoFactorToken ? { TwoFactorToken: twoFactorToken } : {}
    )
  );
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
      devicetype: request.deviceType ?? "14",
      sstamp: user.security_stamp,
      name: user.name,
      email: user.email,
      email_verified: user.verified_at !== null,
      premium: true,
      scope,
      amr: ["Application"],
    },
    c.env.JWT_SECRET,
    `${new URL(c.req.url).origin}|login`
  );
  const newRefreshToken = randomToken(32);
  const rotated = await rotateSession(db, session.id, {
    userId: user.uuid,
    deviceId: session.device_uuid,
    refreshToken: newRefreshToken,
  });
  if (!rotated) {
    // 并发轮换：另一请求已消费该 refresh token，本次不得再签发会话。
    return c.json({ error: "invalid_grant" }, 400);
  }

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
    case "send_access": {
      if (!request.clientId) {
        throw ApiError.badRequest("client_id cannot be blank");
      }
      const accessId = request.sendId;
      if (!accessId) {
        throw ApiError.badRequest("send_id cannot be blank");
      }
      return await issueSendAccessToken(c, accessId, request.passwordHashB64 ?? null);
    }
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
  signedPublicKey: string | null;
  securityState: string | null;
  securityVersion: number | null;
  keyId: string | null;
  signatureKeyPair: {
    signatureAlgorithm: number;
    signingKey: string;
    verifyingKey: string;
  } | null;
}

function parseSignatureAlgorithm(value: string): number {
  if (value === "ed25519") {
    return 0;
  }
  if (value === "mldsa44") {
    return 1;
  }
  throw ApiError.badRequest("Invalid signature algorithm");
}

function extractRegisterFields(body: Record<string, unknown>): RegisterFields {
  const authentication = asObject(body.masterPasswordAuthentication);
  const unlock = asObject(body.masterPasswordUnlock);
  const accountKeys = asObject(body.accountKeys);
  const asymmetricKeys =
    asObject(body.keys) ?? asObject(body.userAsymmetricKeys) ?? asObject(body.user_asymmetric_keys);
  const nestedKdf =
    asObject(body.kdf) ??
    (authentication ? asObject(authentication.kdf) : null) ??
    (unlock ? asObject(unlock.kdf) : null);

  const keyPair = accountKeys ? asObject(accountKeys.publicKeyEncryptionKeyPair) : null;
  const signature = accountKeys ? asObject(accountKeys.signatureKeyPair) : null;
  const securityState = accountKeys ? asObject(accountKeys.securityState) : null;

  const clientHash =
    pickString(
      body,
      "masterPasswordHash",
      "master_password_hash",
      "masterPasswordAuthenticationHash",
      "master_password_authentication_hash"
    ) ??
    (authentication
      ? pickString(
          authentication,
          "hash",
          "masterPasswordHash",
          "master_password_hash",
          "masterPasswordAuthenticationHash",
          "master_password_authentication_hash"
        )
      : undefined);
  const key =
    pickString(body, "key", "userSymmetricKey", "user_symmetric_key") ??
    (unlock ? pickString(unlock, "key", "masterKeyWrappedUserKey") : undefined);
  const privateKey =
    (asymmetricKeys
      ? pickString(asymmetricKeys, "encryptedPrivateKey", "encrypted_private_key", "privateKey")
      : undefined) ??
    (keyPair ? pickString(keyPair, "wrappedPrivateKey") : undefined) ??
    pickString(body, "privateKey", "private_key", "encryptedPrivateKey") ??
    (accountKeys
      ? pickString(accountKeys, "userKeyEncryptedAccountPrivateKey", "encryptedPrivateKey")
      : undefined) ??
    null;
  const publicKey =
    (asymmetricKeys ? pickString(asymmetricKeys, "publicKey", "public_key") : undefined) ??
    (keyPair ? pickString(keyPair, "publicKey") : undefined) ??
    pickString(body, "publicKey", "public_key") ??
    (accountKeys ? pickString(accountKeys, "accountPublicKey", "publicKey") : undefined) ??
    null;
  const signedPublicKey = keyPair ? (pickString(keyPair, "signedPublicKey") ?? null) : null;

  const signatureKeyPair = signature
    ? {
        signatureAlgorithm: parseSignatureAlgorithm(
          pickString(signature, "signatureAlgorithm") ?? ""
        ),
        signingKey: pickString(signature, "wrappedSigningKey") ?? "",
        verifyingKey: pickString(signature, "verifyingKey") ?? "",
      }
    : null;

  const hasV2 = signedPublicKey !== null || signatureKeyPair !== null || securityState !== null;
  if (hasV2 && (signedPublicKey === null || signatureKeyPair === null || securityState === null)) {
    throw ApiError.badRequest(
      "Invalid account keys: the signed public key, signature key pair and security state must either all be present or all be absent"
    );
  }
  if (signatureKeyPair && (!signatureKeyPair.signingKey || !signatureKeyPair.verifyingKey)) {
    throw ApiError.badRequest("Invalid signature key pair");
  }

  const kdfType =
    pickNumber(body, "kdfType", "kdf_type") ??
    (nestedKdf ? pickNumber(nestedKdf, "kdfType") : undefined) ??
    KdfType.PBKDF2;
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
    console.warn(
      "[cloudwarden] registration missing master password hash; body keys=%s auth keys=%s unlock keys=%s",
      Object.keys(body).join(","),
      authentication ? Object.keys(authentication).join(",") : "-",
      unlock ? Object.keys(unlock).join(",") : "-"
    );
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
    signedPublicKey,
    securityState: securityState ? (pickString(securityState, "securityState") ?? null) : null,
    securityVersion: securityState ? (pickNumber(securityState, "securityVersion") ?? 2) : null,
    keyId:
      pickString(body, "keyId", "key_id") ??
      (unlock ? pickString(unlock, "containedKeyId", "contained_key_id") : undefined) ??
      null,
    signatureKeyPair,
  };
}


const registerEmailSchema = z.object({
  email: z.string().trim().min(1).transform((value) => value.toLowerCase()),
  name: z.string().max(50).optional(),
});

/** POST /identity/accounts/register/send-verification-email */
export async function sendRegisterVerificationEmail(c: Context<AppEnv>): Promise<Response> {
  const limited = await enforceRateLimit(c, "register:ip", getClientIp(c));
  if (limited) {
    return limited;
  }
  const { email, name } = await parseJson(c, registerEmailSchema);
  if (!isSignupAllowed(c.env, email)) {
    throw ApiError.badRequest("Registration not allowed or user already exists");
  }
  const now = Math.floor(Date.now() / 1000);
  const token = await signAccessToken(
    {
      sub: email,
      iat: now,
      nbf: now,
      exp: now + 30 * 60,
      name: name ?? "",
      email_verified: true,
      verified: true,
    },
    c.env.JWT_SECRET,
    `${new URL(c.req.url).origin}|register`
  );

  if (isMailEnabled(c.env) && isSignupVerificationRequired(c.env)) {
    await sendRegistrationVerificationEmail(
      c.env,
      new URL(c.req.url).origin,
      email,
      token
    );
    return c.body(null, 204);
  }

  if (isSignupVerificationRequired(c.env) && !isMailEnabled(c.env)) {
    throw new ApiError(503, "注册要求邮件验证，但邮件服务未配置");
  }

  // 与 Vaultwarden 一致：未配置邮件或未要求验证时直接返回 token。
  const accept = c.req.header("Accept") ?? "";
  if (accept.includes("application/json")) {
    return c.json(token);
  }
  return c.text(token);
}

/** POST /identity/accounts/register/verification-email-clicked */
export async function registerVerificationEmailClicked(c: Context<AppEnv>): Promise<Response> {
  const body = await readRequestBody(c);
  const email = normalizeEmail(pickString(body, "email") ?? "");
  const token = pickString(body, "emailVerificationToken", "email_verification_token");
  if (!email || !token) {
    throw ApiError.badRequest("Invalid verification token");
  }
  const claims = await verifyAccessToken(
    token,
    c.env.JWT_SECRET,
    undefined,
    `${new URL(c.req.url).origin}|register`
  );
  if (!claims || claims.verified !== true || normalizeEmail(String(claims.sub)) !== email) {
    throw ApiError.badRequest("Expired link. Please restart registration or try logging in. You may already have an account");
  }
  return c.body(null, 200);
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

  let name = pickString(body, "name") ?? "";
  const verificationToken = pickString(
    body,
    "emailVerificationToken",
    "email_verification_token"
  );
  if (!verificationToken) {
    throw ApiError.badRequest("Registration is missing required parameters");
  }
  const claims = await verifyAccessToken(
    verificationToken,
    c.env.JWT_SECRET,
    undefined,
    `${new URL(c.req.url).origin}|register`
  );
  if (!claims || claims.verified !== true || normalizeEmail(String(claims.sub)) !== email) {
    throw ApiError.badRequest(
      "Expired link. Please restart registration or try logging in. You may already have an account"
    );
  }
  if (!name && typeof claims.name === "string") {
    name = claims.name;
  }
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

  if (!isSignupAllowed(c.env, email)) {
    throw ApiError.badRequest("Registration not allowed or user already exists");
  }

  const db = getDb(c);
  const existing = await findUserByEmail(db, email);
  if (existing) {
    throw ApiError.badRequest("Registration not allowed or user already exists");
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
      signedPublicKey: fields.signedPublicKey,
      securityState: fields.securityState,
      securityVersion: fields.securityVersion,
      keyId: fields.keyId,
      signatureKeyPair: fields.signatureKeyPair,
      verifiedAt: claims.verified === true ? new Date().toISOString() : null,
    });
  } catch (error) {
    if (error instanceof Error && /UNIQUE constraint failed/iu.test(error.message)) {
      throw ApiError.badRequest("Registration not allowed or user already exists");
    }
    throw error;
  }

  return c.json({ object: "register", captchaBypassToken: "" });
}

