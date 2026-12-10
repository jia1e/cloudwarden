import { buildAccountKeys, buildUserDecryptionOptions } from "../lib/account-keys";
import { formatDate, formatDateRequired } from "../lib/dates";
import type { DeviceRecord, UserRecord, UserSignatureKeyPairRecord } from "../types";

const USER_COLUMNS = `uuid, email, name, password_hash, password_hint,
  client_kdf_type, client_kdf_iter, client_kdf_memory, client_kdf_parallelism,
  key, private_key, public_key, security_stamp, totp_secret, totp_recover,
  signed_public_key, security_state, security_version, key_id, v2_upgrade_token,
  avatar_color, api_key, email_new, email_new_token, email_new_expires_at, email_new_attempts,
  last_verifying_at, login_verify_count,
  equivalent_domains, excluded_globals,
  enabled, verified_at, created_at, updated_at`;

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export async function findUserByEmail(db: D1Database, email: string): Promise<UserRecord | null> {
  return await db
    .prepare(`SELECT ${USER_COLUMNS} FROM users WHERE email = ?`)
    .bind(normalizeEmail(email))
    .first<UserRecord>();
}

export async function findUserById(db: D1Database, uuid: string): Promise<UserRecord | null> {
  return await db
    .prepare(`SELECT ${USER_COLUMNS} FROM users WHERE uuid = ?`)
    .bind(uuid)
    .first<UserRecord>();
}

export interface NewSignatureKeyPairInput {
  signatureAlgorithm: number;
  signingKey: string;
  verifyingKey: string;
}

export interface NewUserInput {
  email: string;
  name: string;
  passwordHash: string;
  passwordHint: string | null;
  key: string;
  privateKey: string | null;
  publicKey: string | null;
  kdfType: number;
  kdfIterations: number;
  kdfMemory: number | null;
  kdfParallelism: number | null;
  signedPublicKey?: string | null;
  securityState?: string | null;
  securityVersion?: number | null;
  keyId?: string | null;
  v2UpgradeToken?: string | null;
  signatureKeyPair?: NewSignatureKeyPairInput | null;
  verifiedAt?: string | null;
}

export async function insertUser(db: D1Database, input: NewUserInput): Promise<UserRecord> {
  const uuid = crypto.randomUUID();
  const now = new Date().toISOString();
  const securityStamp = crypto.randomUUID();

  await db
    .prepare(
      `INSERT INTO users (
        uuid, email, name, password_hash, password_hint,
        client_kdf_type, client_kdf_iter, client_kdf_memory, client_kdf_parallelism,
        key, private_key, public_key, security_stamp,
        totp_secret, totp_recover,
        signed_public_key, security_state, security_version, key_id, v2_upgrade_token,
        enabled, verified_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL,
        ?, ?, ?, ?, ?, 1, ?, ?, ?)`
    )
    .bind(
      uuid,
      normalizeEmail(input.email),
      input.name,
      input.passwordHash,
      input.passwordHint,
      input.kdfType,
      input.kdfIterations,
      input.kdfMemory,
      input.kdfParallelism,
      input.key,
      input.privateKey,
      input.publicKey,
      securityStamp,
      input.signedPublicKey ?? null,
      input.securityState ?? null,
      input.securityVersion ?? null,
      input.keyId ?? null,
      input.v2UpgradeToken ?? null,
      input.verifiedAt ?? null,
      now,
      now
    )
    .run();

  if (input.signatureKeyPair) {
    await insertSignatureKeyPair(db, uuid, input.signatureKeyPair);
  }

  const user = await findUserById(db, uuid);
  if (!user) {
    throw new Error("用户创建后无法读取");
  }
  return user;
}

export async function updateUserName(
  db: D1Database,
  uuid: string,
  name: string
): Promise<UserRecord> {
  await db
    .prepare("UPDATE users SET name = ?, updated_at = ? WHERE uuid = ?")
    .bind(name, new Date().toISOString(), uuid)
    .run();
  const user = await findUserById(db, uuid);
  if (!user) {
    throw new Error("用户不存在");
  }
  return user;
}

export async function updateUserSecurityStamp(
  db: D1Database,
  uuid: string
): Promise<UserRecord> {
  await db
    .prepare("UPDATE users SET security_stamp = ?, updated_at = ? WHERE uuid = ?")
    .bind(crypto.randomUUID(), new Date().toISOString(), uuid)
    .run();
  const user = await findUserById(db, uuid);
  if (!user) {
    throw new Error("用户不存在");
  }
  return user;
}

/** 更新密码哈希（已 HMAC）与可选 key，并轮换安全戳。 */
export async function updateUserPassword(
  db: D1Database,
  uuid: string,
  passwordHash: string,
  key: string | null
): Promise<UserRecord> {
  const now = new Date().toISOString();
  if (key === null) {
    await db
      .prepare(
        "UPDATE users SET password_hash = ?, security_stamp = ?, updated_at = ? WHERE uuid = ?"
      )
      .bind(passwordHash, crypto.randomUUID(), now, uuid)
      .run();
  } else {
    await db
      .prepare(
        "UPDATE users SET password_hash = ?, key = ?, security_stamp = ?, updated_at = ? WHERE uuid = ?"
      )
      .bind(passwordHash, key, crypto.randomUUID(), now, uuid)
      .run();
  }
  const user = await findUserById(db, uuid);
  if (!user) {
    throw new Error("用户不存在");
  }
  return user;
}

/** 客户端 profile 响应（protocol.md 5.1）。 */
/**
 * 推进用户修订时间：客户端用 `/api/accounts/revision-date` 判断是否需要 sync。
 * 任何 vault 写操作都必须调用，否则 CLI 会跳过同步（表现为删除/编辑后本地仍可见）。
 */
export async function touchUserRevision(db: D1Database, uuid: string): Promise<void> {
  const row = await db
    .prepare("SELECT updated_at FROM users WHERE uuid = ?")
    .bind(uuid)
    .first<{ updated_at: string }>();
  if (!row) {
    throw new Error("用户不存在");
  }
  const previous = Date.parse(row.updated_at);
  const now = Date.now();
  const next = new Date(Math.max(now, Number.isNaN(previous) ? now : previous + 1)).toISOString();
  await db.prepare("UPDATE users SET updated_at = ? WHERE uuid = ?").bind(next, uuid).run();
}

export function toProfileJson(
  user: UserRecord,
  twoFactorEnabled = false,
  signatureKeyPair: UserSignatureKeyPairRecord | null = null
): Record<string, unknown> {
  return {
    _status: user.password_hash.length > 0 ? 1 : 0,
    accountKeys: buildAccountKeys(user, signatureKeyPair),
    userDecryptionOptions: buildUserDecryptionOptions(user),
    id: user.uuid,
    name: user.name,
    email: user.email,
    emailVerified: user.verified_at !== null,
    premium: true,
    premiumFromOrganization: false,
    culture: "en-US",
    twoFactorEnabled,
    key: user.key,
    privateKey: user.private_key,
    securityStamp: user.security_stamp,
    organizations: [],
    organizationsNew: [],
    providers: [],
    providerOrganizations: [],
    forcePasswordReset: false,
    avatarColor: user.avatar_color ?? null,
    usesKeyConnector: false,
    creationDate: formatDateRequired(user.created_at),
    object: "profile",
  };
}

const DEVICE_COLUMNS = "uuid, user_uuid, name, atype, push_token, twofactor_remember, created_at, updated_at";

export async function findDeviceByUuidAndUser(
  db: D1Database,
  uuid: string,
  userUuid: string
): Promise<DeviceRecord | null> {
  return await db
    .prepare(`SELECT ${DEVICE_COLUMNS} FROM devices WHERE uuid = ? AND user_uuid = ?`)
    .bind(uuid, userUuid)
    .first<DeviceRecord>();
}

export async function upsertDevice(
  db: D1Database,
  input: { uuid: string; userUuid: string; name: string; atype: number; pushToken?: string | null }
): Promise<DeviceRecord> {
  const existing = await findDeviceByUuidAndUser(db, input.uuid, input.userUuid);
  const now = new Date().toISOString();

  if (existing) {
    await db
      .prepare(
        `UPDATE devices
            SET name = ?, atype = ?, push_token = COALESCE(?, push_token), updated_at = ?
          WHERE uuid = ? AND user_uuid = ?`
      )
      .bind(input.name, input.atype, input.pushToken ?? null, now, input.uuid, input.userUuid)
      .run();
  } else {
    const other = await db
      .prepare("SELECT uuid FROM devices WHERE uuid = ?")
      .bind(input.uuid)
      .first<{ uuid: string }>();
    if (other) {
      throw new Error("设备标识已被其他用户占用");
    }
    await db
      .prepare(
        `INSERT INTO devices (uuid, user_uuid, name, atype, push_token, twofactor_remember, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, NULL, ?, ?)`
      )
      .bind(input.uuid, input.userUuid, input.name, input.atype, input.pushToken ?? null, now, now)
      .run();
  }

  const device = await findDeviceByUuidAndUser(db, input.uuid, input.userUuid);
  if (!device) {
    throw new Error("设备保存失败");
  }
  return device;
}

export async function listDevices(db: D1Database, userUuid: string): Promise<DeviceRecord[]> {
  const { results } = await db
    .prepare(`SELECT ${DEVICE_COLUMNS} FROM devices WHERE user_uuid = ? ORDER BY created_at ASC`)
    .bind(userUuid)
    .all<DeviceRecord>();
  return results;
}

export async function updateDevicePushToken(
  db: D1Database,
  uuid: string,
  userUuid: string,
  pushToken: string | null
): Promise<boolean> {
  const result = await db
    .prepare("UPDATE devices SET push_token = ?, updated_at = ? WHERE uuid = ? AND user_uuid = ?")
    .bind(pushToken, new Date().toISOString(), uuid, userUuid)
    .run();
  return result.meta.changes > 0;
}

export function toDeviceJson(device: DeviceRecord): Record<string, unknown> {
  return {
    id: device.uuid,
    name: device.name,
    type: device.atype,
    identifier: device.uuid,
    creationDate: formatDateRequired(device.created_at),
    lastActivityDate: formatDateRequired(device.updated_at),
    isTrusted: false,
    object: "device",
  };
}

const SIGNATURE_KEY_PAIR_COLUMNS =
  "uuid, user_uuid, signature_algorithm, signing_key, verifying_key, created_at, updated_at";

export async function findSignatureKeyPair(
  db: D1Database,
  userUuid: string
): Promise<UserSignatureKeyPairRecord | null> {
  return await db
    .prepare(
      `SELECT ${SIGNATURE_KEY_PAIR_COLUMNS} FROM user_signature_key_pairs WHERE user_uuid = ?`
    )
    .bind(userUuid)
    .first<UserSignatureKeyPairRecord>();
}

export async function insertSignatureKeyPair(
  db: D1Database,
  userUuid: string,
  input: NewSignatureKeyPairInput
): Promise<void> {
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO user_signature_key_pairs
        (uuid, user_uuid, signature_algorithm, signing_key, verifying_key, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      crypto.randomUUID(),
      userUuid,
      input.signatureAlgorithm,
      input.signingKey,
      input.verifyingKey,
      now,
      now
    )
    .run();
}

export function formatOptionalDate(value: string | null): string | null {
  return formatDate(value);
}
