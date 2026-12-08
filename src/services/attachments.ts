import type { AppBindings } from "../env";
import { ApiError } from "../lib/errors";
import { getDisplaySize, attachmentMaxBytes, attachmentUserQuotaBytes } from "../lib/limits";
import { deleteR2Object, deleteR2Objects } from "./r2";

/** `attachments` 表行（迁移 0005）。 */
export interface AttachmentRow {
  id: string;
  cipher_uuid: string;
  file_name: string;
  file_size: number;
  akey: string | null;
  created_at: string;
}

export interface AttachmentCreateValues {
  fileName: string;
  fileSize: number;
  akey: string | null;
}

/** 单次 IN 查询的 id 数：D1 绑定参数上限 100，留出余量。 */
const ID_CHUNK_SIZE = 50;

function chunk<T>(items: T[], size: number): T[][] {
  const groups: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    groups.push(items.slice(index, index + size));
  }
  return groups;
}

function placeholders(count: number): string {
  return Array.from({ length: count }, () => "?").join(", ");
}

/** R2 key：attachments/{userUuid}/{cipherUuid}/{attachmentId}（不使用用户文件名）。 */
export function attachmentR2Key(
  userUuid: string,
  cipherUuid: string,
  attachmentId: string
): string {
  return `attachments/${userUuid}/${cipherUuid}/${attachmentId}`;
}

/** Vaultwarden 附件 id 为 20 位小写 hex（10 字节随机）。 */
export function generateAttachmentId(): string {
  const bytes = new Uint8Array(10);
  crypto.getRandomValues(bytes);
  let hex = "";
  for (const byte of bytes) {
    hex += byte.toString(16).padStart(2, "0");
  }
  return hex;
}

export function attachmentDownloadUrl(origin: string, cipherUuid: string, attachmentId: string): string {
  return `${origin}/attachments/${cipherUuid}/${attachmentId}`;
}

/** 附件 JSON（严格按 Vaultwarden `Attachment::json_with_url`）。 */
export function toAttachmentJson(row: AttachmentRow, origin: string): Record<string, unknown> {
  return {
    id: row.id,
    url: attachmentDownloadUrl(origin, row.cipher_uuid, row.id),
    fileName: row.file_name,
    size: String(row.file_size),
    sizeName: getDisplaySize(row.file_size),
    key: row.akey,
    object: "attachment",
  };
}

export async function listAttachmentsForCipher(
  db: D1Database,
  cipherUuid: string
): Promise<AttachmentRow[]> {
  const { results } = await db
    .prepare(
      `SELECT id, cipher_uuid, file_name, file_size, akey, created_at
         FROM attachments
        WHERE cipher_uuid = ?
        ORDER BY created_at ASC, id ASC`
    )
    .bind(cipherUuid)
    .all<AttachmentRow>();
  return results;
}

/** 批量查询多个 cipher 的附件，避免 cipher 列表/sync 的 N+1。 */
export async function mapAttachmentRows(
  db: D1Database,
  cipherUuids: string[]
): Promise<Map<string, AttachmentRow[]>> {
  const map = new Map<string, AttachmentRow[]>();
  if (cipherUuids.length === 0) {
    return map;
  }

  for (const group of chunk(cipherUuids, ID_CHUNK_SIZE)) {
    const { results } = await db
      .prepare(
        `SELECT id, cipher_uuid, file_name, file_size, akey, created_at
           FROM attachments
          WHERE cipher_uuid IN (${placeholders(group.length)})
          ORDER BY created_at ASC, id ASC`
      )
      .bind(...group)
      .all<AttachmentRow>();
    for (const row of results) {
      const rows = map.get(row.cipher_uuid);
      if (rows) {
        rows.push(row);
      } else {
        map.set(row.cipher_uuid, [row]);
      }
    }
  }

  return map;
}

/** cipher 响应中的 `attachments`：无附件时返回 null（Vaultwarden 行为）。 */
export async function attachmentsJsonForCipher(
  db: D1Database,
  cipherUuid: string,
  origin: string
): Promise<Record<string, unknown>[] | null> {
  const rows = await listAttachmentsForCipher(db, cipherUuid);
  return rows.length === 0 ? null : rows.map((row) => toAttachmentJson(row, origin));
}

/** 批量版本；未命中的 cipher 在 Map 中不存在，调用方按 null 处理。 */
export async function attachmentsJsonByCipher(
  db: D1Database,
  cipherUuids: string[],
  origin: string
): Promise<Map<string, Record<string, unknown>[]>> {
  const rowsByCipher = await mapAttachmentRows(db, cipherUuids);
  const result = new Map<string, Record<string, unknown>[]>();
  for (const [cipherUuid, rows] of rowsByCipher) {
    if (rows.length > 0) {
      result.set(cipherUuid, rows.map((row) => toAttachmentJson(row, origin)));
    }
  }
  return result;
}

export async function findAttachmentForCipher(
  db: D1Database,
  cipherUuid: string,
  attachmentId: string
): Promise<AttachmentRow | null> {
  return await db
    .prepare(
      `SELECT id, cipher_uuid, file_name, file_size, akey, created_at
         FROM attachments
        WHERE id = ? AND cipher_uuid = ?`
    )
    .bind(attachmentId, cipherUuid)
    .first<AttachmentRow>();
}

export async function insertAttachmentRow(
  db: D1Database,
  cipherUuid: string,
  values: AttachmentCreateValues
): Promise<AttachmentRow> {
  const row: AttachmentRow = {
    id: generateAttachmentId(),
    cipher_uuid: cipherUuid,
    file_name: values.fileName,
    file_size: values.fileSize,
    akey: values.akey,
    created_at: new Date().toISOString(),
  };
  await db
    .prepare(
      `INSERT INTO attachments (id, cipher_uuid, file_name, file_size, akey, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .bind(row.id, row.cipher_uuid, row.file_name, row.file_size, row.akey, row.created_at)
    .run();
  return row;
}

export async function updateAttachmentSize(
  db: D1Database,
  attachmentId: string,
  fileSize: number
): Promise<void> {
  await db
    .prepare("UPDATE attachments SET file_size = ? WHERE id = ?")
    .bind(fileSize, attachmentId)
    .run();
}

/** 按 Vaultwarden attachments2 语义更新附件 key/fileName；不更新 size。 */
export async function updateAttachmentMetadata(
  db: D1Database,
  cipherUuid: string,
  attachmentId: string,
  values: { fileName: string; key: string }
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE attachments SET file_name = ?, akey = ?
        WHERE id = ? AND cipher_uuid = ?`
    )
    .bind(values.fileName, values.key, attachmentId, cipherUuid)
    .run();
  return (result.meta.changes ?? 0) > 0;
}

export async function deleteAttachmentRow(db: D1Database, attachmentId: string): Promise<void> {
  await db.prepare("DELETE FROM attachments WHERE id = ?").bind(attachmentId).run();
}

/** 当前用户全部附件字节数（attachments JOIN ciphers）。 */
export async function userAttachmentUsage(db: D1Database, userUuid: string): Promise<number> {
  const row = await db
    .prepare(
      `SELECT COALESCE(SUM(a.file_size), 0) AS total
         FROM attachments a
         JOIN ciphers c ON c.uuid = a.cipher_uuid
        WHERE c.user_uuid = ?`
    )
    .bind(userUuid)
    .first<{ total: number | string | null }>();
  return Number(row?.total ?? 0);
}

/** 附件大小上限校验；0 表示禁用附件。 */
export function assertAttachmentSizeAllowed(env: AppBindings, size: number): void {
  if (!Number.isFinite(size) || size < 0) {
    throw ApiError.badRequest("Attachment size can't be negative");
  }
  const maxBytes = attachmentMaxBytes(env);
  if (maxBytes === 0) {
    throw ApiError.badRequest("Attachments are disabled");
  }
  if (size > maxBytes) {
    throw ApiError.badRequest(`Max file size is ${Math.floor(maxBytes / (1024 * 1024))} MB.`);
  }
}

/**
 * 配额校验，算法与 Vaultwarden `check_attachment_space` 一致：
 * left = quota - used + reserved（reserved 为已登记的 v2 元数据大小）。
 */
export function assertAttachmentQuota(
  env: AppBindings,
  used: number,
  size: number,
  reserved = 0
): void {
  const limit = attachmentUserQuotaBytes(env);
  if (limit === 0) {
    throw ApiError.badRequest("Attachments are disabled");
  }
  const left = limit - used + reserved;
  if (left <= 0) {
    throw ApiError.badRequest("Attachment storage limit reached! Delete some attachments to free up space");
  }
  if (size > left) {
    throw ApiError.badRequest("Attachment storage limit exceeded with this file");
  }
}

/**
 * 上传附件字节到 R2；失败时回滚元数据（任务要求）。
 * 成功后返回写入大小。
 */
export async function storeAttachmentBytes(
  bucket: R2Bucket,
  db: D1Database,
  userUuid: string,
  row: AttachmentRow,
  bytes: ArrayBuffer
): Promise<number> {
  const key = attachmentR2Key(userUuid, row.cipher_uuid, row.id);
  try {
    await bucket.put(key, bytes, {
      httpMetadata: { contentType: "application/octet-stream" },
    });
  } catch (error) {
    await deleteAttachmentRow(db, row.id);
    throw error;
  }
  return bytes.byteLength;
}

/** 删除附件对象（R2 不存在时忽略），用于 DELETE 路由。 */
export async function removeAttachmentObject(
  bucket: R2Bucket,
  userUuid: string,
  row: AttachmentRow
): Promise<void> {
  await deleteR2Object(bucket, attachmentR2Key(userUuid, row.cipher_uuid, row.id));
}

/** 删除一个 cipher 的全部附件对象与元数据；删除 cipher 前调用。 */
export async function deleteAttachmentsForCipher(
  bucket: R2Bucket | undefined,
  db: D1Database,
  userUuid: string,
  cipherUuid: string
): Promise<void> {
  const rows = await listAttachmentsForCipher(db, cipherUuid);
  if (bucket) {
    await deleteR2Objects(
      bucket,
      rows.map((row) => attachmentR2Key(userUuid, cipherUuid, row.id))
    );
  }
  await db.prepare("DELETE FROM attachments WHERE cipher_uuid = ?").bind(cipherUuid).run();
}

/** 删除当前用户全部附件对象与元数据；删除账户/清空 vault 前调用。 */
export async function deleteAttachmentsForUser(
  bucket: R2Bucket | undefined,
  db: D1Database,
  userUuid: string
): Promise<void> {
  const { results } = await db
    .prepare(
      `SELECT a.id, a.cipher_uuid
         FROM attachments a
         JOIN ciphers c ON c.uuid = a.cipher_uuid
        WHERE c.user_uuid = ?`
    )
    .bind(userUuid)
    .all<{ id: string; cipher_uuid: string }>();
  if (bucket && results.length > 0) {
    await deleteR2Objects(
      bucket,
      results.map((row) => attachmentR2Key(userUuid, row.cipher_uuid, row.id))
    );
  }
  if (results.length > 0) {
    await db
      .prepare(
        `DELETE FROM attachments
          WHERE cipher_uuid IN (SELECT uuid FROM ciphers WHERE user_uuid = ?)`
      )
      .bind(userUuid)
      .run();
  }
}
