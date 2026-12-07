import type { Context } from "hono";
import type { AppEnv } from "../env";
import { buildSyncUserDecryption } from "../lib/account-keys";
import { getDb } from "../services/db";
import { listCipherRows, toCipherJson } from "../services/ciphers";
import { listFoldersForUser, toFolderJson } from "../services/folders";
import { isTwoFactorEnabled } from "../services/twofactor";
import { findSignatureKeyPair, toProfileJson } from "../services/users";

/**
 * `GET /api/sync`（protocol.md 6.1）
 *
 * 查询约束：鉴权已加载用户（1 次）；此处一次 LEFT JOIN 取 cipher + folder 映射，
 * 再一次取 folders，共 3 次 D1 查询，禁止逐条 cipher 查询 folder。
 */
export async function getSync(c: Context<AppEnv>): Promise<Response> {
  const db = getDb(c);
  const user = c.get("userRecord");

  const twoFactorEnabled = await isTwoFactorEnabled(db, user.uuid);
  const signatureKeyPair = await findSignatureKeyPair(db, user.uuid);
  const ciphers = await listCipherRows(db, user.uuid);
  const folders = await listFoldersForUser(db, user.uuid);

  const excludeDomains = (c.req.query("excludeDomains") ?? "").toLowerCase() === "true";

  return c.json({
    profile: toProfileJson(user, twoFactorEnabled, signatureKeyPair),
    folders: folders.map(toFolderJson),
    collections: [],
    policies: [],
    policiesNew: [],
    ciphers: ciphers.map(toCipherJson),
    domains: excludeDomains
      ? null
      : { equivalentDomains: [], globalEquivalentDomains: [], object: "domains" },
    sends: [],
    userDecryption: buildSyncUserDecryption(user),
    object: "sync",
  });
}

/** `GET /api/settings/domains`：MVP 空实现。 */
export async function getDomains(c: Context<AppEnv>): Promise<Response> {
  return c.json({
    equivalentDomains: [],
    globalEquivalentDomains: [],
    object: "domains",
  });
}
