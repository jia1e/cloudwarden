import type { AppBindings } from "../env";
import { fromBase64Url, toBase64Url } from "../lib/base64";
import { constantTimeEqual, randomBytes } from "../lib/crypto";
import { formatDate, formatDateRequired } from "../lib/dates";
import { ApiError } from "../lib/errors";
import { verifyAccessToken, signAccessToken } from "../lib/jwt";
import { getDisplaySize, sendMaxBytes, sendUserQuotaBytes } from "../lib/limits";
import { deleteR2Prefix } from "./r2";
import { touchUserRevision } from "./users";

/** `sends` 表行（迁移 0005 + 0006）。 */
export interface SendRow {
  uuid: string;
  user_uuid: string;
  name: string;
  notes: string | null;
  atype: number;
  auth_type: number;
  data: string;
  akey: string;
  password_hash: string | null;
  password_salt: string | null;
  password_iter: number | null;
  max_access_count: number | null;
  access_count: number;
  disabled: number;
  hide_email: number;
  emails: string | null;
  expiration_date: string | null;
  deletion_date: string;
  created_at: string;
  updated_at: string;
  revision_date: string;
}

/** 新建 Send 的字段；uuid/时间戳/计数由服务端生成。 */
export interface SendCreateValues {
  name: string;
  notes: string | null;
  atype: number;
  authType: number;
  data: string;
  akey: string;
  passwordHash: string | null;
  passwordSalt: string | null;
  passwordIter: number | null;
  maxAccessCount: number | null;
  emails: string | null;
  expirationDate: string | null;
  deletionDate: string;
  disabled: number;
  hideEmail: number;
}

/** 更新 Send 时的完整可写字段。 */
export type SendUpdateValues = Omit<SendCreateValues, "atype">;

export const SEND_TYPE_TEXT = 0;
export const SEND_TYPE_FILE = 1;

export const SEND_AUTH_EMAIL = 0;
export const SEND_AUTH_PASSWORD = 1;
export const SEND_AUTH_NONE = 2;

export const SEND_PASSWORD_ITERATIONS = 100_000;
export const SEND_ACCESS_TOKEN_TTL_SECONDS = 120;

/** Send 文件 id 与 Vaultwarden 一致：64 位小写 hex（32 字节）。 */
export function generateSendFileId(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let hex = "";
  for (const byte of bytes) {
    hex += byte.toString(16).padStart(2, "0");
  }
  return hex;
}

/** 文件 Send 的 R2 key：sends/{userUuid}/{sendId}/{fileId}。 */
export function sendFileR2Key(userUuid: string, sendId: string, fileId: string): string {
  return `sends/${userUuid}/${sendId}/${fileId}`;
}

export function sendR2Prefix(userUuid: string, sendId: string): string {
  return `sends/${userUuid}/${sendId}/`;
}

function nextTimestamp(previous: string | null): string {
  const previousMs = previous === null ? Number.NaN : Date.parse(previous);
  const now = Date.now();
  const nextMs = Number.isNaN(previousMs) ? now : Math.max(now, previousMs + 1);
  return new Date(nextMs).toISOString();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function lcaseFirst(key: string): string {
  if (key.length === 0) {
    return key;
  }
  // Vaultwarden 的 LowerCase 转换对 ssn 做特殊处理（Identity 密码字段）。
  if (key.toLowerCase() === "ssn") {
    return "ssn";
  }
  return `${key[0]!.toLowerCase()}${key.slice(1)}`;
}

/** 模拟 Vaultwarden `LowerCase<Value>`：递归地把 JSON key 首字母小写。 */
function lowercaseKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(lowercaseKeys);
  }
  if (isRecord(value)) {
    const result: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(value)) {
      result[lcaseFirst(key)] = lowercaseKeys(inner);
    }
    return result;
  }
  return value;
}

/**
 * Send 的 `data` 转为响应对象；移动端要求 size 为字符串（Vaultwarden 行为）。
 * JSON 解析失败/非对象时返回 null，序列化为 null。
 */
export function sendDataForJson(data: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(data);
    if (!isRecord(parsed)) {
      return null;
    }
    const normalized = lowercaseKeys(parsed) as Record<string, unknown>;
    if (typeof normalized.size === "number") {
      normalized.size = String(normalized.size);
    }
    return normalized;
  } catch {
    return null;
  }
}

function uuidToBytes(uuid: string): Uint8Array | null {
  const hex = uuid.replace(/-/gu, "");
  if (hex.length !== 32 || !/^[0-9a-fA-F]+$/u.test(hex)) {
    return null;
  }
  const bytes = new Uint8Array(16);
  for (let index = 0; index < 16; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

function bytesToUuid(bytes: Uint8Array): string {
  let hex = "";
  for (const byte of bytes) {
    hex += byte.toString(16).padStart(2, "0");
  }
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** accessId：UUID 字节的 Base64URL（无填充），与 Vaultwarden 一致。 */
export function accessIdForUuid(uuid: string): string {
  const bytes = uuidToBytes(uuid);
  return bytes === null ? "" : toBase64Url(bytes);
}

/** accessId 反解为 UUID 字符串；非法输入返回 null。 */
export function uuidFromAccessId(accessId: string): string | null {
  try {
    const bytes = fromBase64Url(accessId);
    return bytes.length === 16 ? bytesToUuid(bytes) : null;
  } catch {
    return null;
  }
}

async function pbkdf2(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    { name: "PBKDF2" },
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
    key,
    256
  );
  return new Uint8Array(bits);
}

/** Vaultwarden Send 密码方案：PBKDF2-HMAC-SHA256，100000 次，64 字节盐。 */
export async function hashSendPassword(password: string): Promise<{
  hash: string;
  salt: string;
  iterations: number;
}> {
  const salt = randomBytes(64);
  const hash = await pbkdf2(password, salt, SEND_PASSWORD_ITERATIONS);
  return {
    hash: toBase64Url(hash),
    salt: toBase64Url(salt),
    iterations: SEND_PASSWORD_ITERATIONS,
  };
}

export async function verifySendPassword(row: SendRow, password: string): Promise<boolean> {
  if (!row.password_hash || !row.password_salt || !row.password_iter) {
    return false;
  }
  try {
    const salt = fromBase64Url(row.password_salt);
    const expected = fromBase64Url(row.password_hash);
    const actual = await pbkdf2(password, salt, row.password_iter);
    return constantTimeEqual(actual, expected);
  } catch {
    return false;
  }
}

/** Send 是否在有效期内：未禁用、未过 expirationDate、未过 deletionDate。 */
export function isSendAccessible(row: SendRow, now = Date.now()): boolean {
  if (row.disabled === 1) {
    return false;
  }
  if (row.expiration_date !== null) {
    const expires = Date.parse(row.expiration_date);
    if (!Number.isNaN(expires) && now >= expires) {
      return false;
    }
  }
  const deletes = Date.parse(row.deletion_date);
  return Number.isNaN(deletes) || now < deletes;
}

export function hasReachedMaxAccess(row: SendRow): boolean {
  return row.max_access_count !== null && row.access_count >= row.max_access_count;
}

/** 完整 Send JSON，严格对齐 Vaultwarden `Send::to_json`。 */
export function toSendJson(row: SendRow): Record<string, unknown> {
  const data = sendDataForJson(row.data);
  return {
    id: row.uuid,
    accessId: accessIdForUuid(row.uuid),
    type: row.atype,
    name: row.name,
    notes: row.notes,
    text: row.atype === SEND_TYPE_TEXT ? data : null,
    file: row.atype === SEND_TYPE_FILE ? data : null,
    key: row.akey,
    maxAccessCount: row.max_access_count,
    accessCount: row.access_count,
    password: row.password_hash,
    authType: row.auth_type,
    disabled: row.disabled === 1,
    hideEmail: row.hide_email === 1,
    emails: row.emails,
    revisionDate: formatDateRequired(row.revision_date),
    expirationDate: formatDate(row.expiration_date),
    deletionDate: formatDateRequired(row.deletion_date),
    object: "send",
  };
}

/** 匿名访问响应，严格对齐 Vaultwarden `Send::to_json_access`（不泄露邮箱）。 */
export function toSendAccessJson(
  row: SendRow,
  creatorIdentifier: string | null
): Record<string, unknown> {
  const data = sendDataForJson(row.data);
  return {
    id: accessIdForUuid(row.uuid),
    type: row.atype,
    name: row.name,
    text: row.atype === SEND_TYPE_TEXT ? data : null,
    file: row.atype === SEND_TYPE_FILE ? data : null,
    expirationDate: formatDate(row.expiration_date),
    creatorIdentifier,
    object: "send-access",
  };
}

export async function findSendByUuid(db: D1Database, uuid: string): Promise<SendRow | null> {
  return await db.prepare("SELECT * FROM sends WHERE uuid = ?").bind(uuid).first<SendRow>();
}

export async function findSendByUuidAndUser(
  db: D1Database,
  uuid: string,
  userUuid: string
): Promise<SendRow | null> {
  return await db
    .prepare("SELECT * FROM sends WHERE uuid = ? AND user_uuid = ?")
    .bind(uuid, userUuid)
    .first<SendRow>();
}

export async function listSendRows(db: D1Database, userUuid: string): Promise<SendRow[]> {
  const { results } = await db
    .prepare("SELECT * FROM sends WHERE user_uuid = ? ORDER BY revision_date DESC, uuid ASC")
    .bind(userUuid)
    .all<SendRow>();
  return results;
}

export async function insertSendRow(
  db: D1Database,
  userUuid: string,
  values: SendCreateValues
): Promise<SendRow> {
  const now = new Date().toISOString();
  const row: SendRow = {
    uuid: crypto.randomUUID(),
    user_uuid: userUuid,
    name: values.name,
    notes: values.notes,
    atype: values.atype,
    auth_type: values.authType,
    data: values.data,
    akey: values.akey,
    password_hash: values.passwordHash,
    password_salt: values.passwordSalt,
    password_iter: values.passwordIter,
    max_access_count: values.maxAccessCount,
    access_count: 0,
    disabled: values.disabled,
    hide_email: values.hideEmail,
    emails: values.emails,
    expiration_date: values.expirationDate,
    deletion_date: values.deletionDate,
    created_at: now,
    updated_at: now,
    revision_date: now,
  };
  await db
    .prepare(
      `INSERT INTO sends (
         uuid, user_uuid, name, notes, atype, auth_type, data, akey,
         password_hash, password_salt, password_iter,
         max_access_count, access_count, disabled, hide_email, emails,
         expiration_date, deletion_date, created_at, updated_at, revision_date
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      row.uuid,
      row.user_uuid,
      row.name,
      row.notes,
      row.atype,
      row.auth_type,
      row.data,
      row.akey,
      row.password_hash,
      row.password_salt,
      row.password_iter,
      row.max_access_count,
      row.access_count,
      row.disabled,
      row.hide_email,
      row.emails,
      row.expiration_date,
      row.deletion_date,
      row.created_at,
      row.updated_at,
      row.revision_date
    )
    .run();
  await touchUserRevision(db, userUuid);
  return row;
}

export async function updateSendRow(
  db: D1Database,
  existing: SendRow,
  values: SendUpdateValues
): Promise<SendRow> {
  const now = nextTimestamp(existing.revision_date);
  await db
    .prepare(
      `UPDATE sends
          SET name = ?, notes = ?, auth_type = ?, data = ?, akey = ?,
              password_hash = ?, password_salt = ?, password_iter = ?,
              max_access_count = ?, disabled = ?, hide_email = ?, emails = ?,
              expiration_date = ?, deletion_date = ?, updated_at = ?, revision_date = ?
        WHERE uuid = ? AND user_uuid = ?`
    )
    .bind(
      values.name,
      values.notes,
      values.authType,
      values.data,
      values.akey,
      values.passwordHash,
      values.passwordSalt,
      values.passwordIter,
      values.maxAccessCount,
      values.disabled,
      values.hideEmail,
      values.emails,
      values.expirationDate,
      values.deletionDate,
      now,
      now,
      existing.uuid,
      existing.user_uuid
    )
    .run();
  await touchUserRevision(db, existing.user_uuid);
  return {
    ...existing,
    name: values.name,
    notes: values.notes,
    auth_type: values.authType,
    data: values.data,
    akey: values.akey,
    password_hash: values.passwordHash,
    password_salt: values.passwordSalt,
    password_iter: values.passwordIter,
    max_access_count: values.maxAccessCount,
    disabled: values.disabled,
    hide_email: values.hideEmail,
    emails: values.emails,
    expiration_date: values.expirationDate,
    deletion_date: values.deletionDate,
    updated_at: now,
    revision_date: now,
  };
}

/** 更新 Send 的 data（文件 Send 写入 fileId/size/sizeName 时使用）。 */
export async function updateSendData(
  db: D1Database,
  existing: SendRow,
  data: string
): Promise<SendRow> {
  const now = nextTimestamp(existing.revision_date);
  await db
    .prepare("UPDATE sends SET data = ?, updated_at = ?, revision_date = ? WHERE uuid = ? AND user_uuid = ?")
    .bind(data, now, now, existing.uuid, existing.user_uuid)
    .run();
  await touchUserRevision(db, existing.user_uuid);
  return { ...existing, data, updated_at: now, revision_date: now };
}

/**
 * 原子登记一次访问：仅当未超过 max_access_count 时自增。
 * 返回 null 表示已达上限（并发下也不会超发）。
 */
export async function registerSendAccess(
  db: D1Database,
  row: SendRow
): Promise<SendRow | null> {
  const now = nextTimestamp(row.revision_date);
  const result = await db
    .prepare(
      `UPDATE sends
          SET access_count = access_count + 1, updated_at = ?, revision_date = ?
        WHERE uuid = ?
          AND (max_access_count IS NULL OR access_count < max_access_count)`
    )
    .bind(now, now, row.uuid)
    .run();
  if ((result.meta.changes ?? 0) === 0) {
    return null;
  }
  await touchUserRevision(db, row.user_uuid);
  return { ...row, access_count: row.access_count + 1, updated_at: now, revision_date: now };
}

export async function deleteSendRow(db: D1Database, row: SendRow): Promise<void> {
  await db.prepare("DELETE FROM sends WHERE uuid = ? AND user_uuid = ?").bind(row.uuid, row.user_uuid).run();
  await touchUserRevision(db, row.user_uuid);
}

/**
 * 写入 Send 文件；R2 失败时回滚 Send 元数据与已写入对象（任务要求）。
 */
export async function storeSendFileBytes(
  bucket: R2Bucket,
  db: D1Database,
  row: SendRow,
  fileId: string,
  bytes: ArrayBuffer
): Promise<void> {
  const key = sendFileR2Key(row.user_uuid, row.uuid, fileId);
  try {
    await bucket.put(key, bytes, {
      httpMetadata: { contentType: "application/octet-stream" },
    });
  } catch (error) {
    await deleteSendObjects(bucket, row);
    await deleteSendRow(db, row);
    throw error;
  }
}

/** 删除 Send 的 R2 文件目录（删除 Send 前调用）。 */
export async function deleteSendObjects(bucket: R2Bucket | undefined, row: SendRow): Promise<void> {
  if (bucket) {
    await deleteR2Prefix(bucket, sendR2Prefix(row.user_uuid, row.uuid));
  }
}

/** 删除用户全部 Send 文件目录（删除账户前调用）。 */
export async function deleteSendObjectsForUser(
  bucket: R2Bucket | undefined,
  userUuid: string
): Promise<void> {
  if (bucket) {
    await deleteR2Prefix(bucket, `sends/${userUuid}/`);
  }
}

export interface SendFileData {
  id: string | null;
  fileName: string | null;
  size: number | null;
  raw: Record<string, unknown> | null;
}

/** 解析文件 Send 的 data；字段缺失/类型错误返回 null 字段。 */
export function sendFileData(row: SendRow): SendFileData {
  const raw = sendDataForJson(row.data);
  if (!raw) {
    return { id: null, fileName: null, size: null, raw: null };
  }
  const id = typeof raw.id === "string" ? raw.id : null;
  const fileName = typeof raw.fileName === "string" ? raw.fileName : null;
  const rawSize = raw.size;
  let size: number | null = null;
  if (typeof rawSize === "number") {
    size = rawSize;
  } else if (typeof rawSize === "string" && /^\d+$/u.test(rawSize)) {
    size = Number.parseInt(rawSize, 10);
  }
  return { id, fileName, size, raw };
}

/** 当前用户文件 Send 已占用字节数（Vaultwarden 按 data.size 汇总）。 */
export async function userSendFileUsage(db: D1Database, userUuid: string): Promise<number> {
  const rows = await listSendRows(db, userUuid);
  let total = 0;
  for (const row of rows) {
    if (row.atype !== SEND_TYPE_FILE) {
      continue;
    }
    const data = sendFileData(row);
    if (data.size !== null && data.size >= 0) {
      total += data.size;
    }
  }
  return total;
}

export function assertSendFileSizeAllowed(env: AppBindings, size: number): void {
  if (!Number.isFinite(size) || size < 0) {
    throw ApiError.badRequest("Send size can't be negative");
  }
  const maxBytes = sendMaxBytes(env);
  if (maxBytes === 0) {
    throw ApiError.badRequest("File uploads are disabled");
  }
  if (size > maxBytes) {
    throw ApiError.badRequest("Send storage limit exceeded with this file");
  }
}

/** 配额校验：left = quota - used；与 Vaultwarden `post_send_file_v2` 一致。 */
export function assertSendQuota(env: AppBindings, used: number, size: number): void {
  const limit = sendUserQuotaBytes(env);
  if (limit === 0) {
    throw ApiError.badRequest("File uploads are disabled");
  }
  const left = limit - used;
  if (left <= 0) {
    throw ApiError.badRequest("Send storage limit reached! Delete some sends to free up space");
  }
  if (size > left) {
    throw ApiError.badRequest("Send storage limit exceeded with this file");
  }
}

/** Send access token 的 issuer，与 Vaultwarden `domain|send` 对齐。 */
export function sendTokenIssuer(origin: string): string {
  return `${origin}|send`;
}

/** 签发短期 Send 访问 token（sub 为 send uuid 或 `${sendUuid}/${fileId}`）。 */
export async function signSendToken(
  secret: string,
  origin: string,
  subject: string,
  ttlSeconds = SEND_ACCESS_TOKEN_TTL_SECONDS
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return await signAccessToken(
    { sub: subject, iat: now, nbf: now, exp: now + ttlSeconds },
    secret,
    sendTokenIssuer(origin)
  );
}

export async function verifySendToken(
  token: string,
  secret: string,
  origin: string
): Promise<{ sub: string; exp: number } | null> {
  const claims = await verifyAccessToken(token, secret);
  if (!claims || claims.iss !== sendTokenIssuer(origin)) {
    return null;
  }
  return { sub: claims.sub, exp: claims.exp };
}

/** Send 文件上传/创建响应体。 */
export function toSendFileUploadJson(row: SendRow, fileId: string): Record<string, unknown> {
  return {
    fileUploadType: 0,
    object: "send-fileUpload",
    url: `/sends/${row.uuid}/file/${fileId}`,
    sendResponse: toSendJson(row),
  };
}

export function toSendFileDownloadJson(
  sendUuid: string,
  fileId: string,
  url: string
): Record<string, unknown> {
  return {
    object: "send-fileDownload",
    id: fileId,
    url,
  };
}
