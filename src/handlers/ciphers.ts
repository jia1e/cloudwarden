import type { Context } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { ApiError } from "../lib/errors";
import { parseJson } from "../lib/validation";
import {
  deleteCipherRow,
  findCipherRefsForUser,
  findCipherRow,
  hasCipherTypeObject,
  insertCipherRow,
  listCipherRows,
  moveCipherRows,
  restoreCipherRow,
  serializeCipherData,
  softDeleteCipherRow,
  softDeleteCipherRows,
  toCipherJson,
  updateCipherRow,
  type CipherRow,
} from "../services/ciphers";
import { getDb } from "../services/db";
import { touchUserRevision } from "../services/users";
import { folderExistsForUser } from "../services/folders";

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
    throw ApiError.badRequest("Invalid lastKnownRevisionDate");
  }
  const current = Date.parse(existing.updated_at);
  if (!Number.isNaN(current) && parsed < current) {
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

export async function listCiphers(c: Context<AppEnv>): Promise<Response> {
  const user = c.get("user");
  const rows = await listCipherRows(getDb(c), user.userId);
  return c.json({
    data: rows.map(toCipherJson),
    object: "list",
    continuationToken: null,
  });
}

export async function getCipher(c: Context<AppEnv>): Promise<Response> {
  const cipher = await findCipherOr404(c, false);
  return c.json(toCipherJson(cipher));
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
  return c.json(toCipherJson(updated));
}

export async function softDeleteCipher(c: Context<AppEnv>): Promise<Response> {
  const user = c.get("user");
  const existing = await findCipherOr404(c, true);
  const db = getDb(c);
  const deleted = await softDeleteCipherRow(db, user.userId, existing);
  await touchUserRevision(db, user.userId);
  return c.json(toCipherJson(deleted));
}

export async function restoreCipher(c: Context<AppEnv>): Promise<Response> {
  const user = c.get("user");
  const existing = await findCipherOr404(c, true);
  const db = getDb(c);
  const restored = await restoreCipherRow(db, user.userId, existing);
  await touchUserRevision(db, user.userId);
  return c.json(toCipherJson(restored));
}

export async function deleteCipher(c: Context<AppEnv>): Promise<Response> {
  const user = c.get("user");
  const existing = await findCipherOr404(c, true);
  const db = getDb(c);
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
