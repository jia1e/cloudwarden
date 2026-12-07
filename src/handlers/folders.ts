import type { Context } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { ApiError } from "../lib/errors";
import { parseJson } from "../lib/validation";
import { getDb } from "../services/db";
import { touchUserRevision } from "../services/users";
import {
  deleteFolderRecord,
  findFolderByUuidAndUser,
  insertFolder,
  listFoldersForUser,
  saveFolderName,
  toFolderJson,
} from "../services/folders";

/** 文件夹名称为客户端加密后的字符串；只校验存在、非空白与长度。 */
const folderSchema = z
  .object({
    name: z
      .string()
      .min(1)
      .max(1000)
      .refine((value) => value.trim().length > 0, { message: "name must not be blank" }),
  })
  .passthrough();

function folderIdParam(c: Context<AppEnv>): string {
  const id = c.req.param("id");
  if (!id) {
    throw ApiError.badRequest("Missing folder id");
  }
  return id;
}

export async function listFolders(c: Context<AppEnv>): Promise<Response> {
  const user = c.get("user");
  const folders = await listFoldersForUser(getDb(c), user.userId);
  return c.json({
    data: folders.map(toFolderJson),
    object: "list",
    continuationToken: null,
  });
}

export async function getFolder(c: Context<AppEnv>): Promise<Response> {
  const user = c.get("user");
  const folder = await findFolderByUuidAndUser(getDb(c), folderIdParam(c), user.userId);
  if (!folder) {
    throw ApiError.notFound();
  }
  return c.json(toFolderJson(folder));
}

export async function createFolder(c: Context<AppEnv>): Promise<Response> {
  const user = c.get("user");
  const body = await parseJson(c, folderSchema);
  const db = getDb(c);
  const folder = await insertFolder(db, user.userId, body.name);
  await touchUserRevision(db, user.userId);
  return c.json(toFolderJson(folder));
}

export async function updateFolder(c: Context<AppEnv>): Promise<Response> {
  const user = c.get("user");
  const db = getDb(c);
  const body = await parseJson(c, folderSchema);
  const existing = await findFolderByUuidAndUser(db, folderIdParam(c), user.userId);
  if (!existing) {
    throw ApiError.notFound();
  }
  const folder = await saveFolderName(db, existing, body.name);
  await touchUserRevision(db, user.userId);
  return c.json(toFolderJson(folder));
}

export async function deleteFolder(c: Context<AppEnv>): Promise<Response> {
  const user = c.get("user");
  const db = getDb(c);
  const existing = await findFolderByUuidAndUser(db, folderIdParam(c), user.userId);
  if (!existing) {
    throw ApiError.notFound();
  }
  await deleteFolderRecord(db, existing);
  await touchUserRevision(db, user.userId);
  return c.body(null, 204);
}
