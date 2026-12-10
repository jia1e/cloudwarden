import type { Context } from "hono";
import type { AppEnv } from "../env";
import { hashPasswordForStorage } from "../lib/crypto";
import { ApiError } from "../lib/errors";
import { getDb } from "../services/db";
import { verifyPasswordWithRotation } from "../services/password-rotation";
import { revokeAllSessions } from "../services/sessions";
import {
  updateUserPassword,
  updateUserSecurityStamp,
} from "../services/users";
import { KdfType } from "../types";

/**
 * 账户安全端点：verify-password / 修改密码 / KDF / keys / security-stamp /
 * password-hint。所有端点均要求 Bearer 鉴权，操作对象只来自当前用户。
 */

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
    if (typeof value === "string" && /^-?\d+$/u.test(value)) {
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

/** 校验当前主密码哈希；失败统一返回 400 Invalid password。 */
async function verifyCurrentPassword(
  c: Context<AppEnv>,
  body: Record<string, unknown>
): Promise<string> {
  const user = c.get("userRecord");
  const clientHash = requireString(
    pickString(body, "masterPasswordHash", "master_password_hash", "currentMasterPasswordHash"),
    "masterPasswordHash"
  );
  const valid = await verifyPasswordWithRotation(c, user, clientHash);
  if (!valid) {
    throw ApiError.badRequest("Invalid password");
  }
  return clientHash;
}

function extractNewPasswordHash(body: Record<string, unknown>): string {
  return requireString(
    pickString(
      body,
      "newMasterPasswordHash",
      "newPasswordHash",
      "new_master_password_hash",
      "new_password_hash"
    ),
    "newMasterPasswordHash"
  );
}

interface KdfInput {
  kdfType: KdfType;
  iterations: number;
  memory: number | null;
  parallelism: number | null;
}

/** 解析并校验 KDF 参数（与注册端点保持同一范围）。 */
function parseKdf(body: Record<string, unknown>): KdfInput {
  const nested = asObject(body.kdf);
  const kdfTypeRaw =
    pickNumber(body, "kdfType", "kdf_type") ??
    (nested ? pickNumber(nested, "kdfType", "kdf_type") : undefined);
  const iterations =
    pickNumber(body, "kdfIterations", "kdf_iterations") ??
    (nested ? pickNumber(nested, "iterations") : undefined);
  const memory =
    pickNumber(body, "kdfMemory", "kdf_memory") ??
    (nested ? pickNumber(nested, "memory") : undefined);
  const parallelism =
    pickNumber(body, "kdfParallelism", "kdf_parallelism") ??
    (nested ? pickNumber(nested, "parallelism") : undefined);

  if (kdfTypeRaw === undefined) {
    throw ApiError.badRequest("kdfType cannot be blank");
  }
  if (iterations === undefined) {
    throw ApiError.badRequest("kdfIterations cannot be blank");
  }

  if (kdfTypeRaw === KdfType.PBKDF2) {
    if (!Number.isInteger(iterations) || iterations < 100_000 || iterations > 2_000_000) {
      throw ApiError.badRequest("Invalid KDF iterations");
    }
    return { kdfType: KdfType.PBKDF2, iterations, memory: null, parallelism: null };
  }

  if (kdfTypeRaw === KdfType.Argon2id) {
    if (!Number.isInteger(iterations) || iterations < 2 || iterations > 10) {
      throw ApiError.badRequest("Invalid Argon2 iterations");
    }
    if (memory === undefined || !Number.isInteger(memory) || memory < 8_192 || memory > 262_144) {
      throw ApiError.badRequest("Invalid Argon2 memory");
    }
    if (
      parallelism === undefined ||
      !Number.isInteger(parallelism) ||
      parallelism < 1 ||
      parallelism > 16
    ) {
      throw ApiError.badRequest("Invalid Argon2 parallelism");
    }
    return {
      kdfType: KdfType.Argon2id,
      iterations,
      memory,
      parallelism,
    };
  }

  throw ApiError.badRequest("Unsupported KDF type");
}

// ---------------------------------------------------------------------------
// 端点
// ---------------------------------------------------------------------------

/** POST /api/accounts/verify-password */
export async function verifyPassword(c: Context<AppEnv>): Promise<Response> {
  const body = await readJsonObject(c);
  await verifyCurrentPassword(c, body);
  return c.json({});
}


interface PasswordChangeInput {
  newHash: string;
  newKey: string | null;
  kdf: KdfInput | null;
}

/** 解析 Vaultwarden 新格式 authenticationData/unlockData，保留旧扁平字段兼容。 */
function parsePasswordChangeInput(
  body: Record<string, unknown>,
  user: { email: string }
): PasswordChangeInput {
  const authentication = asObject(body.authenticationData);
  const unlock = asObject(body.unlockData);
  if (authentication && unlock) {
    const authKdf = parseKdf(authentication);
    const unlockKdf = parseKdf(unlock);
    if (
      authKdf.kdfType !== unlockKdf.kdfType ||
      authKdf.iterations !== unlockKdf.iterations ||
      authKdf.memory !== unlockKdf.memory ||
      authKdf.parallelism !== unlockKdf.parallelism
    ) {
      throw ApiError.badRequest("KDF settings must be equal for authentication and unlock");
    }
    for (const container of [authentication, unlock]) {
      const salt = pickString(container, "salt");
      if (salt !== undefined && salt.toLowerCase() !== user.email.toLowerCase()) {
        throw ApiError.badRequest("Invalid master password salt");
      }
    }
    const newHash = pickString(authentication, "masterPasswordAuthenticationHash", "hash");
    const newKey = pickString(unlock, "masterKeyWrappedUserKey", "key");
    if (!newHash) {
      throw ApiError.badRequest("masterPasswordAuthenticationHash cannot be blank");
    }
    if (!newKey) {
      throw ApiError.badRequest("masterKeyWrappedUserKey cannot be blank");
    }
    return { newHash, newKey, kdf: unlockKdf };
  }

  return {
    newHash: extractNewPasswordHash(body),
    newKey: pickString(body, "key") ?? null,
    kdf: null,
  };
}

/** POST /api/accounts/password */
export async function changePassword(c: Context<AppEnv>): Promise<Response> {
  const body = await readJsonObject(c);
  const user = c.get("userRecord");
  await verifyCurrentPassword(c, body);

  const input = parsePasswordChangeInput(body, user);
  if (input.newKey === null) {
    throw ApiError.badRequest("key cannot be blank");
  }
  const passwordHash = await hashPasswordForStorage(input.newHash, c.env.PASSWORD_PEPPER);
  await updateUserPassword(getDb(c), user.uuid, passwordHash, input.newKey);
  await revokeAllSessions(getDb(c), user.uuid);

  return c.json({});
}

/** POST /api/accounts/kdf */
export async function changeKdf(c: Context<AppEnv>): Promise<Response> {
  const body = await readJsonObject(c);
  const user = c.get("userRecord");
  await verifyCurrentPassword(c, body);

  const input = parsePasswordChangeInput(body, user);
  const kdf = input.kdf ?? parseKdf(body);
  const newHash = input.newHash;
  const newKey = input.newKey ?? undefined;
  const passwordHash = await hashPasswordForStorage(newHash, c.env.PASSWORD_PEPPER);
  const securityStamp = crypto.randomUUID();
  const now = new Date().toISOString();
  const db = getDb(c);

  if (newKey !== undefined) {
    await db
      .prepare(
        `UPDATE users
            SET password_hash = ?, client_kdf_type = ?, client_kdf_iter = ?,
                client_kdf_memory = ?, client_kdf_parallelism = ?, key = ?,
                security_stamp = ?, updated_at = ?
          WHERE uuid = ?`
      )
      .bind(
        passwordHash,
        kdf.kdfType,
        kdf.iterations,
        kdf.memory,
        kdf.parallelism,
        newKey,
        securityStamp,
        now,
        user.uuid
      )
      .run();
  } else {
    await db
      .prepare(
        `UPDATE users
            SET password_hash = ?, client_kdf_type = ?, client_kdf_iter = ?,
                client_kdf_memory = ?, client_kdf_parallelism = ?,
                security_stamp = ?, updated_at = ?
          WHERE uuid = ?`
      )
      .bind(
        passwordHash,
        kdf.kdfType,
        kdf.iterations,
        kdf.memory,
        kdf.parallelism,
        securityStamp,
        now,
        user.uuid
      )
      .run();
  }

  await revokeAllSessions(db, user.uuid);
  return c.json({});
}

/** POST /api/accounts/keys */
export async function updateKeys(c: Context<AppEnv>): Promise<Response> {
  const body = await readJsonObject(c);
  const user = c.get("userRecord");
  const accountKeys = asObject(body.accountKeys);

  const encryptedPrivateKey =
    pickString(body, "encryptedPrivateKey", "encrypted_private_key", "privateKey", "private_key") ??
    (accountKeys
      ? pickString(
          accountKeys,
          "userKeyEncryptedAccountPrivateKey",
          "encryptedPrivateKey",
          "encrypted_private_key",
          "privateKey"
        )
      : undefined);
  const publicKey =
    pickString(body, "publicKey", "public_key") ??
    (accountKeys ? pickString(accountKeys, "accountPublicKey", "publicKey", "public_key") : undefined);

  if (encryptedPrivateKey === undefined && publicKey === undefined) {
    throw ApiError.badRequest("No account keys provided");
  }

  const assignments: string[] = [];
  const values: unknown[] = [];
  if (encryptedPrivateKey !== undefined) {
    assignments.push("private_key = ?");
    values.push(encryptedPrivateKey);
  }
  if (publicKey !== undefined) {
    assignments.push("public_key = ?");
    values.push(publicKey);
  }
  assignments.push("updated_at = ?");
  values.push(new Date().toISOString());
  values.push(user.uuid);

  await getDb(c)
    .prepare(`UPDATE users SET ${assignments.join(", ")} WHERE uuid = ?`)
    .bind(...values)
    .run();

  return c.json({});
}

/** POST /api/accounts/security-stamp */
export async function rotateSecurityStamp(c: Context<AppEnv>): Promise<Response> {
  const body = await readJsonObject(c);
  await verifyCurrentPassword(c, body);
  const user = c.get("userRecord");
  const db = getDb(c);
  await updateUserSecurityStamp(db, user.uuid);
  await revokeAllSessions(db, user.uuid);
  await db.prepare("DELETE FROM devices WHERE user_uuid = ?").bind(user.uuid).run();
  return c.body(null, 204);
}

/** POST /api/accounts/password-hint */
export async function updatePasswordHint(c: Context<AppEnv>): Promise<Response> {
  const body = await readJsonObject(c);
  const user = c.get("userRecord");
  const db = getDb(c);

  const hintValue = body.hint ?? body.masterPasswordHint ?? body.master_password_hint;
  if (hintValue === undefined || hintValue === null) {
    throw ApiError.badRequest("hint cannot be blank");
  }
  if (typeof hintValue !== "string") {
    throw ApiError.badRequest("Invalid hint");
  }
  const hint = hintValue.trim();
  if (hint.length > 50) {
    throw ApiError.badRequest("Master password hint must be 50 characters or less");
  }

  // 提供 masterPasswordHash 时必须校验；仅提供 hint 的旧格式依赖 Bearer 会话鉴权。
  const clientHash = pickString(body, "masterPasswordHash", "master_password_hash");
  if (clientHash !== undefined) {
    const valid = await verifyPasswordWithRotation(c, user, clientHash);
    if (!valid) {
      throw ApiError.badRequest("Invalid password");
    }
  }

  await db
    .prepare("UPDATE users SET password_hint = ?, updated_at = ? WHERE uuid = ?")
    .bind(hint.length > 0 ? hint : null, new Date().toISOString(), user.uuid)
    .run();

  return c.json({});
}
