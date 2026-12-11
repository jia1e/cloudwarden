import type { Context } from "hono";
import type { AppEnv } from "../env";
import { z } from "zod";
import { buildAccountKeys } from "../lib/account-keys";
import { ApiError } from "../lib/errors";
import { parseJson } from "../lib/validation";
import { getDb } from "../services/db";
import {
  findSignatureKeyPair,
  findUserById,
  insertSignatureKeyPair,
  type NewSignatureKeyPairInput,
} from "../services/users";
import type { UserRecord } from "../types";

const keyPairSchema = z
  .object({
    wrappedPrivateKey: z.string().min(1),
    publicKey: z.string().min(1),
    signedPublicKey: z.string().min(1).nullable().optional(),
  })
  .passthrough();

const signatureKeyPairSchema = z
  .object({
    signatureAlgorithm: z.string().min(1),
    wrappedSigningKey: z.string().min(1),
    verifyingKey: z.string().min(1),
  })
  .passthrough();

const securityStateSchema = z
  .object({
    securityState: z.string().min(1),
    securityVersion: z.number().int(),
  })
  .passthrough();

const accountKeysSchema = z
  .object({
    userKeyEncryptedAccountPrivateKey: z.string().optional(),
    accountPublicKey: z.string().optional(),
    publicKeyEncryptionKeyPair: keyPairSchema.optional(),
    signatureKeyPair: signatureKeyPairSchema.optional(),
    securityState: securityStateSchema.optional(),
  })
  .passthrough();

const keysSchema = z
  .object({
    publicKey: z.string().optional(),
    encryptedPrivateKey: z.string().optional(),
    accountKeys: accountKeysSchema.optional(),
    userKeyId: z.string().optional(),
  })
  .passthrough();

type KeysBody = z.infer<typeof keysSchema>;

function signatureAlgorithm(value: string): number {
  if (value === "ed25519") {
    return 0;
  }
  if (value === "mldsa44") {
    return 1;
  }
  throw ApiError.badRequest("Invalid signature algorithm");
}

function keysJson(user: UserRecord, signatureKeyPair: Awaited<ReturnType<typeof findSignatureKeyPair>>) {
  return {
    key: user.key !== null && user.key.length > 0 ? user.key : null,
    publicKey: user.public_key,
    privateKey: user.private_key,
    accountKeys: buildAccountKeys(user, signatureKeyPair),
    object: "keys",
  };
}

/** GET /api/users/:id/public-key —— Vaultwarden 紧急访问/组织邀请使用的公钥查询。 */
export async function getUserPublicKey(c: Context<AppEnv>): Promise<Response> {
  const userId = c.req.param("id");
  if (!userId) {
    throw ApiError.notFound("User doesn't exist");
  }
  const user = await findUserById(getDb(c), userId);
  if (!user) {
    throw ApiError.notFound("User doesn't exist");
  }
  if (!user.public_key) {
    throw ApiError.notFound("User has no public_key");
  }
  return c.json({
    userId: user.uuid,
    publicKey: user.public_key,
    object: "userKey",
  });
}

export async function getKeys(c: Context<AppEnv>): Promise<Response> {
  const user = c.get("userRecord") as UserRecord;
  if (user.private_key === null || user.public_key === null) {
    throw ApiError.notFound("User has no key pair");
  }
  const signatureKeyPair = await findSignatureKeyPair(c.env.DB, user.uuid);
  return c.json(keysJson(user, signatureKeyPair));
}

export async function postKeys(c: Context<AppEnv>): Promise<Response> {
  const user = c.get("userRecord") as UserRecord;
  if (user.private_key !== null || user.public_key !== null) {
    throw ApiError.badRequest("User has existing keypair");
  }

  const body: KeysBody = await parseJson(c, keysSchema);
  const accountKeys = body.accountKeys;
  const keyPair = accountKeys?.publicKeyEncryptionKeyPair;

  const privateKey =
    keyPair?.wrappedPrivateKey ??
    accountKeys?.userKeyEncryptedAccountPrivateKey ??
    body.encryptedPrivateKey;
  const publicKey = keyPair?.publicKey ?? accountKeys?.accountPublicKey ?? body.publicKey;

  if (!privateKey || !publicKey) {
    throw ApiError.badRequest("PublicKey and EncryptedPrivateKey are required");
  }

  const signedPublicKey = keyPair?.signedPublicKey ?? null;
  const signature = accountKeys?.signatureKeyPair ?? null;
  const security = accountKeys?.securityState ?? null;
  const hasV2 = signedPublicKey !== null || signature !== null || security !== null;
  if (hasV2 && (!signedPublicKey || !signature || !security)) {
    throw ApiError.badRequest(
      "Invalid account keys: the signed public key, signature key pair and security state must either all be present or all be absent"
    );
  }

  let signatureKeyPair: NewSignatureKeyPairInput | null = null;
  if (signature) {
    signatureKeyPair = {
      signatureAlgorithm: signatureAlgorithm(signature.signatureAlgorithm),
      signingKey: signature.wrappedSigningKey,
      verifyingKey: signature.verifyingKey,
    };
  }

  const now = new Date().toISOString();
  await c.env.DB.prepare(
    `UPDATE users
        SET private_key = ?, public_key = ?, signed_public_key = ?, security_state = ?,
            security_version = ?, key_id = COALESCE(?, key_id), updated_at = ?
      WHERE uuid = ?`
  )
    .bind(
      privateKey,
      publicKey,
      signedPublicKey,
      security?.securityState ?? null,
      security?.securityVersion ?? null,
      body.userKeyId ?? null,
      now,
      user.uuid
    )
    .run();

  if (signatureKeyPair) {
    await insertSignatureKeyPair(c.env.DB, user.uuid, signatureKeyPair);
  }

  const updated = await c.env.DB.prepare(
    `SELECT uuid, email, name, password_hash, password_hint,
       client_kdf_type, client_kdf_iter, client_kdf_memory, client_kdf_parallelism,
       key, private_key, public_key, security_stamp, totp_secret, totp_recover,
       signed_public_key, security_state, security_version, key_id, v2_upgrade_token,
       avatar_color, api_key, email_new, email_new_token, last_verifying_at, login_verify_count,
       equivalent_domains, excluded_globals,
       enabled, verified_at, created_at, updated_at
     FROM users WHERE uuid = ?`
  )
    .bind(user.uuid)
    .first<UserRecord>();
  if (!updated) {
    throw ApiError.notFound("User doesn't exist");
  }
  const saved = await findSignatureKeyPair(c.env.DB, user.uuid);
  return c.json(keysJson(updated, saved));
}
