import type { Context } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { formatDateRequired } from "../lib/dates";
import { ApiError } from "../lib/errors";
import { parseJson } from "../lib/validation";
import { deleteAttachmentsForUser } from "../services/attachments";
import { getDb } from "../services/db";
import { verifyPasswordWithRotation } from "../services/password-rotation";
import { deleteSendObjectsForUser } from "../services/sends";
import { revokeAllSessions } from "../services/sessions";
import { findSignatureKeyPair, toProfileJson } from "../services/users";

const avatarSchema = z.object({
  avatarColor: z.string().length(7).regex(/^#[0-9a-fA-F]{6}$/u),
});

const secretSchema = z
  .object({
    masterPasswordHash: z.string().min(1).optional(),
    otp: z.string().min(1).optional(),
  })
  .passthrough();

async function verifySecret(c: Context<AppEnv>, body: unknown): Promise<void> {
  const user = c.get("userRecord");
  const parsed = secretSchema.parse(body);
  if (parsed.masterPasswordHash) {
    const valid = await verifyPasswordWithRotation(c, user, parsed.masterPasswordHash);
    if (!valid) {
      throw ApiError.badRequest("Invalid password");
    }
    return;
  }
  if (parsed.otp) {
    // P2 只实现密码校验；OTP 保护操作留待 2FA 扩展端点。
    throw ApiError.badRequest("OTP verification is not supported yet");
  }
  throw ApiError.badRequest("masterPasswordHash cannot be blank");
}

export async function updateAvatar(c: Context<AppEnv>): Promise<Response> {
  const body = await parseJson(c, avatarSchema);
  const user = c.get("userRecord");
  const db = getDb(c);
  await db
    .prepare("UPDATE users SET avatar_color = ?, updated_at = ? WHERE uuid = ?")
    .bind(body.avatarColor, new Date().toISOString(), user.uuid)
    .run();
  const updated = { ...user, avatar_color: body.avatarColor };
  const signatureKeyPair = await findSignatureKeyPair(db, user.uuid);
  return c.json(toProfileJson(updated, false, signatureKeyPair));
}

export async function getApiKey(c: Context<AppEnv>): Promise<Response> {
  const body = await parseJson(c, secretSchema);
  await verifySecret(c, body);
  const user = c.get("userRecord");
  const db = getDb(c);
  const apiKey = user.api_key ?? crypto.randomUUID().replace(/-/gu, "");
  if (!user.api_key) {
    await db
      .prepare("UPDATE users SET api_key = ?, updated_at = ? WHERE uuid = ?")
      .bind(apiKey, new Date().toISOString(), user.uuid)
      .run();
  }
  return c.json({
    apiKey,
    revisionDate: formatDateRequired(new Date().toISOString()),
    object: "apiKey",
  });
}

export async function rotateApiKey(c: Context<AppEnv>): Promise<Response> {
  const body = await parseJson(c, secretSchema);
  await verifySecret(c, body);
  const user = c.get("userRecord");
  const db = getDb(c);
  const apiKey = crypto.randomUUID().replace(/-/gu, "");
  const now = new Date().toISOString();
  await db
    .prepare("UPDATE users SET api_key = ?, updated_at = ? WHERE uuid = ?")
    .bind(apiKey, now, user.uuid)
    .run();
  return c.json({ apiKey, revisionDate: formatDateRequired(now), object: "apiKey" });
}

export async function deleteAccount(c: Context<AppEnv>): Promise<Response> {
  const body = await parseJson(c, secretSchema);
  await verifySecret(c, body);
  const user = c.get("userRecord");
  const db = getDb(c);

  // 先清理 R2 对象；失败则中止删除，避免账户消失后留下无法定位的 orphan。
  await deleteAttachmentsForUser(c.env.ATTACHMENTS, db, user.uuid);
  await deleteSendObjectsForUser(c.env.ATTACHMENTS, user.uuid);

  await revokeAllSessions(db, user.uuid);
  await db.batch([
    db.prepare("DELETE FROM attachments WHERE cipher_uuid IN (SELECT uuid FROM ciphers WHERE user_uuid = ?)").bind(user.uuid),
    db.prepare("DELETE FROM folders_ciphers WHERE cipher_uuid IN (SELECT uuid FROM ciphers WHERE user_uuid = ?)").bind(user.uuid),
    db.prepare("DELETE FROM ciphers WHERE user_uuid = ?").bind(user.uuid),
    db.prepare("DELETE FROM sends WHERE user_uuid = ?").bind(user.uuid),
    db.prepare("DELETE FROM folders WHERE user_uuid = ?").bind(user.uuid),
    db.prepare("DELETE FROM twofactor WHERE user_uuid = ?").bind(user.uuid),
    db.prepare("DELETE FROM twofactor_incomplete WHERE user_uuid = ?").bind(user.uuid),
    db.prepare("DELETE FROM sessions WHERE user_uuid = ?").bind(user.uuid),
    db.prepare("DELETE FROM devices WHERE user_uuid = ?").bind(user.uuid),
    db.prepare("DELETE FROM user_signature_key_pairs WHERE user_uuid = ?").bind(user.uuid),
    // P3：删除账号时清理设备授权与紧急访问（grantor 或 grantee 任一侧）。
    db.prepare("DELETE FROM auth_requests WHERE user_uuid = ?").bind(user.uuid),
    db.prepare("DELETE FROM emergency_access WHERE grantor_uuid = ? OR grantee_uuid = ?").bind(user.uuid, user.uuid),
    db.prepare("DELETE FROM users WHERE uuid = ?").bind(user.uuid),
  ]);
  return c.json({});
}

function mailDisabled(): never {
  throw ApiError.badRequest("Email is not configured on this server");
}

export async function emailToken(c: Context<AppEnv>): Promise<Response> {
  await parseJson(c, secretSchema);
  return mailDisabled();
}

export async function changeEmail(c: Context<AppEnv>): Promise<Response> {
  await parseJson(c, secretSchema);
  return mailDisabled();
}

export async function verifyEmail(c: Context<AppEnv>): Promise<Response> {
  return mailDisabled();
}

export async function verifyEmailToken(c: Context<AppEnv>): Promise<Response> {
  await parseJson(c, z.record(z.string(), z.unknown()));
  return mailDisabled();
}

export async function deleteRecover(c: Context<AppEnv>): Promise<Response> {
  await parseJson(c, z.record(z.string(), z.unknown()));
  return mailDisabled();
}

export async function deleteRecoverToken(c: Context<AppEnv>): Promise<Response> {
  await parseJson(c, z.record(z.string(), z.unknown()));
  return mailDisabled();
}
