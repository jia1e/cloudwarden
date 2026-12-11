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

/**
 * 轮换：撤销旧会话并插入新会话。
 *
 * 先用条件 UPDATE 抢占旧会话（`revoked_at IS NULL`），只有真正撤销成功
 * （`meta.changes === 1`）才插入新会话。并发 refresh 使用同一 token 时，
 * 只有一个请求能完成轮换，其余请求返回 false 并收到 `invalid_grant`。
 */
export async function rotateSession(
  db: D1Database,
  oldSessionId: string,
  input: NewSessionInput
): Promise<boolean> {
  const now = new Date().toISOString();
  const newId = crypto.randomUUID();
  const hash = await sha256Hex(input.refreshToken);
  const revoked = await db
    .prepare("UPDATE sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL")
    .bind(now, oldSessionId)
    .run();
  if ((revoked.meta.changes ?? 0) === 0) {
    return false;
  }
  await db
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
    )
    .run();
  return true;
}

export function isSessionActive(session: SessionRecord, now = new Date()): boolean {
  if (session.revoked_at !== null) {
    return false;
  }
  return new Date(session.expires_at).getTime() > now.getTime();
}

export { randomToken };
