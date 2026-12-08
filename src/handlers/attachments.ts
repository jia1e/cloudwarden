import type { Context } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { ApiError } from "../lib/errors";
import { parseJson } from "../lib/validation";
import {
  assertAttachmentQuota,
  assertAttachmentSizeAllowed,
  attachmentsJsonForCipher,
  deleteAttachmentRow,
  findAttachmentForCipher,
  insertAttachmentRow,
  removeAttachmentObject,
  storeAttachmentBytes,
  toAttachmentJson,
  updateAttachmentSize,
  userAttachmentUsage,
  type AttachmentRow,
} from "../services/attachments";
import { findCipherRow, toCipherJson, type CipherRow } from "../services/ciphers";
import { getDb } from "../services/db";
import { touchUserRevision } from "../services/users";

/** 与 Vaultwarden 一致的 1 MiB 大小偏差容忍。 */
const ATTACHMENT_SIZE_LEEWAY = 1024 * 1024;

const attachmentUploadSchema = z
  .object({
    key: z.string().min(1),
    fileName: z.string().min(1),
    fileSize: z.union([z.number(), z.string()]),
    adminRequest: z.boolean().optional(),
  })
  .passthrough();

function cipherIdParam(c: Context<AppEnv>): string {
  const id = c.req.param("id");
  if (!id) {
    throw ApiError.badRequest("Missing cipher id");
  }
  return id;
}

function attachmentIdParam(c: Context<AppEnv>): string {
  const id = c.req.param("attachmentId");
  if (!id) {
    throw ApiError.badRequest("Missing attachment id");
  }
  return id;
}

function originOf(c: Context<AppEnv>): string {
  return new URL(c.req.url).origin;
}

function requireBucket(c: Context<AppEnv>): R2Bucket {
  const bucket = c.env.ATTACHMENTS;
  if (!bucket) {
    throw new ApiError(503, "附件存储未配置（缺少 ATTACHMENTS R2 绑定）");
  }
  return bucket;
}

/**
 * 用户 cipher 必须归属当前用户；越权一律 404（任务约定）。
 * 附件写操作不允许作用于回收站中的 cipher。
 */
async function findOwnedCipher(c: Context<AppEnv>, includeDeleted = false): Promise<CipherRow> {
  const user = c.get("user");
  const cipher = await findCipherRow(getDb(c), user.userId, cipherIdParam(c), includeDeleted);
  if (!cipher) {
    throw ApiError.notFound();
  }
  return cipher;
}

async function findOwnedAttachment(
  c: Context<AppEnv>,
  cipher: CipherRow
): Promise<AttachmentRow> {
  const attachment = await findAttachmentForCipher(
    getDb(c),
    cipher.uuid,
    attachmentIdParam(c)
  );
  if (!attachment) {
    throw ApiError.notFound();
  }
  return attachment;
}

async function cipherJson(c: Context<AppEnv>, cipher: CipherRow): Promise<Record<string, unknown>> {
  const attachments = await attachmentsJsonForCipher(getDb(c), cipher.uuid, originOf(c));
  return toCipherJson(cipher, attachments);
}

/** 解析 multipart：兼容 `data`/`file`/`attachment` 字段名与 octet-stream。 */
async function readMultipart(c: Context<AppEnv>): Promise<{ file: File; key: string | null }> {
  const contentType = c.req.header("Content-Type") ?? "";
  if (contentType.toLowerCase().includes("application/octet-stream")) {
    const bytes = await c.req.arrayBuffer();
    if (bytes.byteLength === 0) {
      throw ApiError.badRequest("No file provided");
    }
    return {
      file: new File([bytes], "attachment", { type: "application/octet-stream" }),
      key: c.req.query("key") ?? null,
    };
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
  if (!file) {
    console.warn(
      "[cloudwarden] attachment upload has no file; fields=%s types=%s",
      Object.keys(body).join(","),
      Object.values(body)
        .map((value) => (value instanceof File ? "File" : typeof value))
        .join(",")
    );
    throw ApiError.badRequest("No file provided");
  }
  const key = typeof body.key === "string" && body.key.length > 0 ? body.key : null;
  return { file, key };
}

function parseFileSize(value: number | string): number {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw ApiError.badRequest("Invalid attachment size");
    }
    return Math.trunc(value);
  }
  if (!/^\d+$/u.test(value)) {
    throw ApiError.badRequest("Invalid attachment size");
  }
  return Number.parseInt(value, 10);
}

/** POST /api/ciphers/:id/attachment/v2：仅登记元数据，返回上传 URL。 */
export async function createAttachmentV2(c: Context<AppEnv>): Promise<Response> {
  const cipher = await findOwnedCipher(c);
  const user = c.get("user");
  const db = getDb(c);
  const body = await parseJson(c, attachmentUploadSchema);
  if (body.adminRequest === true) {
    // 个人 Vault 不支持组织管理员的附件上传语义。
    throw ApiError.badRequest("Cipher is not write accessible");
  }
  const fileSize = parseFileSize(body.fileSize);

  assertAttachmentSizeAllowed(c.env, fileSize);
  const used = await userAttachmentUsage(db, user.userId);
  assertAttachmentQuota(c.env, used, fileSize);

  const row = await insertAttachmentRow(db, cipher.uuid, {
    fileName: body.fileName,
    fileSize,
    akey: body.key,
  });
  await touchUserRevision(db, user.userId);

  return c.json({
    object: "attachment-fileUpload",
    attachmentId: row.id,
    url: `/ciphers/${cipher.uuid}/attachment/${row.id}`,
    fileUploadType: 0,
    cipherResponse: await cipherJson(c, cipher),
  });
}

/** POST /api/ciphers/:id/attachment/:attachmentId：上传 v2 已登记附件的数据。 */
export async function uploadAttachmentV2(c: Context<AppEnv>): Promise<Response> {
  const cipher = await findOwnedCipher(c);
  const attachment = await findOwnedAttachment(c, cipher);
  const bucket = requireBucket(c);
  const db = getDb(c);
  const user = c.get("user");
  const { file } = await readMultipart(c);
  const actualSize = file.size;

  assertAttachmentSizeAllowed(c.env, actualSize);
  const used = await userAttachmentUsage(db, user.userId);
  assertAttachmentQuota(c.env, used, actualSize, attachment.file_size);

  const minSize = attachment.file_size - ATTACHMENT_SIZE_LEEWAY;
  const maxSize = attachment.file_size + ATTACHMENT_SIZE_LEEWAY;
  if (actualSize < minSize || actualSize > maxSize) {
    // 与 Vaultwarden 一致：大小偏差过大时删除已登记的附件元数据（含对象）。
    await removeAttachmentObject(bucket, user.userId, attachment);
    await deleteAttachmentRow(db, attachment.id);
    throw ApiError.badRequest(
      `Attachment size mismatch (expected within [${minSize}, ${maxSize}], got ${actualSize})`
    );
  }

  const bytes = await file.arrayBuffer();
  await storeAttachmentBytes(bucket, db, user.userId, attachment, bytes);
  if (actualSize !== attachment.file_size) {
    await updateAttachmentSize(db, attachment.id, actualSize);
  }
  await touchUserRevision(db, user.userId);
  return c.body(null, 200);
}

/** POST /api/ciphers/:id/attachment：旧客户端 multipart 上传（字段 key + data）。 */
export async function uploadAttachmentLegacy(c: Context<AppEnv>): Promise<Response> {
  const cipher = await findOwnedCipher(c);
  const bucket = requireBucket(c);
  const db = getDb(c);
  const user = c.get("user");
  const { file, key } = await readMultipart(c);

  if (!file.name) {
    throw ApiError.badRequest("No filename provided");
  }
  if (!key) {
    throw ApiError.badRequest("No attachment key provided");
  }

  const size = file.size;
  assertAttachmentSizeAllowed(c.env, size);
  const used = await userAttachmentUsage(db, user.userId);
  assertAttachmentQuota(c.env, used, size);

  const row = await insertAttachmentRow(db, cipher.uuid, {
    fileName: file.name,
    fileSize: size,
    akey: key,
  });
  const bytes = await file.arrayBuffer();
  // storeAttachmentBytes 在 R2 失败时会回滚刚插入的元数据。
  await storeAttachmentBytes(bucket, db, user.userId, row, bytes);
  await touchUserRevision(db, user.userId);

  return c.json(await cipherJson(c, cipher));
}

/** GET /api/ciphers/:id/attachment/:attachmentId：返回带下载 URL 的附件 JSON。 */
export async function getAttachment(c: Context<AppEnv>): Promise<Response> {
  const cipher = await findOwnedCipher(c);
  const attachment = await findOwnedAttachment(c, cipher);
  return c.json(toAttachmentJson(attachment, originOf(c)));
}

/** GET /api/ciphers/:id/attachment/:attachmentId/download：鉴权代理下载。 */
export async function downloadAttachment(c: Context<AppEnv>): Promise<Response> {
  const cipher = await findOwnedCipher(c);
  const attachment = await findOwnedAttachment(c, cipher);
  const bucket = requireBucket(c);
  const user = c.get("user");
  const object = await bucket.get(
    `attachments/${user.userId}/${cipher.uuid}/${attachment.id}`
  );
  if (!object) {
    throw ApiError.notFound();
  }

  const headers = new Headers();
  headers.set("Content-Type", object.httpMetadata?.contentType ?? "application/octet-stream");
  headers.set("Content-Length", String(object.size));
  headers.set("Content-Disposition", `attachment; filename="${attachment.id}"`);
  headers.set("Cache-Control", "no-store");
  return new Response(object.body, { status: 200, headers });
}

/** DELETE /api/ciphers/:id/attachment/:attachmentId（及兼容 POST /delete）。 */
export async function deleteAttachment(c: Context<AppEnv>): Promise<Response> {
  const cipher = await findOwnedCipher(c, true);
  const attachment = await findOwnedAttachment(c, cipher);
  const bucket = requireBucket(c);
  const db = getDb(c);
  const user = c.get("user");

  await removeAttachmentObject(bucket, user.userId, attachment);
  await deleteAttachmentRow(db, attachment.id);
  await touchUserRevision(db, user.userId);

  return c.json({ cipher: await cipherJson(c, cipher) });
}
