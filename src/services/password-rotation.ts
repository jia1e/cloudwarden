import type { Context } from "hono";
import type { AppEnv } from "../env";
import { hashPasswordForStorage, verifyPasswordHash } from "../lib/crypto";
import { getDb } from "./db";
import type { UserRecord } from "../types";

/**
 * 密码校验 + pepper 轮换：
 * - 先按当前 pepper 校验；
 * - 失败且配置了 PASSWORD_PEPPER_PREVIOUS 时按旧值校验；
 * - 旧值命中后立即用当前 pepper 重写哈希。
 */
export async function verifyPasswordWithRotation(
  c: Context<AppEnv>,
  user: UserRecord,
  clientHash: string
): Promise<boolean> {
  if (await verifyPasswordHash(clientHash, user.password_hash, c.env.PASSWORD_PEPPER)) {
    return true;
  }
  const previous = c.env.PASSWORD_PEPPER_PREVIOUS;
  if (!previous) {
    return false;
  }
  if (!(await verifyPasswordHash(clientHash, user.password_hash, previous))) {
    return false;
  }
  const rehashed = await hashPasswordForStorage(clientHash, c.env.PASSWORD_PEPPER);
  await getDb(c)
    .prepare("UPDATE users SET password_hash = ?, updated_at = ? WHERE uuid = ?")
    .bind(rehashed, new Date().toISOString(), user.uuid)
    .run();
  user.password_hash = rehashed;
  return true;
}
