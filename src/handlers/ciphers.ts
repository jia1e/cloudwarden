import type { Context } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { ApiError } from "../lib/errors";
import { parseJson } from "../lib/validation";
import {
  attachmentsJsonByCipher,
  attachmentsJsonForCipher,
  deleteAttachmentsForCipher,
  deleteAttachmentsForUser,
  updateAttachmentMetadata,
} from "../services/attachments";
import {
  deleteCipherRow,
  findCipherRefsForUser,
  findCipherRow,
  hasCipherTypeObject,
  insertCipherRow,
  insertCipherStatements,
  listCipherRows,
  moveCipherRows,
  purgeUserVault,
  archiveCipherRows,
  restoreCipherRow,
  restoreCipherRows,
  serializeCipherData,
  setCipherArchived,
  softDeleteCipherRow,
  softDeleteCipherRows,
  toCipherJson,
  updateCipherRow,
  type CipherRow,
} from "../services/ciphers";
import { getDb } from "../services/db";
import { touchUserRevision } from "../services/users";
import { folderExistsForUser, insertFolderStatement } from "../services/folders";
import { verifyPasswordWithRotation } from "../services/password-rotation";

const cipherTypeSchema = z.number().int().min(1).max(8);
/** Bitwarden 请求中 favorite 为布尔、reprompt 为 0/1；两者都兼容数字/布尔写法。 */
const flagSchema = z.union([z.boolean(), z.number().int().min(0).max(1)]);
const typeObjectSchema = z.record(z.string(), z.unknown()).nullable().optional();

const cipherFieldShape = {
  type: cipherTypeSchema,
  name: z.string().min(1),
  notes: z.string().nullable().optional(),
  favorite: flagSchema.optional(),
  folderId: z.string().min(1).nullable().optional(),
  organizationId: z.null().optional(),
  login: typeObjectSchema,
  card: typeObjectSchema,
  identity: typeObjectSchema,
  secureNote: typeObjectSchema,
  sshKey: typeObjectSchema,
  bankAccount: typeObjectSchema,
  driversLicense: typeObjectSchema,
  passport: typeObjectSchema,
  data: z.string().optional(),
  fields: z.array(z.unknown()).nullable().optional(),
  passwordHistory: z.array(z.unknown()).nullable().optional(),
  reprompt: flagSchema.optional(),
  key: z.string().nullable().optional(),
  lastKnownRevisionDate: z.string().nullable().optional(),
  attachments2: z
    .record(
      z.string().min(1),
      z.object({ fileName: z.string().min(1), key: z.string().min(1) }).passthrough()
    )
    .nullable()
    .optional(),
};

const createCipherSchema = z
  .object({
    ...cipherFieldShape,
    type: cipherTypeSchema,
    name: z.string().min(1),
  })
  .passthrough();

const updateCipherSchema = z
  .object({
    ...cipherFieldShape,
    type: cipherTypeSchema.optional(),
    name: z.string().min(1).optional(),
  })
  .passthrough();

const batchMoveSchema = z
  .object({
    ids: z.array(z.string().min(1)).max(500),
    folderId: z.string().min(1).nullable(),
  })
  .passthrough();

const batchDeleteSchema = z
  .object({
    ids: z.array(z.string().min(1)).max(500),
  })
  .passthrough();

type CreateCipherBody = z.infer<typeof createCipherSchema>;
type UpdateCipherBody = z.infer<typeof updateCipherSchema>;

function cipherIdParam(c: Context<AppEnv>): string {
  const id = c.req.param("id");
  if (!id) {
    throw ApiError.badRequest("Missing cipher id");
  }
  return id;
}

function flagToNumber(value: boolean | number | undefined): number {
  if (value === undefined) {
    return 0;
  }
  return value === true || value === 1 ? 1 : 0;
}

function uniqueIds(ids: string[]): string[] {
  return Array.from(new Set(ids));
}

async function assertFolderExists(
  db: D1Database,
  userUuid: string,
  folderId: string
): Promise<void> {
  const exists = await folderExistsForUser(db, folderId, userUuid);
  if (!exists) {
    throw ApiError.badRequest("Invalid folder");
  }
}

/**
 * lastKnownRevisionDate 冲突检测（与 Vaultwarden 一致，客户端版本落后返回 400）：
 * 仅当客户端提供且早于服务端当前 updated_at 时拒绝。
 */
function assertRevisionMatches(body: UpdateCipherBody, existing: CipherRow): void {
  const lastKnown = body.lastKnownRevisionDate;
  if (lastKnown === undefined || lastKnown === null) {
    return;
  }
  const parsed = Date.parse(lastKnown);
  if (Number.isNaN(parsed)) {
    // Vaultwarden 仅记录告警，不因无法解析的日期拒绝保存。
    return;
  }
  const current = Date.parse(existing.updated_at);
  if (!Number.isNaN(current) && current - parsed > 1000) {
    throw ApiError.badRequest("The client copy of this cipher is out of date. Resync the client and try again.");
  }
}

async function findCipherOr404(
  c: Context<AppEnv>,
  includeDeleted: boolean
): Promise<CipherRow> {
  const user = c.get("user");
  const cipher = await findCipherRow(
    getDb(c),
    user.userId,
    cipherIdParam(c),
    includeDeleted
  );
  if (!cipher) {
    throw ApiError.notFound();
  }
  return cipher;
}

function originOf(c: Context<AppEnv>): string {
  return new URL(c.req.url).origin;
}

/** 返回带附件数组的 cipher JSON（空附件按 Vaultwarden 为 null）。 */
async function cipherJsonFor(c: Context<AppEnv>, cipher: CipherRow): Promise<Record<string, unknown>> {
  const attachments = await attachmentsJsonForCipher(getDb(c), cipher.uuid, originOf(c));
  return toCipherJson(cipher, attachments);
}

export async function listCiphers(c: Context<AppEnv>): Promise<Response> {
  const user = c.get("user");
  const rows = await listCipherRows(getDb(c), user.userId);
  const attachmentMap = await attachmentsJsonByCipher(
    getDb(c),
    rows.map((row) => row.uuid),
    originOf(c)
  );
  return c.json({
    data: rows.map((row) => toCipherJson(row, attachmentMap.get(row.uuid) ?? null)),
    object: "list",
    continuationToken: null,
  });
}

export async function getCipher(c: Context<AppEnv>): Promise<Response> {
  const cipher = await findCipherOr404(c, false);
  return c.json(await cipherJsonFor(c, cipher));
}

export async function createCipher(c: Context<AppEnv>): Promise<Response> {
  const user = c.get("user");
  const db = getDb(c);
  const body: CreateCipherBody = await parseJson(c, createCipherSchema);

  if (body.folderId !== undefined && body.folderId !== null) {
    await assertFolderExists(db, user.userId, body.folderId);
  }

  const cipher = await insertCipherRow(db, user.userId, {
    type: body.type,
    name: body.name,
    notes: body.notes ?? null,
    favorite: flagToNumber(body.favorite),
    reprompt: flagToNumber(body.reprompt),
    key: body.key ?? null,
    data: body.data ?? serializeCipherData(body, body.type),
    fields: body.fields === undefined || body.fields === null ? null : JSON.stringify(body.fields),
    passwordHistory:
      body.passwordHistory === undefined || body.passwordHistory === null
        ? null
        : JSON.stringify(body.passwordHistory),
    folderId: body.folderId ?? null,
  });

  await touchUserRevision(db, user.userId);
  return c.json(toCipherJson(cipher));
}

export async function updateCipher(c: Context<AppEnv>): Promise<Response> {
  const user = c.get("user");
  const db = getDb(c);
  const body: UpdateCipherBody = await parseJson(c, updateCipherSchema);
  const existing = await findCipherRow(db, user.userId, cipherIdParam(c));
  if (!existing) {
    throw ApiError.notFound();
  }
  assertRevisionMatches(body, existing);

  let folderId = existing.folder_uuid;
  let folderChanged = false;
  if (body.folderId !== undefined) {
    folderChanged = true;
    folderId = body.folderId;
    if (folderId !== null) {
      await assertFolderExists(db, user.userId, folderId);
    }
  }

  const type = body.type ?? existing.type;
  let data = existing.data;
  if (body.data !== undefined) {
    data = body.data;
  } else if (hasCipherTypeObject(body)) {
    data = serializeCipherData(body, type);
  } else if (type !== existing.type) {
    // 类型变化但未提供新的类型对象时，清空旧类型的载荷，避免串类型。
    data = "{}";
  }

  if (body.attachments2) {
    for (const [attachmentId, attachment] of Object.entries(body.attachments2)) {
      await updateAttachmentMetadata(db, existing.uuid, attachmentId, {
        fileName: attachment.fileName,
        key: attachment.key,
      });
    }
  }

  const updated = await updateCipherRow(db, user.userId, existing, {
    type,
    name: body.name ?? existing.name,
    notes: body.notes !== undefined ? body.notes : existing.notes,
    favorite:
      body.favorite !== undefined ? flagToNumber(body.favorite) : existing.favorite,
    reprompt:
      body.reprompt !== undefined ? flagToNumber(body.reprompt) : existing.reprompt,
    key: body.key !== undefined ? body.key : existing.key,
    data,
    fields:
      body.fields !== undefined
        ? JSON.stringify(body.fields ?? [])
        : (existing.fields ?? "[]"),
    passwordHistory:
      body.passwordHistory !== undefined
        ? JSON.stringify(body.passwordHistory ?? [])
        : (existing.password_history ?? "[]"),
    folderId,
    folderChanged,
  });

  await touchUserRevision(db, user.userId);
  return c.json(await cipherJsonFor(c, updated));
}

export async function softDeleteCipher(c: Context<AppEnv>): Promise<Response> {
  const user = c.get("user");
  const existing = await findCipherOr404(c, true);
  const db = getDb(c);
  const deleted = await softDeleteCipherRow(db, user.userId, existing);
  await touchUserRevision(db, user.userId);
  return c.json(await cipherJsonFor(c, deleted));
}

export async function restoreCipher(c: Context<AppEnv>): Promise<Response> {
  const user = c.get("user");
  const existing = await findCipherOr404(c, true);
  const db = getDb(c);
  const restored = await restoreCipherRow(db, user.userId, existing);
  await touchUserRevision(db, user.userId);
  return c.json(await cipherJsonFor(c, restored));
}

export async function deleteCipher(c: Context<AppEnv>): Promise<Response> {
  const user = c.get("user");
  const existing = await findCipherOr404(c, true);
  const db = getDb(c);
  // 先清理 R2 对象；失败则保留元数据，客户端可重试，避免产生 orphan 对象。
  await deleteAttachmentsForCipher(c.env.ATTACHMENTS, db, user.userId, existing.uuid);
  await deleteCipherRow(db, user.userId, existing.uuid);
  await touchUserRevision(db, user.userId);
  return c.body(null, 204);
}

export async function moveCiphers(c: Context<AppEnv>): Promise<Response> {
  const user = c.get("user");
  const db = getDb(c);
  const body = await parseJson(c, batchMoveSchema);
  const ids = uniqueIds(body.ids);

  if (body.folderId !== null) {
    await assertFolderExists(db, user.userId, body.folderId);
  }

  if (ids.length > 0) {
    const refs = await findCipherRefsForUser(db, user.userId, ids, false);
    if (refs.length !== ids.length) {
      throw ApiError.notFound();
    }
    await moveCipherRows(db, user.userId, refs, body.folderId);
    await touchUserRevision(db, user.userId);
  }

  return c.body(null, 204);
}

export async function deleteCiphers(c: Context<AppEnv>): Promise<Response> {
  const user = c.get("user");
  const db = getDb(c);
  const body = await parseJson(c, batchDeleteSchema);
  const ids = uniqueIds(body.ids);

  if (ids.length > 0) {
    const refs = await findCipherRefsForUser(db, user.userId, ids, true);
    if (refs.length !== ids.length) {
      throw ApiError.notFound();
    }
    await softDeleteCipherRows(db, user.userId, refs);
    await touchUserRevision(db, user.userId);
  }

  return c.body(null, 204);
}


const idsSchema = z.object({ ids: z.array(z.string().min(1)).max(500) }).passthrough();
const batchArchiveSchema = idsSchema;

function cipherIds(c: Context<AppEnv>, body: { ids: string[] }): string {
  const user = c.get("user");
  return user.userId;
}

export async function archiveCipher(c: Context<AppEnv>): Promise<Response> {
  const user = c.get("user");
  const db = getDb(c);
  const updated = await setCipherArchived(db, user.userId, cipherIdParam(c), true);
  if (!updated) {
    throw ApiError.notFound();
  }
  return c.json(await cipherJsonFor(c, updated));
}

export async function unarchiveCipher(c: Context<AppEnv>): Promise<Response> {
  const user = c.get("user");
  const db = getDb(c);
  const updated = await setCipherArchived(db, user.userId, cipherIdParam(c), false);
  if (!updated) {
    throw ApiError.notFound();
  }
  return c.json(await cipherJsonFor(c, updated));
}

export async function archiveCiphers(c: Context<AppEnv>): Promise<Response> {
  const user = c.get("user");
  const body = await parseJson(c, batchArchiveSchema);
  const db = getDb(c);
  await archiveCipherRows(db, user.userId, uniqueIds(body.ids), true);
  return c.body(null, 204);
}

export async function unarchiveCiphers(c: Context<AppEnv>): Promise<Response> {
  const user = c.get("user");
  const body = await parseJson(c, batchArchiveSchema);
  const db = getDb(c);
  await archiveCipherRows(db, user.userId, uniqueIds(body.ids), false);
  return c.body(null, 204);
}

export async function restoreCiphers(c: Context<AppEnv>): Promise<Response> {
  const user = c.get("user");
  const body = await parseJson(c, batchArchiveSchema);
  const restored = await restoreCipherRows(getDb(c), user.userId, uniqueIds(body.ids));
  if (restored === 0 && body.ids.length > 0) {
    throw ApiError.notFound();
  }
  return c.body(null, 204);
}

export async function purgeCiphers(c: Context<AppEnv>): Promise<Response> {
  const user = c.get("userRecord");
  const body = await parseJson(
    c,
    z.object({ masterPasswordHash: z.string().optional(), otp: z.string().optional() }).passthrough()
  );
  if (body.masterPasswordHash) {
    const valid = await verifyPasswordWithRotation(c, user, body.masterPasswordHash);
    if (!valid) {
      throw ApiError.badRequest("Invalid password");
    }
  } else {
    throw ApiError.badRequest("masterPasswordHash cannot be blank");
  }
  const db = getDb(c);
  // 附件对象先于 D1 元数据删除；失败时不清理数据库，允许重试。
  await deleteAttachmentsForUser(c.env.ATTACHMENTS, db, user.uuid);
  await purgeUserVault(db, user.uuid);
  return c.body(null, 204);
}

const importSchema = z
  .object({
    folders: z.array(z.record(z.string(), z.unknown())).max(500).default([]),
    ciphers: z.array(z.record(z.string(), z.unknown())).max(500).default([]),
    folderRelationships: z
      .array(z.object({ key: z.number().int(), value: z.number().int() }).passthrough())
      .max(1000)
      .default([]),
  })
  .passthrough();

/** 单个 D1 batch 的语句上限；导入按变长分组切块，避免撞穿子请求限制。 */
const IMPORT_BATCH_STATEMENTS = 50;

function importBatches(
  groups: D1PreparedStatement[][]
): D1PreparedStatement[][] {
  const batches: D1PreparedStatement[][] = [];
  let current: D1PreparedStatement[] = [];
  for (const group of groups) {
    if (current.length > 0 && current.length + group.length > IMPORT_BATCH_STATEMENTS) {
      batches.push(current);
      current = [];
    }
    current.push(...group);
  }
  if (current.length > 0) {
    batches.push(current);
  }
  return batches;
}

type ImportCipherValues = Parameters<typeof insertCipherStatements>[2];

interface ImportCipher {
  values: Omit<ImportCipherValues, "folderId">;
  index: number;
}

export async function importCiphers(c: Context<AppEnv>): Promise<Response> {
  const user = c.get("user");
  const db = getDb(c);
  const body = await parseJson(c, importSchema);

  // 第一阶段：全量校验。任何校验失败都在写入前抛错，避免"400 但已部分落库"。
  const folderNames: string[] = [];
  for (const folder of body.folders) {
    const name = typeof folder.name === "string" ? folder.name : "";
    if (!name) {
      throw ApiError.badRequest("Folder name cannot be blank");
    }
    folderNames.push(name);
  }

  const ciphers: ImportCipher[] = [];
  for (let index = 0; index < body.ciphers.length; index += 1) {
    const raw = body.ciphers[index]!;
    const type = typeof raw.type === "number" ? raw.type : 1;
    const name = typeof raw.name === "string" ? raw.name : "";
    if (!name) {
      throw ApiError.badRequest("Cipher name cannot be blank");
    }
    if (!Number.isInteger(type) || type < 1 || type > 8) {
      throw ApiError.badRequest("Invalid cipher type");
    }
    ciphers.push({
      index,
      values: {
        type,
        name,
        notes: typeof raw.notes === "string" ? raw.notes : null,
        favorite: raw.favorite === true || raw.favorite === 1 ? 1 : 0,
        reprompt: typeof raw.reprompt === "number" ? raw.reprompt : 0,
        key: typeof raw.key === "string" ? raw.key : null,
        data: serializeCipherData(raw as Parameters<typeof serializeCipherData>[0], type),
        fields:
          raw.fields === undefined || raw.fields === null ? null : JSON.stringify(raw.fields),
        passwordHistory:
          raw.passwordHistory === undefined || raw.passwordHistory === null
            ? null
            : JSON.stringify(raw.passwordHistory),
      },
    });
  }

  // 第二阶段：写入。文件夹与 cipher（含 folder 映射）按组切块批量执行。
  const now = new Date().toISOString();
  const folderIds: string[] = [];
  const groups: D1PreparedStatement[][] = [];
  for (const name of folderNames) {
    const uuid = crypto.randomUUID();
    folderIds.push(uuid);
    groups.push([insertFolderStatement(db, user.userId, name, uuid, now)]);
  }

  const relationMap = new Map<number, string>();
  for (const relation of body.folderRelationships) {
    const folderId = folderIds[relation.value];
    if (folderId !== undefined) {
      relationMap.set(relation.key, folderId);
    }
  }

  for (const cipher of ciphers) {
    const folderId = relationMap.get(cipher.index) ?? null;
    groups.push(
      insertCipherStatements(
        db,
        user.userId,
        { ...cipher.values, folderId },
        { now }
      ).statements
    );
  }

  for (const batch of importBatches(groups)) {
    await db.batch(batch);
  }

  await touchUserRevision(db, user.userId);
  return c.body(null, 204);
}
