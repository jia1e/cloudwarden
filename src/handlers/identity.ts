import type { Context } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { parseJson } from "../lib/validation";
import { getDb } from "../services/db";
import { KdfType, type PreloginResponse } from "../types";

const preloginSchema = z.object({
  email: z.string().trim().min(1).transform((value) => value.toLowerCase()),
});

interface KdfRow {
  client_kdf_type: number;
  client_kdf_iter: number;
  client_kdf_memory: number | null;
  client_kdf_parallelism: number | null;
}

/**
 * `POST /identity/accounts/prelogin`
 *
 * Returns the KDF parameters a client must use before deriving the master
 * password hash. Unknown emails receive the same defaults as Vaultwarden so a
 * later registration starts with modern parameters.
 */
export async function prelogin(c: Context<AppEnv>): Promise<Response> {
  const { email } = await parseJson(c, preloginSchema);
  const db = getDb(c);

  const user = await db
    .prepare(
      `SELECT client_kdf_type, client_kdf_iter, client_kdf_memory, client_kdf_parallelism
         FROM users
        WHERE email = ?`
    )
    .bind(email)
    .first<KdfRow>();

  const response: PreloginResponse = user
    ? {
        Kdf: user.client_kdf_type as KdfType,
        KdfIterations: user.client_kdf_iter,
        KdfMemory: user.client_kdf_memory,
        KdfParallelism: user.client_kdf_parallelism,
        Object: "prelogin",
      }
    : {
        Kdf: KdfType.PBKDF2,
        KdfIterations: 600_000,
        KdfMemory: null,
        KdfParallelism: null,
        Object: "prelogin",
      };

  return c.json(response);
}
