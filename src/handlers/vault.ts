import type { Context } from "hono";
import type { AppEnv } from "../env";
import { getDb } from "../services/db";
import { listCipherRows, toCipherJson } from "../services/ciphers";
import { listFoldersForUser, toFolderJson } from "../services/folders";
import { isTwoFactorEnabled } from "../services/twofactor";
import { toProfileJson } from "../services/users";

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
  const ciphers = await listCipherRows(db, user.uuid);
  const folders = await listFoldersForUser(db, user.uuid);

  const excludeDomains = (c.req.query("excludeDomains") ?? "").toLowerCase() === "true";

  return c.json({
    Profile: toProfileJson(user, twoFactorEnabled),
    Folders: folders.map(toFolderJson),
    Ciphers: ciphers.map(toCipherJson),
    Collections: [],
    Policies: [],
    Sends: [],
    Domains: excludeDomains
      ? null
      : { EquivalentDomains: [], GlobalEquivalentDomains: [] },
    Object: "sync",
  });
}

/** `GET /api/settings/domains`：MVP 空实现。 */
export async function getDomains(c: Context<AppEnv>): Promise<Response> {
  return c.json({
    EquivalentDomains: [],
    GlobalEquivalentDomains: [],
    Object: "domains",
  });
}
