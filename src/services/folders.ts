import { formatDateRequired } from "../lib/dates";

/** `folders` 表行（snake_case，与 D1 一致）。 */
export interface FolderRecord {
  uuid: string;
  user_uuid: string;
  name: string;
  created_at: string;
  updated_at: string;
}

const FOLDER_COLUMNS = "uuid, user_uuid, name, created_at, updated_at";

/**
 * 生成严格大于上一版本的时间戳。
 *
 * D1 中时间以 ISO 字符串保存，毫秒精度。连续两次写操作可能落在同一毫秒内，
 * 客户端会认为 `RevisionDate` 未变化；这里保证每次写入至少前进 1ms。
 */
function nextTimestamp(previous: string): string {
  const previousMs = Date.parse(previous);
  const now = Date.now();
  const nextMs = Number.isNaN(previousMs) ? now : Math.max(now, previousMs + 1);
  return new Date(nextMs).toISOString();
}

/** 文件夹响应（protocol.md 6.3）。 */
export function toFolderJson(folder: FolderRecord): Record<string, unknown> {
  return {
    id: folder.uuid,
    revisionDate: formatDateRequired(folder.updated_at),
    name: folder.name,
    object: "folder",
  };
}

export async function listFoldersForUser(
  db: D1Database,
  userUuid: string
): Promise<FolderRecord[]> {
  const { results } = await db
    .prepare(
      `SELECT ${FOLDER_COLUMNS} FROM folders WHERE user_uuid = ? ORDER BY created_at ASC, uuid ASC`
    )
    .bind(userUuid)
    .all<FolderRecord>();
  return results;
}

export async function findFolderByUuidAndUser(
  db: D1Database,
  uuid: string,
  userUuid: string
): Promise<FolderRecord | null> {
  return await db
    .prepare(`SELECT ${FOLDER_COLUMNS} FROM folders WHERE uuid = ? AND user_uuid = ?`)
    .bind(uuid, userUuid)
    .first<FolderRecord>();
}

/** 校验 folderId 是否属于当前用户；cipher 写入前调用。 */
export async function folderExistsForUser(
  db: D1Database,
  uuid: string,
  userUuid: string
): Promise<boolean> {
  const row = await findFolderByUuidAndUser(db, uuid, userUuid);
  return row !== null;
}

/** 构造文件夹 INSERT 语句；供单条创建与批量导入复用。 */
export function insertFolderStatement(
  db: D1Database,
  userUuid: string,
  name: string,
  uuid: string,
  now: string
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO folders (uuid, user_uuid, name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)`
    )
    .bind(uuid, userUuid, name, now, now);
}

export async function insertFolder(
  db: D1Database,
  userUuid: string,
  name: string
): Promise<FolderRecord> {
  const uuid = crypto.randomUUID();
  const now = new Date().toISOString();
  await insertFolderStatement(db, userUuid, name, uuid, now).run();

  return { uuid, user_uuid: userUuid, name, created_at: now, updated_at: now };
}

/** 更新文件夹名称；调用方需先确认归属。 */
export async function saveFolderName(
  db: D1Database,
  folder: FolderRecord,
  name: string
): Promise<FolderRecord> {
  const updatedAt = nextTimestamp(folder.updated_at);
  await db
    .prepare("UPDATE folders SET name = ?, updated_at = ? WHERE uuid = ? AND user_uuid = ?")
    .bind(name, updatedAt, folder.uuid, folder.user_uuid)
    .run();

  return { ...folder, name, updated_at: updatedAt };
}

/**
 * 删除文件夹：先清理 `folders_ciphers` 映射，再删除文件夹。
 * cipher 本身不删除（M2 B3）。
 */
export async function deleteFolderRecord(
  db: D1Database,
  folder: FolderRecord
): Promise<void> {
  await db.batch([
    db.prepare("DELETE FROM folders_ciphers WHERE folder_uuid = ?").bind(folder.uuid),
    db
      .prepare("DELETE FROM folders WHERE uuid = ? AND user_uuid = ?")
      .bind(folder.uuid, folder.user_uuid),
  ]);
}
