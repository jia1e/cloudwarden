import type { Context } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { ApiError } from "../lib/errors";
import { getDisplaySize } from "../lib/limits";
import { parseJson } from "../lib/validation";
import {
  SEND_AUTH_EMAIL,
  SEND_AUTH_NONE,
  SEND_AUTH_PASSWORD,
  SEND_TYPE_FILE,
  SEND_TYPE_TEXT,
  assertSendFileSizeAllowed,
  assertSendQuota,
  deleteSendObjects,
  deleteSendRow,
  findSendByUuid,
  findSendByUuidAndUser,
  generateSendFileId,
  hasReachedMaxAccess,
  hashSendPassword,
  insertSendRow,
  isSendAccessible,
  listSendRows,
  registerSendAccess,
  sendFileData,
  sendFileR2Key,
  signSendToken,
  storeSendFileBytes,
  toSendAccessJson,
  toSendFileDownloadJson,
  toSendFileUploadJson,
  toSendJson,
  updateSendData,
  updateSendRow,
  userSendFileUsage,
  verifySendPassword,
  verifySendToken,
  uuidFromAccessId,
  type SendRow,
} from "../services/sends";
import { enforceRateLimit, getClientIp } from "../middleware/rate-limit";
import { getDb } from "../services/db";
import { findUserById, touchUserRevision } from "../services/users";

const SEND_INACCESSIBLE_MSG = "Send does not exist or is no longer available";
const DELETE_AFTER_DAYS = 31;

const numberOrStringSchema = z.union([z.number(), z.string().regex(/^\d+$/u)]);

const sendRequestSchema = z
  .object({
    type: z.number().int(),
    authType: z.number().int(),
    key: z.string().min(1),
    password: z.string().nullable().optional(),
    maxAccessCount: numberOrStringSchema.nullable().optional(),
    expirationDate: z.string().nullable().optional(),
    deletionDate: z.string().min(1),
    disabled: z.boolean(),
    hideEmail: z.boolean().nullable().optional(),
    emails: z.string().nullable().optional(),
    name: z.string().min(1),
    notes: z.string().nullable().optional(),
    text: z.unknown().optional(),
    file: z.unknown().optional(),
    fileLength: numberOrStringSchema.optional(),
    id: z.string().optional(),
  })
  .passthrough();

type SendRequestBody = z.infer<typeof sendRequestSchema>;

const sendAccessBodySchema = z
  .object({
    accessId: z.string().min(1),
    password: z.string().nullable().optional(),
  })
  .passthrough();

function originOf(c: Context<AppEnv>): string {
  return new URL(c.req.url).origin;
}

function requireBucket(c: Context<AppEnv>): R2Bucket {
  const bucket = c.env.ATTACHMENTS;
  if (!bucket) {
    throw new ApiError(503, "文件存储未配置（缺少 ATTACHMENTS R2 绑定）");
  }
  return bucket;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseInteger(value: number | string): number {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw ApiError.badRequest("Invalid send value");
    }
    return Math.trunc(value);
  }
  return Number.parseInt(value, 10);
}

function parseOptionalDate(value: string | null | undefined, message: string): Date | null {
  if (value === null || value === undefined) {
    return null;
  }
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) {
    throw ApiError.badRequest(message);
  }
  return new Date(parsed);
}

/** Vaultwarden 限制：deletionDate 不能超过当前时间 31 天。 */
function assertDeletionDate(deletion: Date): void {
  if (deletion.getTime() > Date.now() + DELETE_AFTER_DAYS * 24 * 60 * 60 * 1000) {
    throw ApiError.badRequest(
      "You cannot have a Send with a deletion date that far into the future. Adjust the Deletion Date to a value less than 31 days from now and try again."
    );
  }
}

function assertNoEmails(body: SendRequestBody): void {
  // 未配置邮件基础设施，与 Vaultwarden mail_enabled=false 时一致。
  if (body.emails !== undefined && body.emails !== null) {
    throw ApiError.badRequest("Email are disabled, cannot send verification code");
  }
}

function assertTypeAndAuth(body: SendRequestBody): void {
  if (body.type !== SEND_TYPE_TEXT && body.type !== SEND_TYPE_FILE) {
    throw ApiError.badRequest("Invalid send type");
  }
  if (
    body.authType !== SEND_AUTH_EMAIL &&
    body.authType !== SEND_AUTH_PASSWORD &&
    body.authType !== SEND_AUTH_NONE
  ) {
    throw ApiError.badRequest("Invalid auth type");
  }
}

/** 序列化 Send data：去掉客户端附带的 response 字段（Vaultwarden 行为）。 */
function serializeSendData(value: unknown): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  let data = value;
  if (isRecord(data)) {
    const clone: Record<string, unknown> = { ...data };
    delete clone.response;
    data = clone;
  }
  return JSON.stringify(data);
}

function maxAccessCountOf(body: SendRequestBody): number | null {
  if (body.maxAccessCount === undefined || body.maxAccessCount === null) {
    return null;
  }
  return parseInteger(body.maxAccessCount);
}

async function passwordFields(
  body: SendRequestBody,
  existing: SendRow | null
): Promise<{
  passwordHash: string | null;
  passwordSalt: string | null;
  passwordIter: number | null;
}> {
  if (body.authType !== SEND_AUTH_PASSWORD) {
    return { passwordHash: null, passwordSalt: null, passwordIter: null };
  }
  if (body.password !== undefined && body.password !== null) {
    const hashed = await hashSendPassword(body.password);
    return {
      passwordHash: hashed.hash,
      passwordSalt: hashed.salt,
      passwordIter: hashed.iterations,
    };
  }
  if (existing?.password_hash) {
    return {
      passwordHash: existing.password_hash,
      passwordSalt: existing.password_salt,
      passwordIter: existing.password_iter,
    };
  }
  // 更新时若既没有旧密码也没有新密码，保存后 Send 将无保护。
  if (existing) {
    throw ApiError.badRequest("A password is required");
  }
  return { passwordHash: null, passwordSalt: null, passwordIter: null };
}

async function findOwnedSend(c: Context<AppEnv>): Promise<SendRow> {
  const user = c.get("user");
  const id = c.req.param("id");
  if (!id) {
    throw ApiError.badRequest("Missing send id");
  }
  const row = await findSendByUuidAndUser(getDb(c), id, user.userId);
  if (!row) {
    throw ApiError.notFound("Send not found");
  }
  return row;
}

/** GET /api/sends：列表（Vaultwarden list 包装）。 */
export async function listSends(c: Context<AppEnv>): Promise<Response> {
  const user = c.get("user");
  const rows = await listSendRows(getDb(c), user.userId);
  return c.json({
    data: rows.map(toSendJson),
    object: "list",
    continuationToken: null,
  });
}

/** GET /api/sends/:id。 */
export async function getSend(c: Context<AppEnv>): Promise<Response> {
  return c.json(toSendJson(await findOwnedSend(c)));
}

/** POST /api/sends：创建文本 Send（文件 Send 必须走 /sends/file/v2）。 */
export async function createTextSend(c: Context<AppEnv>): Promise<Response> {
  const user = c.get("user");
  const body = await parseJson(c, sendRequestSchema);
  assertTypeAndAuth(body);

  if (body.type === SEND_TYPE_FILE) {
    throw ApiError.badRequest("File sends should use /api/sends/file/v2");
  }
  assertNoEmails(body);

  const data = serializeSendData(body.text);
  if (data === null) {
    throw ApiError.badRequest("Send data not provided");
  }
  const deletion = parseOptionalDate(body.deletionDate, "Invalid deletion date");
  assertDeletionDate(deletion!);
  const expiration = parseOptionalDate(body.expirationDate, "Invalid expiration date");
  const password = await passwordFields(body, null);

  const row = await insertSendRow(getDb(c), user.userId, {
    name: body.name,
    notes: body.notes ?? null,
    atype: SEND_TYPE_TEXT,
    authType: body.authType,
    data,
    akey: body.key,
    passwordHash: password.passwordHash,
    passwordSalt: password.passwordSalt,
    passwordIter: password.passwordIter,
    maxAccessCount: maxAccessCountOf(body),
    emails: null,
    expirationDate: expiration?.toISOString() ?? null,
    deletionDate: deletion!.toISOString(),
    disabled: body.disabled ? 1 : 0,
    hideEmail: body.hideEmail === true ? 1 : 0,
  });

  return c.json(toSendJson(row));
}

/** POST /api/sends/file/v2：登记文件 Send 元数据，返回直接上传地址。 */
export async function createFileSend(c: Context<AppEnv>): Promise<Response> {
  const user = c.get("user");
  const db = getDb(c);
  const body = await parseJson(c, sendRequestSchema);
  assertTypeAndAuth(body);

  if (body.type !== SEND_TYPE_FILE) {
    throw ApiError.badRequest("Send content is not a file");
  }
  assertNoEmails(body);

  if (body.fileLength === undefined) {
    throw ApiError.badRequest("Invalid send length");
  }
  const fileLength = parseInteger(body.fileLength);
  assertSendFileSizeAllowed(c.env, fileLength);
  const used = await userSendFileUsage(db, user.userId);
  assertSendQuota(c.env, used, fileLength);

  const baseData = serializeSendData(body.file);
  if (baseData === null) {
    throw ApiError.badRequest("Send data not provided");
  }
  let dataValue: unknown;
  try {
    dataValue = JSON.parse(baseData);
  } catch {
    dataValue = null;
  }
  if (!isRecord(dataValue)) {
    throw ApiError.badRequest("Invalid Send file data");
  }
  const fileId = generateSendFileId();
  const data = {
    ...dataValue,
    id: fileId,
    size: fileLength,
    sizeName: getDisplaySize(fileLength),
  };

  const deletion = parseOptionalDate(body.deletionDate, "Invalid deletion date");
  assertDeletionDate(deletion!);
  const expiration = parseOptionalDate(body.expirationDate, "Invalid expiration date");
  const password = await passwordFields(body, null);

  const row = await insertSendRow(db, user.userId, {
    name: body.name,
    notes: body.notes ?? null,
    atype: SEND_TYPE_FILE,
    authType: body.authType,
    data: JSON.stringify(data),
    akey: body.key,
    passwordHash: password.passwordHash,
    passwordSalt: password.passwordSalt,
    passwordIter: password.passwordIter,
    maxAccessCount: maxAccessCountOf(body),
    emails: null,
    expirationDate: expiration?.toISOString() ?? null,
    deletionDate: deletion!.toISOString(),
    disabled: body.disabled ? 1 : 0,
    hideEmail: body.hideEmail === true ? 1 : 0,
  });

  return c.json(toSendFileUploadJson(row, fileId));
}

/** POST /api/sends/:id/file/:fileId：multipart 上传文件内容。 */
export async function uploadSendFile(c: Context<AppEnv>): Promise<Response> {
  const user = c.get("user");
  const db = getDb(c);
  const bucket = requireBucket(c);
  const row = await findOwnedSend(c);
  const fileId = c.req.param("fileId");
  if (!fileId) {
    throw ApiError.badRequest("Missing file id");
  }

  if (row.atype !== SEND_TYPE_FILE) {
    throw ApiError.badRequest("Send is not a file type send.");
  }
  const data = sendFileData(row);
  if (data.raw === null) {
    throw ApiError.badRequest("Unable to decode send data as json.");
  }

  let body: Record<string, string | File>;
  try {
    body = (await c.req.parseBody()) as Record<string, string | File>;
  } catch {
    throw ApiError.badRequest("Invalid multipart body");
  }
  const preferred = body.data;
  const file =
    preferred instanceof File
      ? preferred
      : Object.values(body).find((value): value is File => value instanceof File);
  if (!(file instanceof File)) {
    console.warn(
      "[cloudwarden] send upload has no file; fields=%s types=%s",
      Object.keys(body).join(","),
      Object.values(body)
        .map((value) => (value instanceof File ? "File" : typeof value))
        .join(",")
    );
    throw ApiError.badRequest("Send file name does not match or is not provided.");
  }

  const expectedName = data.fileName;
  if (expectedName === null) {
    throw ApiError.badRequest("Send file name does not match or is not provided.");
  }
  const clientName = (c.req.header("Bitwarden-Client-Name") ?? "").toLowerCase();
  const nameMatches =
    file.name === expectedName ||
    (clientName === "cli" && expectedName.endsWith(file.name));
  if (!nameMatches) {
    throw ApiError.badRequest(
      `Send file name does not match. Expected file name '${expectedName}' got '${file.name}'`
    );
  }
  if (data.id !== fileId) {
    throw ApiError.badRequest("Send file does not match send data.");
  }

  const key = sendFileR2Key(row.user_uuid, row.uuid, fileId);
  const existingObject = await bucket.head(key);
  if (existingObject) {
    throw ApiError.badRequest("File has already been uploaded.");
  }

  if (data.size !== null && file.size !== data.size) {
    // 与 Vaultwarden 一致：声明大小与实际不符时删除整个 Send，避免残留不可用记录。
    await deleteSendObjects(bucket, row);
    await deleteSendRow(db, row);
    throw ApiError.badRequest("Send file size does not match.");
  }

  assertSendFileSizeAllowed(c.env, file.size);
  const bytes = await file.arrayBuffer();
  // R2 失败时由 storeSendFileBytes 回滚元数据，避免出现无法访问的 Send。
  await storeSendFileBytes(bucket, db, row, fileId, bytes);

  await touchUserRevision(db, row.user_uuid);
  return c.body(null, 200);
}

/** PUT /api/sends/:id：更新 Send；类型不可变。 */
export async function updateSend(c: Context<AppEnv>): Promise<Response> {
  const db = getDb(c);
  const existing = await findOwnedSend(c);
  const body = await parseJson(c, sendRequestSchema);
  assertTypeAndAuth(body);
  assertNoEmails(body);

  if (body.type !== existing.atype) {
    throw ApiError.badRequest("Sends can't change type");
  }
  const deletion = parseOptionalDate(body.deletionDate, "Invalid deletion date");
  assertDeletionDate(deletion!);
  const expiration = parseOptionalDate(body.expirationDate, "Invalid expiration date");

  let data = existing.data;
  if (existing.atype === SEND_TYPE_TEXT) {
    const serialized = serializeSendData(body.text);
    if (serialized === null) {
      throw ApiError.badRequest("Send data not provided");
    }
    data = serialized;
  }

  const password = await passwordFields(body, existing);
  let emails: string | null = null;
  if (body.authType === SEND_AUTH_EMAIL) {
    // 未实现邮件验证码；仅保留不可访问的占位语义。
    emails = null;
  }

  const updated = await updateSendRow(db, existing, {
    name: body.name,
    notes: body.notes ?? null,
    authType: body.authType,
    data,
    akey: body.key,
    passwordHash: password.passwordHash,
    passwordSalt: password.passwordSalt,
    passwordIter: password.passwordIter,
    maxAccessCount: maxAccessCountOf(body),
    emails,
    expirationDate: expiration?.toISOString() ?? null,
    deletionDate: deletion!.toISOString(),
    disabled: body.disabled ? 1 : 0,
    hideEmail: body.hideEmail === true ? 1 : 0,
  });
  return c.json(toSendJson(updated));
}

/** PUT /api/sends/:id/remove-password：清除密码与邮箱验证（Vaultwarden 行为）。 */
export async function removeSendPassword(c: Context<AppEnv>): Promise<Response> {
  const db = getDb(c);
  const existing = await findOwnedSend(c);
  const updated = await updateSendRow(db, existing, {
    name: existing.name,
    notes: existing.notes,
    authType: SEND_AUTH_NONE,
    data: existing.data,
    akey: existing.akey,
    passwordHash: null,
    passwordSalt: null,
    passwordIter: null,
    maxAccessCount: existing.max_access_count,
    emails: null,
    expirationDate: existing.expiration_date,
    deletionDate: existing.deletion_date,
    disabled: existing.disabled,
    hideEmail: existing.hide_email,
  });
  return c.json(toSendJson(updated));
}

/** DELETE /api/sends/:id：清理 R2 文件目录与元数据。 */
export async function deleteSend(c: Context<AppEnv>): Promise<Response> {
  const db = getDb(c);
  const row = await findOwnedSend(c);
  await deleteSendObjects(c.env.ATTACHMENTS, row);
  await deleteSendRow(db, row);
  return c.body(null, 200);
}

interface ResolvedSendAccess {
  row: SendRow;
  viaToken: boolean;
}

/**
 * 解析匿名访问凭据，兼容两种客户端流程：
 * 1. Identity `grant_type=send_access` 换取的 Bearer token（Vaultwarden 当前流程）；
 * 2. JSON body `{accessId, password}`（官方 Bitwarden / 旧版客户端流程）。
 */
async function resolveSendAccess(c: Context<AppEnv>): Promise<ResolvedSendAccess> {
  const db = getDb(c);
  const origin = originOf(c);
  const header = c.req.header("Authorization");

  if (header?.startsWith("Bearer ")) {
    const token = header.slice("Bearer ".length).trim();
    const claims = await verifySendToken(token, c.env.JWT_SECRET, origin);
    if (!claims || claims.sub.includes("/")) {
      throw ApiError.unauthorized("Invalid send access token");
    }
    const row = await findSendByUuid(db, claims.sub);
    if (!row) {
      throw ApiError.notFound(SEND_INACCESSIBLE_MSG);
    }
    if (!isSendAccessible(row)) {
      throw ApiError.notFound(SEND_INACCESSIBLE_MSG);
    }
    return { row, viaToken: true };
  }

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    throw ApiError.unauthorized("No access token provided");
  }
  const parsed = sendAccessBodySchema.safeParse(body);
  if (!parsed.success) {
    throw ApiError.unauthorized("No access token provided");
  }

  const sendUuid = uuidFromAccessId(parsed.data.accessId);
  if (!sendUuid) {
    throw ApiError.notFound(SEND_INACCESSIBLE_MSG);
  }
  const row = await findSendByUuid(db, sendUuid);
  if (!row) {
    throw ApiError.notFound(SEND_INACCESSIBLE_MSG);
  }
  if (!isSendAccessible(row)) {
    throw ApiError.notFound(SEND_INACCESSIBLE_MSG);
  }
  if (hasReachedMaxAccess(row)) {
    throw ApiError.notFound(SEND_INACCESSIBLE_MSG);
  }
  if (row.auth_type === SEND_AUTH_EMAIL) {
    // 未配置邮件 OTP，邮箱验证 Send 不可匿名访问。
    throw ApiError.notFound(SEND_INACCESSIBLE_MSG);
  }
  if (row.password_hash) {
    if (parsed.data.password === undefined || parsed.data.password === null) {
      throw ApiError.unauthorized("Password not provided");
    }
    const valid = await verifySendPassword(row, parsed.data.password);
    if (!valid) {
      throw ApiError.badRequest("Invalid password");
    }
  }
  return { row, viaToken: false };
}

/** POST /api/sends/access：文本 Send 匿名访问；文件 Send 只返回访问信息。 */
export async function accessSend(c: Context<AppEnv>): Promise<Response> {
  const limited = await enforceRateLimit(c, "send-access:ip", getClientIp(c));
  if (limited) {
    return limited;
  }
  const db = getDb(c);
  const { row, viaToken } = await resolveSendAccess(c);

  let current = row;
  if (row.atype === SEND_TYPE_TEXT) {
    const updated = await registerSendAccess(db, row);
    if (!updated) {
      throw ApiError.notFound(SEND_INACCESSIBLE_MSG);
    }
    current = updated;
  } else {
    // 文件 Send 的计数在 /sends/access/file/:fileId；这里只推进用户修订时间。
    await touchUserRevision(db, row.user_uuid);
  }

  return c.json(toSendAccessJson(current, await creatorIdentifierForDb(db, current)));
}

async function creatorIdentifierForDb(
  db: D1Database,
  row: SendRow
): Promise<string | null> {
  if (row.hide_email === 1) {
    return null;
  }
  const user = await findUserById(db, row.user_uuid);
  return user?.email ?? null;
}

/** POST /api/sends/access/file/:fileId：文件 Send 匿名访问并返回短期下载 URL。 */
export async function accessSendFile(c: Context<AppEnv>): Promise<Response> {
  const limited = await enforceRateLimit(c, "send-access:ip", getClientIp(c));
  if (limited) {
    return limited;
  }
  const db = getDb(c);
  const fileId = c.req.param("fileId");
  if (!fileId) {
    throw ApiError.badRequest("Missing file id");
  }
  const { row } = await resolveSendAccess(c);

  if (row.atype !== SEND_TYPE_FILE) {
    throw ApiError.badRequest("Send is not a file type send.");
  }
  const data = sendFileData(row);
  if (data.id === null || data.id !== fileId) {
    throw ApiError.notFound(SEND_INACCESSIBLE_MSG);
  }

  const updated = await registerSendAccess(db, row);
  if (!updated) {
    throw ApiError.notFound(SEND_INACCESSIBLE_MSG);
  }

  const subject = `${row.uuid}/${fileId}`;
  const token = await signSendToken(c.env.JWT_SECRET, originOf(c), subject);
  const url = `${originOf(c)}/api/sends/${row.uuid}/${fileId}?t=${encodeURIComponent(token)}`;
  return c.json(toSendFileDownloadJson(row.uuid, fileId, url));
}

/** GET /api/sends/:id/:fileId?t=：使用短期 token 下载文件。 */
export async function downloadSendFile(c: Context<AppEnv>): Promise<Response> {
  const sendId = c.req.param("id");
  const fileId = c.req.param("fileId");
  const token = c.req.query("t");
  if (!sendId || !fileId || !token) {
    throw ApiError.notFound();
  }

  const claims = await verifySendToken(token, c.env.JWT_SECRET, originOf(c));
  if (!claims || claims.sub !== `${sendId}/${fileId}`) {
    throw ApiError.notFound();
  }

  const db = getDb(c);
  const row = await findSendByUuid(db, sendId);
  if (!row || row.atype !== SEND_TYPE_FILE) {
    throw ApiError.notFound();
  }
  const data = sendFileData(row);
  if (data.id !== fileId) {
    throw ApiError.notFound();
  }

  const bucket = requireBucket(c);
  const object = await bucket.get(sendFileR2Key(row.user_uuid, row.uuid, fileId));
  if (!object) {
    throw ApiError.notFound();
  }

  const headers = new Headers();
  headers.set("Content-Type", object.httpMetadata?.contentType ?? "application/octet-stream");
  headers.set("Content-Length", String(object.size));
  headers.set("Content-Disposition", `attachment; filename="${fileId}"`);
  headers.set("Cache-Control", "no-store");
  return new Response(object.body, { status: 200, headers });
}

/** 供 identity token 端点复用：校验 Send 访问并签发短期 access token。 */
export async function issueSendAccessToken(
  c: Context<AppEnv>,
  accessId: string,
  password: string | null
): Promise<Response> {
  const limited = await enforceRateLimit(c, "send-access:ip", getClientIp(c));
  if (limited) {
    return limited;
  }
  const db = getDb(c);
  const sendUuid = uuidFromAccessId(accessId);
  if (!sendUuid) {
    return sendTokenError(404, "invalid_grant", "send_id_invalid");
  }
  const row = await findSendByUuid(db, sendUuid);
  if (!row || !isSendAccessible(row) || hasReachedMaxAccess(row)) {
    return sendTokenError(404, "invalid_grant", "send_id_invalid");
  }
  if (row.auth_type === SEND_AUTH_EMAIL || row.emails !== null) {
    return sendTokenError(404, "invalid_grant", "send_id_invalid");
  }
  if (row.password_hash) {
    if (password === null) {
      return sendTokenError(400, "invalid_request", "password_hash_b64_required");
    }
    const valid = await verifySendPassword(row, password);
    if (!valid) {
      return sendTokenError(404, "invalid_grant", "password_hash_b64_invalid");
    }
  }

  const token = await signSendToken(c.env.JWT_SECRET, originOf(c), row.uuid);
  return c.json({
    access_token: token,
    expires_in: 120,
    token_type: "Bearer",
    scope: "api.send.access",
  });
}

function sendTokenError(status: 400 | 404, error: string, errorType: string): Response {
  return Response.json(
    {
      kind: "expected_server",
      error,
      send_access_error_type: errorType,
    },
    { status }
  );
}
