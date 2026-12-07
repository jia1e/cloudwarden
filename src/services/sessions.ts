import { randomToken, sha256Hex } from "../lib/crypto";
import type { SessionRecord } from "../types";

export const ACCESS_TOKEN_TTL_SECONDS = 2 * 60 * 60;
export const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60;

function expiresAtFromNow(ttlSeconds: number): string {
  return new Date(Date.now() + ttlSeconds * 1000).toISOString();
}

export interface NewSessionInput {
  userId: string;
  deviceId: string;
  refreshToken: string;
}

/** 创建会话，仅保存 refresh token 的 SHA-256 哈希。 */
export async function createSession(
  db: D1Database,
  input: NewSessionInput
): Promise<void> {
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO sessions (id, user_uuid, device_uuid, refresh_token_hash, expires_at, created_at, revoked_at)
       VALUES (?, ?, ?, ?, ?, ?, NULL)`
    )
    .bind(
      crypto.randomUUID(),
      input.userId,
      input.deviceId,
      await sha256Hex(input.refreshToken),
      expiresAtFromNow(REFRESH_TOKEN_TTL_SECONDS),
      now
    )
    .run();
}

/** 按 refresh token 查找会话（哈希后匹配）。 */
export async function findSessionByRefreshToken(
  db: D1Database,
  refreshToken: string
): Promise<SessionRecord | null> {
  return await db
    .prepare("SELECT * FROM sessions WHERE refresh_token_hash = ?")
    .bind(await sha256Hex(refreshToken))
    .first<SessionRecord>();
}

export async function revokeSession(db: D1Database, sessionId: string): Promise<void> {
  await db
    .prepare("UPDATE sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL")
    .bind(new Date().toISOString(), sessionId)
    .run();
}

export async function revokeAllSessions(db: D1Database, userId: string): Promise<void> {
  await db
    .prepare("UPDATE sessions SET revoked_at = ? WHERE user_uuid = ? AND revoked_at IS NULL")
    .bind(new Date().toISOString(), userId)
    .run();
}

/** 轮换：撤销旧会话并插入新会话（D1 batch 原子执行）。 */
export async function rotateSession(
  db: D1Database,
  oldSessionId: string,
  input: NewSessionInput
): Promise<void> {
  const now = new Date().toISOString();
  const newId = crypto.randomUUID();
  const hash = await sha256Hex(input.refreshToken);
  await db.batch([
    db
      .prepare("UPDATE sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL")
      .bind(now, oldSessionId),
    db
      .prepare(
        `INSERT INTO sessions (id, user_uuid, device_uuid, refresh_token_hash, expires_at, created_at, revoked_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL)`
      )
      .bind(
        newId,
        input.userId,
        input.deviceId,
        hash,
        expiresAtFromNow(REFRESH_TOKEN_TTL_SECONDS),
        now
      ),
  ]);
}

export function isSessionActive(session: SessionRecord, now = new Date()): boolean {
  if (session.revoked_at !== null) {
    return false;
  }
  return new Date(session.expires_at).getTime() > now.getTime();
}

export { randomToken };
