import { deleteAttachmentsForUser } from "./attachments";
import { deleteSendObjectsForUser } from "./sends";
import { revokeAllSessions } from "./sessions";

/**
 * 永久删除账号及其全部数据（含 R2 对象）。
 *
 * 先清理 R2，失败则中止，避免账户消失后留下无法定位的 orphan；
 * D1 侧使用单次 batch 删除所有关联行。
 */
export async function deleteUserAccount(
  db: D1Database,
  bucket: R2Bucket | undefined,
  userUuid: string
): Promise<void> {
  await deleteAttachmentsForUser(bucket, db, userUuid);
  await deleteSendObjectsForUser(bucket, userUuid);

  await revokeAllSessions(db, userUuid);
  await db.batch([
    db
      .prepare("DELETE FROM attachments WHERE cipher_uuid IN (SELECT uuid FROM ciphers WHERE user_uuid = ?)")
      .bind(userUuid),
    db
      .prepare("DELETE FROM folders_ciphers WHERE cipher_uuid IN (SELECT uuid FROM ciphers WHERE user_uuid = ?)")
      .bind(userUuid),
    db.prepare("DELETE FROM ciphers WHERE user_uuid = ?").bind(userUuid),
    db.prepare("DELETE FROM sends WHERE user_uuid = ?").bind(userUuid),
    db.prepare("DELETE FROM folders WHERE user_uuid = ?").bind(userUuid),
    db.prepare("DELETE FROM twofactor WHERE user_uuid = ?").bind(userUuid),
    db.prepare("DELETE FROM twofactor_incomplete WHERE user_uuid = ?").bind(userUuid),
    db.prepare("DELETE FROM sessions WHERE user_uuid = ?").bind(userUuid),
    db.prepare("DELETE FROM devices WHERE user_uuid = ?").bind(userUuid),
    db.prepare("DELETE FROM user_signature_key_pairs WHERE user_uuid = ?").bind(userUuid),
    // P3：删除账号时清理设备授权与紧急访问（grantor 或 grantee 任一侧）。
    db.prepare("DELETE FROM auth_requests WHERE user_uuid = ?").bind(userUuid),
    db
      .prepare("DELETE FROM emergency_access WHERE grantor_uuid = ? OR grantee_uuid = ?")
      .bind(userUuid, userUuid),
    db.prepare("DELETE FROM users WHERE uuid = ?").bind(userUuid),
  ]);
}
