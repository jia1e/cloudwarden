import { ApiError } from "../lib/errors";
import { touchUserRevision } from "./users";
import { formatDate, formatDateRequired } from "../lib/dates";

/** `ciphers` 表行；folder 通过 `folders_ciphers` 关联。 */
export interface CipherRow {
  uuid: string;
  user_uuid: string;
  type: number;
  name: string;
  notes: string | null;
  fields: string | null;
  data: string;
  favorite: number;
  reprompt: number;
  key: string | null;
  password_history: string | null;
  deleted_at: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
  folder_uuid: string | null;
}

export type CipherTypeKey =
  | "login"
  | "secureNote"
  | "card"
  | "identity"
  | "sshKey"
  | "bankAccount"
  | "driversLicense"
  | "passport";

/** 请求中的类型对象；原样存储，不做加密内容解析。 */
export interface CipherDataInput {
  login?: Record<string, unknown> | null;
  card?: Record<string, unknown> | null;
  identity?: Record<string, unknown> | null;
  secureNote?: Record<string, unknown> | null;
  sshKey?: Record<string, unknown> | null;
  bankAccount?: Record<string, unknown> | null;
  driversLicense?: Record<string, unknown> | null;
  passport?: Record<string, unknown> | null;
}

/** 创建 cipher 时写入的完整字段。 */
export interface CipherCreateValues {
  type: number;
  name: string;
  notes: string | null;
  favorite: number;
  reprompt: number;
  key: string | null;
  data: string;
  fields: string | null;
  passwordHistory: string | null;
  folderId: string | null;
}

/** 更新 cipher 时的完整字段；folderChanged 决定是否重写关联表。 */
export interface CipherUpdateValues extends Omit<CipherCreateValues, "folderId"> {
  folderId: string | null;
  folderChanged: boolean;
}

export interface ExistingCipherRef {
  uuid: string;
  updated_at: string;
}

const CIPHER_COLUMNS = `c.uuid, c.user_uuid, c.type, c.name, c.notes, c.fields, c.data,
  c.favorite, c.reprompt, c.key, c.password_history, c.deleted_at, c.archived_at,
  c.created_at, c.updated_at, fc.folder_uuid`;

const CIPHER_SELECT = `SELECT ${CIPHER_COLUMNS}
  FROM ciphers c
  LEFT JOIN folders_ciphers fc ON fc.cipher_uuid = c.uuid`;

/** 单条查询的 ids 分块大小：加上 user_uuid 后不超过 D1 的绑定参数上限。 */
const ID_CHUNK_SIZE = 50;
/** 多行 INSERT 每行两个参数，分块更小。 */
const INSERT_CHUNK_SIZE = 40;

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

function nextTimestamp(previous: string | null): string {
  const previousMs = previous === null ? Number.NaN : Date.parse(previous);
  const now = Date.now();
  const nextMs = Number.isNaN(previousMs) ? now : Math.max(now, previousMs + 1);
  return new Date(nextMs).toISOString();
}

/** 取一批 cipher 中最新的 updated_at，并生成严格递增的新时间戳。 */
function nextBatchTimestamp(refs: ExistingCipherRef[]): string {
  let latest: string | null = null;
  for (const ref of refs) {
    if (latest === null || Date.parse(ref.updated_at) > Date.parse(latest)) {
      latest = ref.updated_at;
    }
  }
  return nextTimestamp(latest);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseJsonObject(text: string | null): Record<string, unknown> {
  if (!text) {
    return {};
  }
  try {
    const value: unknown = JSON.parse(text);
    return isRecord(value) ? value : {};
  } catch {
    return {};
  }
}

function parseJsonArray(text: string | null): unknown[] {
  if (!text) {
    return [];
  }
  try {
    const value: unknown = JSON.parse(text);
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

/** cipher type 与 data JSON 键的对应关系（1=Login … 5=SSH key）。 */
export function cipherTypeKey(type: number): CipherTypeKey | null {
  switch (type) {
    case 1:
      return "login";
    case 2:
      return "secureNote";
    case 3:
      return "card";
    case 4:
      return "identity";
    case 5:
      return "sshKey";
    case 6:
      return "bankAccount";
    case 7:
      return "driversLicense";
    case 8:
      return "passport";
    default:
      return null;
  }
}

/**
 * 将请求中的类型对象序列化为 `data` JSON。
 *
 * 只保存与当前 type 匹配的键，避免不同 cipher 类型的载荷互相串入。
 */
export function serializeCipherData(input: CipherDataInput, type: number): string {
  const field = cipherTypeKey(type);
  if (field === null) {
    return "{}";
  }
  const value = input[field];
  if (value === undefined || value === null) {
    return "{}";
  }
  return JSON.stringify({ [field]: value });
}

/** 请求是否显式携带了任一类型对象（用于区分“清空”与“未提供”）。 */
export function hasCipherTypeObject(input: CipherDataInput): boolean {
  return (
    input.login !== undefined ||
    input.card !== undefined ||
    input.identity !== undefined ||
    input.secureNote !== undefined ||
    input.sshKey !== undefined ||
    input.bankAccount !== undefined ||
    input.driversLicense !== undefined ||
    input.passport !== undefined
  );
}

function parseNullableArray(text: string | null): unknown[] | null {
  if (text === null) {
    return null;
  }
  return parseJsonArray(text);
}

function isBlobData(text: string): boolean {
  if (!text) {
    return false;
  }
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === "string";
  } catch {
    return true;
  }
}

function normalizeLogin(data: Record<string, unknown>): Record<string, unknown> | null {
  const login = data.login;
  if (login === null || typeof login !== "object" || Array.isArray(login)) {
    return login === null ? null : {};
  }
  const value = { ...(login as Record<string, unknown>) };
  const uris = Array.isArray(value.uris) ? (value.uris as unknown[]) : [];
  value.uri = null;
  if (uris.length > 0 && uris[0] !== null && typeof uris[0] === "object") {
    const first = uris[0] as Record<string, unknown>;
    for (const item of uris) {
      if (item !== null && typeof item === "object") {
        const entry = item as Record<string, unknown>;
        if (typeof entry.match === "string") {
          const parsed = Number.parseInt(entry.match, 10);
          entry.match = Number.isNaN(parsed) ? null : parsed;
        }
      }
    }
    value.uri = first.uri ?? null;
  }
  if (typeof value.passwordRevisionDate === "string") {
    value.passwordRevisionDate = formatDate(value.passwordRevisionDate);
  }
  return value;
}

/**
 * cipher 响应（Vaultwarden cipherDetails，lowercase）。
 * attachments 为空时按 Vaultwarden 返回 null；非空时由调用方提供已序列化数组。
 */
export function toCipherJson(
  row: CipherRow,
  attachments: Record<string, unknown>[] | null = null
): Record<string, unknown> {
  const data = parseJsonObject(row.data);
  const field = cipherTypeKey(row.type);
  const blob = isBlobData(row.data);
  const typeData = blob
    ? null
    : field === "login"
      ? normalizeLogin(data)
      : field === "secureNote"
        ? data.secureNote && typeof data.secureNote === "object"
          ? data.secureNote
          : { type: 0 }
        : field === "card"
          ? (data.card ?? null)
          : field === "identity"
            ? (data.identity ?? null)
            : field === "sshKey"
              ? (data.sshKey ?? null)
              : field === "bankAccount"
                ? (data.bankAccount ?? null)
                : field === "driversLicense"
                  ? (data.driversLicense ?? null)
                  : field === "passport"
                    ? (data.passport ?? null)
                    : null;

  const result: Record<string, unknown> = {
    object: "cipherDetails",
    id: row.uuid,
    type: row.type,
    creationDate: formatDateRequired(row.created_at),
    revisionDate: formatDateRequired(row.updated_at),
    deletedDate: formatDate(row.deleted_at),
    reprompt: row.reprompt,
    organizationId: null,
    key: row.key,
    attachments,
    organizationUseTotp: true,
    collectionIds: [],
    name: blob ? null : row.name,
    notes: row.notes,
    fields: parseNullableArray(row.fields),
    passwordHistory: parseNullableArray(row.password_history),
    folderId: row.folder_uuid,
    favorite: row.favorite === 1,
    archivedDate: formatDate(row.archived_at),
    edit: true,
    viewPassword: true,
    permissions: { delete: true, restore: true },
    data: undefined,
    login: null,
    secureNote: null,
    card: null,
    identity: null,
    sshKey: null,
    bankAccount: null,
    driversLicense: null,
    passport: null,
  };

  if (blob) {
    result.data = row.data;
  } else if (field !== null) {
    result[field] = typeData;
  }
  if (result.data === undefined) {
    delete result.data;
  }
  return result;
}

/**
 * 同一条 cipher 在 JOIN 后可能因多个 folder 映射出现多行；
 * MVP 只保留一个（优先已映射的 folder）。
 */
function dedupeRows(rows: CipherRow[]): CipherRow[] {
  const byId = new Map<string, CipherRow>();
  for (const row of rows) {
    const existing = byId.get(row.uuid);
    if (!existing) {
      byId.set(row.uuid, row);
      continue;
    }
    if (existing.folder_uuid === null && row.folder_uuid !== null) {
      byId.set(row.uuid, row);
    }
  }
  return Array.from(byId.values());
}

/** 一次 LEFT JOIN 查询当前用户全部未删除 cipher（含 folder 映射）。 */
export async function listCipherRows(
  db: D1Database,
  userUuid: string
): Promise<CipherRow[]> {
  const { results } = await db
    .prepare(
      `${CIPHER_SELECT}
       WHERE c.user_uuid = ? AND c.deleted_at IS NULL
       ORDER BY c.updated_at DESC, c.uuid ASC`
    )
    .bind(userUuid)
    .all<CipherRow>();
  return dedupeRows(results);
}

export async function findCipherRow(
  db: D1Database,
  userUuid: string,
  uuid: string,
  includeDeleted = false
): Promise<CipherRow | null> {
  const deletedFilter = includeDeleted ? "" : " AND c.deleted_at IS NULL";
  return await db
    .prepare(`${CIPHER_SELECT} WHERE c.uuid = ? AND c.user_uuid = ?${deletedFilter}`)
    .bind(uuid, userUuid)
    .first<CipherRow>();
}

function folderCipherStatement(
  db: D1Database,
  cipherUuid: string,
  folderUuid: string
): D1PreparedStatement {
  return db
    .prepare("INSERT INTO folders_ciphers (cipher_uuid, folder_uuid) VALUES (?, ?)")
    .bind(cipherUuid, folderUuid);
}

/**
 * 构造 cipher 的 INSERT 语句（含可选的 folder 映射）；供单条创建与批量导入复用。
 * 返回生成的 uuid，便于调用方关联 folderRelationships。
 */
export function insertCipherStatements(
  db: D1Database,
  userUuid: string,
  values: CipherCreateValues,
  options: { uuid?: string; now?: string } = {}
): { id: string; now: string; statements: D1PreparedStatement[] } {
  const uuid = options.uuid ?? crypto.randomUUID();
  const now = options.now ?? new Date().toISOString();

  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO ciphers (
          uuid, user_uuid, type, name, notes, fields, data,
          favorite, reprompt, key, password_history, deleted_at,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`
      )
      .bind(
        uuid,
        userUuid,
        values.type,
        values.name,
        values.notes,
        values.fields,
        values.data,
        values.favorite,
        values.reprompt,
        values.key,
        values.passwordHistory,
        now,
        now
      ),
  ];

  if (values.folderId !== null) {
    statements.push(folderCipherStatement(db, uuid, values.folderId));
  }
  return { id: uuid, now, statements };
}

export async function insertCipherRow(
  db: D1Database,
  userUuid: string,
  values: CipherCreateValues
): Promise<CipherRow> {
  const { id: uuid, now, statements } = insertCipherStatements(db, userUuid, values);
  await db.batch(statements);

  return {
    uuid,
    user_uuid: userUuid,
    type: values.type,
    name: values.name,
    notes: values.notes,
    fields: values.fields,
    data: values.data,
    favorite: values.favorite,
    reprompt: values.reprompt,
    key: values.key,
    password_history: values.passwordHistory,
    deleted_at: null,
    archived_at: null,
    created_at: now,
    updated_at: now,
    folder_uuid: values.folderId,
  };
}

/** 更新 cipher 行与（可选）folder 映射；调用方需先确认归属与 folder 合法性。 */
export async function updateCipherRow(
  db: D1Database,
  userUuid: string,
  existing: CipherRow,
  values: CipherUpdateValues
): Promise<CipherRow> {
  const updatedAt = nextTimestamp(existing.updated_at);

  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `UPDATE ciphers
            SET type = ?, name = ?, notes = ?, fields = ?, data = ?,
                favorite = ?, reprompt = ?, key = ?, password_history = ?,
                updated_at = ?
          WHERE uuid = ? AND user_uuid = ?`
      )
      .bind(
        values.type,
        values.name,
        values.notes,
        values.fields,
        values.data,
        values.favorite,
        values.reprompt,
        values.key,
        values.passwordHistory,
        updatedAt,
        existing.uuid,
        userUuid
      ),
  ];

  if (values.folderChanged) {
    statements.push(
      db.prepare("DELETE FROM folders_ciphers WHERE cipher_uuid = ?").bind(existing.uuid)
    );
    if (values.folderId !== null) {
      statements.push(folderCipherStatement(db, existing.uuid, values.folderId));
    }
  }
  await db.batch(statements);

  return {
    ...existing,
    type: values.type,
    name: values.name,
    notes: values.notes,
    fields: values.fields,
    data: values.data,
    favorite: values.favorite,
    reprompt: values.reprompt,
    key: values.key,
    password_history: values.passwordHistory,
    updated_at: updatedAt,
    folder_uuid: values.folderChanged ? values.folderId : existing.folder_uuid,
  };
}

/** 软删除：只写 deleted_at/updated_at；已删除条目原样返回（幂等）。 */
export async function softDeleteCipherRow(
  db: D1Database,
  userUuid: string,
  existing: CipherRow
): Promise<CipherRow> {
  if (existing.deleted_at !== null) {
    return existing;
  }

  const now = nextTimestamp(existing.updated_at);
  const result = await db
    .prepare(
      "UPDATE ciphers SET deleted_at = ?, updated_at = ? WHERE uuid = ? AND user_uuid = ?"
    )
    .bind(now, now, existing.uuid, userUuid)
    .run();

  if (result.meta.changes === 0) {
    throw ApiError.notFound();
  }

  return { ...existing, deleted_at: now, updated_at: now };
}

/** 恢复：清空 deleted_at；未删除条目原样返回（幂等）。 */
export async function restoreCipherRow(
  db: D1Database,
  userUuid: string,
  existing: CipherRow
): Promise<CipherRow> {
  if (existing.deleted_at === null) {
    return existing;
  }

  const now = nextTimestamp(existing.updated_at);
  const result = await db
    .prepare(
      "UPDATE ciphers SET deleted_at = NULL, updated_at = ? WHERE uuid = ? AND user_uuid = ?"
    )
    .bind(now, existing.uuid, userUuid)
    .run();

  if (result.meta.changes === 0) {
    throw ApiError.notFound();
  }

  return { ...existing, deleted_at: null, updated_at: now };
}

/** 永久删除：清理 folders_ciphers、attachments 元数据后删除 cipher。 */
export async function deleteCipherRow(
  db: D1Database,
  userUuid: string,
  cipherUuid: string
): Promise<void> {
  await db.batch([
    db
      .prepare(
        `DELETE FROM folders_ciphers
          WHERE cipher_uuid = ?
            AND EXISTS (SELECT 1 FROM ciphers WHERE uuid = ? AND user_uuid = ?)`
      )
      .bind(cipherUuid, cipherUuid, userUuid),
    db.prepare("DELETE FROM attachments WHERE cipher_uuid = ?").bind(cipherUuid),
    db
      .prepare("DELETE FROM ciphers WHERE uuid = ? AND user_uuid = ?")
      .bind(cipherUuid, userUuid),
  ]);
}

/**
 * 批量校验归属并返回 cipher 的 uuid/updated_at。
 * 分块查询，避免 ids 数量超过 D1 绑定参数上限。
 */
export async function findCipherRefsForUser(
  db: D1Database,
  userUuid: string,
  ids: string[],
  includeDeleted: boolean
): Promise<ExistingCipherRef[]> {
  const byId = new Map<string, ExistingCipherRef>();
  const deletedFilter = includeDeleted ? "" : " AND deleted_at IS NULL";

  for (const group of chunk(ids, ID_CHUNK_SIZE)) {
    const sql = `SELECT uuid, updated_at FROM ciphers
      WHERE user_uuid = ? AND uuid IN (${placeholders(group.length)})${deletedFilter}`;
    const { results } = await db
      .prepare(sql)
      .bind(userUuid, ...group)
      .all<ExistingCipherRef>();
    for (const row of results) {
      byId.set(row.uuid, row);
    }
  }

  return Array.from(byId.values());
}

/**
 * 批量移动：重写 folders_ciphers 映射并推进 updated_at。
 * 调用方需确认所有 ids 均属于当前用户且 folder 合法。
 */
export async function moveCipherRows(
  db: D1Database,
  userUuid: string,
  refs: ExistingCipherRef[],
  folderId: string | null
): Promise<void> {
  if (refs.length === 0) {
    return;
  }

  const ids = refs.map((ref) => ref.uuid);
  const updatedAt = nextBatchTimestamp(refs);
  const statements: D1PreparedStatement[] = [];

  for (const group of chunk(ids, ID_CHUNK_SIZE)) {
    statements.push(
      db
        .prepare(
          `UPDATE ciphers SET updated_at = ?
            WHERE user_uuid = ? AND uuid IN (${placeholders(group.length)})`
        )
        .bind(updatedAt, userUuid, ...group)
    );
  }

  for (const group of chunk(ids, ID_CHUNK_SIZE)) {
    statements.push(
      db
        .prepare(
          `DELETE FROM folders_ciphers WHERE cipher_uuid IN (${placeholders(group.length)})`
        )
        .bind(...group)
    );
  }

  if (folderId !== null) {
    for (const group of chunk(ids, INSERT_CHUNK_SIZE)) {
      const rows = group.map(() => "(?, ?)").join(", ");
      const values = group.flatMap((id) => [id, folderId]);
      statements.push(
        db
          .prepare(`INSERT INTO folders_ciphers (cipher_uuid, folder_uuid) VALUES ${rows}`)
          .bind(...values)
      );
    }
  }

  await db.batch(statements);
}

/** 批量软删除；已删除条目保持原 deleted_at（幂等）。 */
export async function softDeleteCipherRows(
  db: D1Database,
  userUuid: string,
  refs: ExistingCipherRef[]
): Promise<void> {
  if (refs.length === 0) {
    return;
  }

  const ids = refs.map((ref) => ref.uuid);
  const updatedAt = nextBatchTimestamp(refs);
  const statements: D1PreparedStatement[] = [];

  for (const group of chunk(ids, ID_CHUNK_SIZE)) {
    statements.push(
      db
        .prepare(
          `UPDATE ciphers SET deleted_at = ?, updated_at = ?
            WHERE user_uuid = ? AND deleted_at IS NULL
              AND uuid IN (${placeholders(group.length)})`
        )
        .bind(updatedAt, updatedAt, userUuid, ...group)
    );
  }

  await db.batch(statements);
}

/** 归档/取消归档单条 cipher；返回更新后的行。 */
export async function setCipherArchived(
  db: D1Database,
  userUuid: string,
  uuid: string,
  archived: boolean
): Promise<CipherRow | null> {
  const existing = await findCipherRow(db, userUuid, uuid, true);
  if (!existing) {
    return null;
  }
  const now = new Date().toISOString();
  await db
    .prepare("UPDATE ciphers SET archived_at = ?, updated_at = ? WHERE uuid = ? AND user_uuid = ?")
    .bind(archived ? now : null, now, uuid, userUuid)
    .run();
  await touchUserRevision(db, userUuid);
  return await findCipherRow(db, userUuid, uuid, true);
}

/**
 * 批量归档/取消归档：一条 UPDATE 覆盖一组 id，避免 500 个 id 触发上千次 D1 调用。
 * 只影响当前用户的 cipher；不存在的 id 静默跳过（与单条接口的 404 语义区分）。
 */
export async function archiveCipherRows(
  db: D1Database,
  userUuid: string,
  ids: string[],
  archived: boolean
): Promise<number> {
  if (ids.length === 0) {
    return 0;
  }
  const now = new Date().toISOString();
  let changed = 0;
  for (const group of chunk(ids, ID_CHUNK_SIZE)) {
    const result = await db
      .prepare(
        `UPDATE ciphers SET archived_at = ?, updated_at = ?
          WHERE user_uuid = ? AND uuid IN (${placeholders(group.length)})`
      )
      .bind(archived ? now : null, now, userUuid, ...group)
      .run();
    changed += result.meta.changes ?? 0;
  }
  if (changed > 0) {
    await touchUserRevision(db, userUuid);
  }
  return changed;
}

/** 批量恢复被软删除的 cipher（单条 UPDATE 覆盖一组 id）。 */
export async function restoreCipherRows(
  db: D1Database,
  userUuid: string,
  ids: string[]
): Promise<number> {
  if (ids.length === 0) {
    return 0;
  }
  const now = new Date().toISOString();
  let restored = 0;
  for (const group of chunk(ids, ID_CHUNK_SIZE)) {
    const result = await db
      .prepare(
        `UPDATE ciphers SET deleted_at = NULL, updated_at = ?
          WHERE user_uuid = ? AND deleted_at IS NOT NULL
            AND uuid IN (${placeholders(group.length)})`
      )
      .bind(now, userUuid, ...group)
      .run();
    restored += result.meta.changes ?? 0;
  }
  if (restored > 0) {
    await touchUserRevision(db, userUuid);
  }
  return restored;
}

/** 永久清空当前用户回收站（Vaultwarden `/ciphers/purge` 语义）。 */
export async function purgeUserVault(db: D1Database, userUuid: string): Promise<void> {
  await db.batch([
    db.prepare("DELETE FROM attachments WHERE cipher_uuid IN (SELECT uuid FROM ciphers WHERE user_uuid = ?)").bind(userUuid),
    db.prepare("DELETE FROM folders_ciphers WHERE cipher_uuid IN (SELECT uuid FROM ciphers WHERE user_uuid = ?)").bind(userUuid),
    db.prepare("DELETE FROM ciphers WHERE user_uuid = ?").bind(userUuid),
    db.prepare("DELETE FROM folders WHERE user_uuid = ?").bind(userUuid),
  ]);
  await touchUserRevision(db, userUuid);
}
