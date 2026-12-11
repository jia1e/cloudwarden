import { base64UrlToUtf8, fromBase64Url, toBase64Url, utf8ToBase64Url } from "../lib/base64";
import { constantTimeEqual, hmacSha256 } from "../lib/crypto";
import type { UserRecord } from "../types";

/**
 * Emergency Access（紧急访问）数据访问层与状态机定义。
 *
 * 与 Vaultwarden `src/db/models/emergency_access.rs` 对齐：
 *   0 Invited → 1 Accepted → 2 Confirmed → 3 RecoveryInitiated → 4 RecoveryApproved
 * 等待期结束的自动批准在 Workers 中由读路径惰性触发（无长驻定时任务）。
 */

export const EmergencyAccessStatus = {
  Invited: 0,
  Accepted: 1,
  Confirmed: 2,
  RecoveryInitiated: 3,
  RecoveryApproved: 4,
} as const;

export const EmergencyAccessType = {
  View: 0,
  Takeover: 1,
} as const;

export const EMERGENCY_ACCESS_TIMEOUT_MIN_DAYS = 1;
export const EMERGENCY_ACCESS_TIMEOUT_MAX_DAYS = 90;

export interface EmergencyAccessRecord {
  uuid: string;
  grantor_uuid: string;
  grantee_uuid: string | null;
  email: string | null;
  key_encrypted: string | null;
  atype: number;
  status: number;
  wait_time_days: number;
  recovery_initiated_at: string | null;
  last_notification_at: string | null;
  created_at: string;
  updated_at: string;
}

const EMERGENCY_ACCESS_COLUMNS = `uuid, grantor_uuid, grantee_uuid, email, key_encrypted,
  atype, status, wait_time_days, recovery_initiated_at, last_notification_at,
  created_at, updated_at`;

/** Vaultwarden `EmergencyAccess::to_json`。 */
export function toEmergencyAccessJson(record: EmergencyAccessRecord): Record<string, unknown> {
  return {
    id: record.uuid,
    status: record.status,
    type: record.atype,
    waitTimeDays: record.wait_time_days,
    object: "emergencyAccess",
  };
}

/** 邀请人视角（trusted 列表 / GET 详情）。 */
export function toEmergencyGranteeDetailsJson(
  record: EmergencyAccessRecord,
  grantee: UserRecord
): Record<string, unknown> {
  return {
    id: record.uuid,
    status: record.status,
    type: record.atype,
    waitTimeDays: record.wait_time_days,
    granteeId: grantee.uuid,
    email: grantee.email,
    name: grantee.name,
    avatarColor: grantee.avatar_color ?? null,
    object: "emergencyAccessGranteeDetails",
  };
}

/**
 * 邀请人视角：被邀请邮箱尚未注册（grantee_uuid 仍为空）时的占位详情。
 * 与已注册被邀请人保持同一 object 形状，避免客户端列表丢失待处理邀请。
 */
export function toEmergencyPendingGranteeDetailsJson(
  record: EmergencyAccessRecord
): Record<string, unknown> {
  return {
    id: record.uuid,
    status: record.status,
    type: record.atype,
    waitTimeDays: record.wait_time_days,
    granteeId: null,
    email: record.email,
    name: "",
    avatarColor: null,
    object: "emergencyAccessGranteeDetails",
  };
}

/** 被授权人视角（granted 列表）。 */
export function toEmergencyGrantorDetailsJson(
  record: EmergencyAccessRecord,
  grantor: UserRecord
): Record<string, unknown> {
  return {
    id: record.uuid,
    status: record.status,
    type: record.atype,
    waitTimeDays: record.wait_time_days,
    grantorId: grantor.uuid,
    email: grantor.email,
    name: grantor.name,
    avatarColor: grantor.avatar_color ?? null,
    object: "emergencyAccessGrantorDetails",
  };
}

/** 等待期截止时间（毫秒）；缺少发起时间或天数越界时返回 null。 */
export function emergencyDeadlineMs(record: EmergencyAccessRecord): number | null {
  if (
    record.recovery_initiated_at === null ||
    !Number.isInteger(record.wait_time_days) ||
    record.wait_time_days < EMERGENCY_ACCESS_TIMEOUT_MIN_DAYS ||
    record.wait_time_days > EMERGENCY_ACCESS_TIMEOUT_MAX_DAYS
  ) {
    return null;
  }
  const initiated = Date.parse(record.recovery_initiated_at);
  if (Number.isNaN(initiated)) {
    return null;
  }
  return initiated + record.wait_time_days * 24 * 60 * 60_000;
}

/**
 * 是否已到等待期。Vaultwarden 由 `emergency_request_timeout_job` 自动把
 * RecoveryInitiated 提升为 RecoveryApproved；Workers 无定时任务，因此在
 * 读取/操作路径惰性提升。
 */
export function isRecoveryTimeoutElapsed(
  record: EmergencyAccessRecord,
  nowMs: number = Date.now()
): boolean {
  if (record.status !== EmergencyAccessStatus.RecoveryInitiated) {
    return false;
  }
  const deadline = emergencyDeadlineMs(record);
  return deadline !== null && deadline <= nowMs;
}

/** 核心权限判定：请求人必须是 grantee、状态已批准、访问类型匹配。 */
export function isValidEmergencyRequest(
  record: EmergencyAccessRecord,
  userId: string,
  requestedType: number
): boolean {
  return (
    record.status === EmergencyAccessStatus.RecoveryApproved &&
    record.grantee_uuid === userId &&
    record.atype === requestedType
  );
}

export async function findEmergencyAccessById(
  db: D1Database,
  uuid: string
): Promise<EmergencyAccessRecord | null> {
  return await db
    .prepare(`SELECT ${EMERGENCY_ACCESS_COLUMNS} FROM emergency_access WHERE uuid = ?`)
    .bind(uuid)
    .first<EmergencyAccessRecord>();
}

export async function findEmergencyAccessByGrantor(
  db: D1Database,
  uuid: string,
  grantorUuid: string
): Promise<EmergencyAccessRecord | null> {
  return await db
    .prepare(
      `SELECT ${EMERGENCY_ACCESS_COLUMNS}
         FROM emergency_access WHERE uuid = ? AND grantor_uuid = ?`
    )
    .bind(uuid, grantorUuid)
    .first<EmergencyAccessRecord>();
}

export async function findEmergencyAccessByGrantee(
  db: D1Database,
  uuid: string,
  granteeUuid: string
): Promise<EmergencyAccessRecord | null> {
  return await db
    .prepare(
      `SELECT ${EMERGENCY_ACCESS_COLUMNS}
         FROM emergency_access WHERE uuid = ? AND grantee_uuid = ?`
    )
    .bind(uuid, granteeUuid)
    .first<EmergencyAccessRecord>();
}

export async function findEmergencyAccessByGrantorAndGrantee(
  db: D1Database,
  grantorUuid: string,
  granteeUuid: string | null,
  email: string
): Promise<EmergencyAccessRecord | null> {
  return await db
    .prepare(
      `SELECT ${EMERGENCY_ACCESS_COLUMNS}
         FROM emergency_access
        WHERE grantor_uuid = ? AND (grantee_uuid = ? OR email = ?)`
    )
    .bind(grantorUuid, granteeUuid, email)
    .first<EmergencyAccessRecord>();
}

export async function listEmergencyAccessByGrantor(
  db: D1Database,
  grantorUuid: string
): Promise<EmergencyAccessRecord[]> {
  const { results } = await db
    .prepare(
      `SELECT ${EMERGENCY_ACCESS_COLUMNS}
         FROM emergency_access WHERE grantor_uuid = ? ORDER BY created_at DESC`
    )
    .bind(grantorUuid)
    .all<EmergencyAccessRecord>();
  return results;
}

export async function listEmergencyAccessByGrantee(
  db: D1Database,
  granteeUuid: string
): Promise<EmergencyAccessRecord[]> {
  const { results } = await db
    .prepare(
      `SELECT ${EMERGENCY_ACCESS_COLUMNS}
         FROM emergency_access WHERE grantee_uuid = ? ORDER BY created_at DESC`
    )
    .bind(granteeUuid)
    .all<EmergencyAccessRecord>();
  return results;
}

export interface NewEmergencyAccessInput {
  grantorUuid: string;
  granteeUuid: string | null;
  email: string | null;
  type: number;
  waitTimeDays: number;
}

export async function createEmergencyAccess(
  db: D1Database,
  input: NewEmergencyAccessInput
): Promise<EmergencyAccessRecord> {
  const uuid = crypto.randomUUID();
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO emergency_access
        (uuid, grantor_uuid, grantee_uuid, email, key_encrypted, atype, status,
         wait_time_days, recovery_initiated_at, last_notification_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, NULL, ?, 0, ?, NULL, NULL, ?, ?)`
    )
    .bind(
      uuid,
      input.grantorUuid,
      input.granteeUuid,
      input.email,
      input.type,
      input.waitTimeDays,
      now,
      now
    )
    .run();
  const record = await findEmergencyAccessById(db, uuid);
  if (!record) {
    throw new Error("紧急访问创建后无法读取");
  }
  return record;
}

/** 保存完整记录（内部状态机使用；updated_at 自动推进）。 */
export async function saveEmergencyAccess(
  db: D1Database,
  record: EmergencyAccessRecord
): Promise<EmergencyAccessRecord> {
  const now = new Date().toISOString();
  const next: EmergencyAccessRecord = { ...record, updated_at: now };
  await db
    .prepare(
      `UPDATE emergency_access
          SET grantor_uuid = ?, grantee_uuid = ?, email = ?, key_encrypted = ?,
              atype = ?, status = ?, wait_time_days = ?, recovery_initiated_at = ?,
              last_notification_at = ?, updated_at = ?
        WHERE uuid = ?`
    )
    .bind(
      next.grantor_uuid,
      next.grantee_uuid,
      next.email,
      next.key_encrypted,
      next.atype,
      next.status,
      next.wait_time_days,
      next.recovery_initiated_at,
      next.last_notification_at,
      next.updated_at,
      next.uuid
    )
    .run();
  return next;
}

export async function deleteEmergencyAccess(db: D1Database, uuid: string): Promise<void> {
  await db.prepare("DELETE FROM emergency_access WHERE uuid = ?").bind(uuid).run();
}

/**
 * 等待期结束后惰性批准。并发情况下只有一个请求能完成状态迁移；
 * 其余请求重新读取已批准记录。
 */
export async function promoteTimedOutRecovery(
  db: D1Database,
  record: EmergencyAccessRecord,
  nowMs: number = Date.now()
): Promise<EmergencyAccessRecord> {
  if (!isRecoveryTimeoutElapsed(record, nowMs)) {
    return record;
  }
  const now = new Date(nowMs).toISOString();
  await db
    .prepare(
      `UPDATE emergency_access SET status = ?, updated_at = ?
        WHERE uuid = ? AND status = ?`
    )
    .bind(
      EmergencyAccessStatus.RecoveryApproved,
      now,
      record.uuid,
      EmergencyAccessStatus.RecoveryInitiated
    )
    .run();
  return (await findEmergencyAccessById(db, record.uuid)) ?? { ...record, status: EmergencyAccessStatus.RecoveryApproved };
}

// ---------------------------------------------------------------------------
// 邀请 token
// ---------------------------------------------------------------------------

export interface EmergencyInviteClaims {
  emerId: string;
  email: string;
  grantorName: string;
  grantorEmail: string;
  exp: number;
}

const EMAIL_INVITE_TTL_SECONDS = 7 * 24 * 60 * 60;

export async function signEmergencyInviteToken(
  secret: string,
  claims: Omit<EmergencyInviteClaims, "exp">,
  nowMs: number = Date.now()
): Promise<string> {
  const payload: EmergencyInviteClaims = {
    ...claims,
    exp: Math.floor(nowMs / 1000) + EMAIL_INVITE_TTL_SECONDS,
  };
  const encoded = utf8ToBase64Url(JSON.stringify(payload));
  const signature = await hmacSha256(secret, encoded);
  return `${encoded}.${toBase64Url(signature)}`;
}

export async function verifyEmergencyInviteToken(
  secret: string,
  token: string,
  nowMs: number = Date.now()
): Promise<EmergencyInviteClaims | null> {
  const parts = token.split(".");
  const [encoded, signaturePart] = parts;
  if (parts.length !== 2 || !encoded || !signaturePart) {
    return null;
  }
  const expected = await hmacSha256(secret, encoded);
  let provided: Uint8Array;
  try {
    provided = fromBase64Url(signaturePart);
  } catch {
    return null;
  }
  if (!constantTimeEqual(expected, provided)) {
    return null;
  }
  try {
    const claims = JSON.parse(base64UrlToUtf8(encoded)) as EmergencyInviteClaims;
    if (
      typeof claims.emerId !== "string" ||
      typeof claims.email !== "string" ||
      typeof claims.grantorName !== "string" ||
      typeof claims.grantorEmail !== "string" ||
      typeof claims.exp !== "number" ||
      claims.exp <= Math.floor(nowMs / 1000)
    ) {
      return null;
    }
    return claims;
  } catch {
    return null;
  }
}
