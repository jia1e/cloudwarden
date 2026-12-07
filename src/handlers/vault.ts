import type { Context } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { buildSyncUserDecryption } from "../lib/account-keys";
import { parseJson } from "../lib/validation";
import { attachmentsJsonByCipher } from "../services/attachments";
import { getDb } from "../services/db";
import { listCipherRows, toCipherJson } from "../services/ciphers";
import { listFoldersForUser, toFolderJson } from "../services/folders";
import { listSendRows, toSendJson } from "../services/sends";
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
  // 附件按 cipher 批量查询，避免 sync 的 N+1。
  const attachments = await attachmentsJsonByCipher(
    db,
    ciphers.map((cipher) => cipher.uuid),
    new URL(c.req.url).origin
  );
  const sends = await listSendRows(db, user.uuid);

  const excludeDomains = (c.req.query("excludeDomains") ?? "").toLowerCase() === "true";

  return c.json({
    profile: toProfileJson(user, twoFactorEnabled, signatureKeyPair),
    folders: folders.map(toFolderJson),
    collections: [],
    policies: [],
    policiesNew: [],
    ciphers: ciphers.map((cipher) =>
      toCipherJson(cipher, attachments.get(cipher.uuid) ?? null)
    ),
    domains: excludeDomains
      ? null
      : { equivalentDomains: [], globalEquivalentDomains: [], object: "domains" },
    sends: sends.map(toSendJson),
    userDecryption: buildSyncUserDecryption(user),
    object: "sync",
  });
}

/** `GET /api/settings/domains`：读取用户等价域名。 */
export async function getDomains(c: Context<AppEnv>): Promise<Response> {
  const user = c.get("userRecord");
  let equivalentDomains: unknown = [];
  let excludedGlobals: unknown = [];
  try {
    equivalentDomains = JSON.parse(user.equivalent_domains ?? "[]");
    excludedGlobals = JSON.parse(user.excluded_globals ?? "[]");
  } catch {
    equivalentDomains = [];
    excludedGlobals = [];
  }
  return c.json({
    equivalentDomains,
    globalEquivalentDomains: excludedGlobals,
    object: "domains",
  });
}

const domainsSchema = z
  .object({
    equivalentDomains: z.array(z.array(z.string())).optional(),
    excludedGlobalEquivalentDomains: z.array(z.number().int()).optional(),
  })
  .passthrough();

/** `POST/PUT /api/settings/domains`：保存后返回 `{}`（Vaultwarden 行为）。 */
export async function updateDomains(c: Context<AppEnv>): Promise<Response> {
  const user = c.get("userRecord");
  const body = await parseJson(c, domainsSchema);
  const db = getDb(c);
  await db
    .prepare(
      "UPDATE users SET equivalent_domains = ?, excluded_globals = ?, updated_at = ? WHERE uuid = ?"
    )
    .bind(
      JSON.stringify(body.equivalentDomains ?? []),
      JSON.stringify(body.excludedGlobalEquivalentDomains ?? []),
      new Date().toISOString(),
      user.uuid
    )
    .run();
  return c.json({});
}
