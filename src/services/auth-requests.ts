import { constantTimeEqual, fromHex, sha256Hex } from "../lib/crypto";
import { formatDate, formatDateRequired } from "../lib/dates";

/**
 * Auth Requests（设备授权）数据访问层。
 *
 * 流程与 Vaultwarden 一致：
 * 1. 新设备未登录时 `POST /api/auth-requests`，携带 email/deviceIdentifier/
 *    publicKey/accessCode；
 * 2. 已登录设备轮询 `/pending`，批准后把加密的 userKey 与 masterPasswordHash
 *    写入请求；
 * 3. 新设备用 accessCode 轮询 `/:id/response` 或直接走 token 端点登录。
 *
 * accessCode 在库中只保存 SHA-256 摘要；比较时使用常量时间比较。
 */

/** Auth Request 有效期：Vaultwarden 由定时任务清理 15 分钟前的记录。 */
export const AUTH_REQUEST_TTL_MINUTES = 15;
/** 批准后可用于登录的时间窗口（Vaultwarden identity.rs 为 5 分钟）。 */
export const AUTH_REQUEST_LOGIN_TTL_MINUTES = 5;

export interface AuthRequestRecord {
  uuid: string;
  user_uuid: string;
  device_uuid: string;
  type: number;
  access_code: string;
  public_key: string;
  request_approved: number;
  approved_at: string | null;
  key: string | null;
  master_password_hash: string | null;
  response_device_uuid: string | null;
  authentication_date: string | null;
  created_at: string;
  updated_at: string;
  ip: string;
}

export interface NewAuthRequestInput {
  userUuid: string;
  deviceUuid: string;
  type: number;
  accessCode: string;
  publicKey: string;
  ip: string;
}

const AUTH_REQUEST_COLUMNS = `uuid, user_uuid, device_uuid, type, access_code, public_key,
  request_approved, approved_at, key, master_password_hash, response_device_uuid,
  authentication_date, created_at, updated_at, ip`;

/** Vaultwarden `DeviceType` 名称；未知类型回退 Unknown Browser。 */
const DEVICE_TYPE_NAMES: Readonly<Record<number, string>> = {
  0: "Android",
  1: "iOS",
  2: "Chrome Extension",
  3: "Firefox Extension",
  4: "Opera Extension",
  5: "Edge Extension",
  6: "Windows",
  7: "macOS",
  8: "Linux",
  9: "Chrome",
  10: "Firefox",
  11: "Opera",
  12: "Edge",
  13: "Internet Explorer",
  14: "Unknown Browser",
  15: "Android",
  16: "UWP",
  17: "Safari",
  18: "Vivaldi",
  19: "Vivaldi Extension",
  20: "Safari Extension",
  21: "SDK",
  22: "Server",
  23: "Windows CLI",
  24: "macOS CLI",
  25: "Linux CLI",
  26: "DuckDuckGo",
};

export function deviceTypeName(type: number): string {
  return DEVICE_TYPE_NAMES[type] ?? "Unknown Browser";
}

/** 把客户端 accessCode 转为入库摘要。 */
export async function hashAuthAccessCode(accessCode: string): Promise<string> {
  return await sha256Hex(accessCode);
}

/** 常量时间校验 accessCode。 */
export async function checkAuthAccessCode(
  record: AuthRequestRecord,
  accessCode: string
): Promise<boolean> {
  const candidate = await hashAuthAccessCode(accessCode);
  const expectedBytes = fromHex(record.access_code);
  const candidateBytes = fromHex(candidate);
  if (expectedBytes.length === 0 || expectedBytes.length !== candidateBytes.length) {
    return false;
  }
  return constantTimeEqual(expectedBytes, candidateBytes);
}

/** 请求整体已过期（创建超过 15 分钟）；过期记录不可再批准/轮询/登录。 */
export function isAuthRequestExpired(
  record: Pick<AuthRequestRecord, "created_at">,
  nowMs: number = Date.now()
): boolean {
  const created = Date.parse(record.created_at);
  if (Number.isNaN(created)) {
    return true;
  }
  return nowMs - created >= AUTH_REQUEST_TTL_MINUTES * 60_000;
}

/** 批准后可登录窗口（5 分钟）。 */
export function isAuthRequestLoginWindowExpired(
  record: Pick<AuthRequestRecord, "created_at">,
  nowMs: number = Date.now()
): boolean {
  const created = Date.parse(record.created_at);
  if (Number.isNaN(created)) {
    return true;
  }
  return nowMs - created >= AUTH_REQUEST_LOGIN_TTL_MINUTES * 60_000;
}

/**
 * 登录前置校验（与 Vaultwarden password_login 一致）：
 * 已批准、未使用、未过期、IP 匹配、accessCode 匹配。
 */
export async function isAuthRequestLoginValid(
  record: AuthRequestRecord,
  accessCode: string,
  ip: string,
  nowMs: number = Date.now()
): Promise<boolean> {
  return (
    record.request_approved === 1 &&
    record.authentication_date === null &&
    !isAuthRequestExpired(record, nowMs) &&
    !isAuthRequestLoginWindowExpired(record, nowMs) &&
    record.ip === ip &&
    (await checkAuthAccessCode(record, accessCode))
  );
}

/** `AuthRequest::to_json` 的严格对应；origin 为当前请求 origin。 */
export function toAuthRequestJson(
  record: AuthRequestRecord,
  origin: string
): Record<string, unknown> {
  return {
    id: record.uuid,
    publicKey: record.public_key,
    requestDeviceIdentifier: record.device_uuid,
    requestDeviceTypeValue: record.type,
    requestDeviceType: deviceTypeName(record.type),
    requestIpAddress: record.ip,
    key: record.key,
    masterPasswordHash: record.master_password_hash,
    creationDate: formatDateRequired(record.created_at),
    responseDate: formatDate(record.approved_at),
    requestApproved: record.request_approved === 1,
    origin,
    object: "auth-request",
  };
}

/** 清理当前用户（或全局）过期记录；服务端无定时任务，读路径惰性清理。 */
export async function purgeExpiredAuthRequests(
  db: D1Database,
  userUuid?: string,
  nowMs: number = Date.now()
): Promise<void> {
  const cutoff = new Date(nowMs - AUTH_REQUEST_TTL_MINUTES * 60_000).toISOString();
  if (userUuid) {
    await db
      .prepare("DELETE FROM auth_requests WHERE created_at < ? AND user_uuid = ?")
      .bind(cutoff, userUuid)
      .run();
    return;
  }
  await db.prepare("DELETE FROM auth_requests WHERE created_at < ?").bind(cutoff).run();
}

export async function createAuthRequest(
  db: D1Database,
  input: NewAuthRequestInput
): Promise<AuthRequestRecord> {
  const uuid = crypto.randomUUID();
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO auth_requests
        (uuid, user_uuid, device_uuid, type, access_code, public_key,
         request_approved, approved_at, key, master_password_hash,
         response_device_uuid, authentication_date, created_at, updated_at, ip)
       VALUES (?, ?, ?, ?, ?, ?, 0, NULL, NULL, NULL, NULL, NULL, ?, ?, ?)`
    )
    .bind(
      uuid,
      input.userUuid,
      input.deviceUuid,
      input.type,
      await hashAuthAccessCode(input.accessCode),
      input.publicKey,
      now,
      now,
      input.ip
    )
    .run();

  const record = await findAuthRequestById(db, uuid);
  if (!record) {
    throw new Error("Auth request 创建后无法读取");
  }
  return record;
}

export async function findAuthRequestById(
  db: D1Database,
  uuid: string
): Promise<AuthRequestRecord | null> {
  return await db
    .prepare(`SELECT ${AUTH_REQUEST_COLUMNS} FROM auth_requests WHERE uuid = ?`)
    .bind(uuid)
    .first<AuthRequestRecord>();
}

export async function findAuthRequestByIdAndUser(
  db: D1Database,
  uuid: string,
  userUuid: string
): Promise<AuthRequestRecord | null> {
  return await db
    .prepare(
      `SELECT ${AUTH_REQUEST_COLUMNS} FROM auth_requests WHERE uuid = ? AND user_uuid = ?`
    )
    .bind(uuid, userUuid)
    .first<AuthRequestRecord>();
}

/** 当前用户待处理请求（不含已批准、不含过期）。 */
export async function listPendingAuthRequests(
  db: D1Database,
  userUuid: string,
  nowMs: number = Date.now()
): Promise<AuthRequestRecord[]> {
  const cutoff = new Date(nowMs - AUTH_REQUEST_TTL_MINUTES * 60_000).toISOString();
  const { results } = await db
    .prepare(
      `SELECT ${AUTH_REQUEST_COLUMNS}
         FROM auth_requests
        WHERE user_uuid = ? AND request_approved = 0 AND created_at >= ?
        ORDER BY created_at DESC`
    )
    .bind(userUuid, cutoff)
    .all<AuthRequestRecord>();
  return results;
}

/**
 * 批准请求。使用条件 UPDATE 防止并发重复批准（一次批准只能写入一次结果）。
 */
export async function approveAuthRequest(
  db: D1Database,
  uuid: string,
  input: { key: string; masterPasswordHash: string; responseDeviceUuid: string }
): Promise<boolean> {
  const now = new Date().toISOString();
  const result = await db
    .prepare(
      `UPDATE auth_requests
          SET request_approved = 1, approved_at = ?, key = ?,
              master_password_hash = ?, response_device_uuid = ?, updated_at = ?
        WHERE uuid = ? AND request_approved = 0`
    )
    .bind(now, input.key, input.masterPasswordHash, input.responseDeviceUuid, now, uuid)
    .run();
  return result.meta.changes > 0;
}

export async function deleteAuthRequest(db: D1Database, uuid: string): Promise<void> {
  await db.prepare("DELETE FROM auth_requests WHERE uuid = ?").bind(uuid).run();
}

/**
 * 标记请求已被用于登录（一次性）。返回 false 表示已被使用或记录不存在。
 */
export async function markAuthRequestUsed(
  db: D1Database,
  uuid: string
): Promise<boolean> {
  const now = new Date().toISOString();
  const result = await db
    .prepare(
      `UPDATE auth_requests
          SET authentication_date = ?, updated_at = ?
        WHERE uuid = ? AND authentication_date IS NULL`
    )
    .bind(now, now, uuid)
    .run();
  return result.meta.changes > 0;
}
