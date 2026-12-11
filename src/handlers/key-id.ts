import type { Context } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { ApiError } from "../lib/errors";
import { parseJson } from "../lib/validation";
import { getDb } from "../services/db";

const keyIdSchema = z
  .object({
    userKeyId: z.string().trim().min(1).optional(),
    user_key_id: z.string().trim().min(1).optional(),
  })
  .passthrough();

/**
 * POST /api/accounts/key-management/user-key-id
 *
 * Bitwarden SDK 4.x 登录后会为旧账户回填 user key id。
 * 只允许首次写入；后续 key id 随 key rotation 变化。
 */
export async function setUserKeyId(c: Context<AppEnv>): Promise<Response> {
  const user = c.get("userRecord");
  if (user.key_id !== null) {
    throw ApiError.badRequest("User key id is already set.");
  }

  const body = await parseJson(c, keyIdSchema);
  const keyId = body.userKeyId ?? body.user_key_id;
  if (!keyId) {
    throw ApiError.badRequest("userKeyId cannot be blank");
  }

  await getDb(c)
    .prepare("UPDATE users SET key_id = ?, updated_at = ? WHERE uuid = ?")
    .bind(keyId, new Date().toISOString(), user.uuid)
    .run();

  return c.body(null, 200);
}
