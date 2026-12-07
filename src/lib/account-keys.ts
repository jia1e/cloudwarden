import type { UserRecord, UserSignatureKeyPairRecord } from "../types";
import { formatDateRequired } from "./dates";

/** Vaultwarden `User::account_keys_json` 的结构。 */
export function buildAccountKeys(
  user: UserRecord,
  signatureKeyPair: UserSignatureKeyPairRecord | null
): Record<string, unknown> | null {
  if (user.private_key === null) {
    return null;
  }

  const securityState =
    user.security_state !== null
      ? {
          securityState: user.security_state,
          securityVersion: user.security_version ?? 2,
        }
      : null;

  return {
    publicKeyEncryptionKeyPair: {
      wrappedPrivateKey: user.private_key,
      publicKey: user.public_key,
      signedPublicKey: user.signed_public_key,
      object: "publicKeyEncryptionKeyPair",
    },
    securityState,
    signatureKeyPair: signatureKeyPair
      ? {
          wrappedSigningKey: signatureKeyPair.signing_key,
          verifyingKey: signatureKeyPair.verifying_key,
          object: "signatureKeyPair",
        }
      : null,
    object: "privateKeys",
  };
}

/** Token 响应的 `UserDecryptionOptions`（PascalCase，Vaultwarden identity 行为）。 */
export function buildUserDecryptionOptions(
  user: UserRecord
): Record<string, unknown> {
  const hasMasterPassword = user.password_hash.length > 0;
  return {
    HasMasterPassword: hasMasterPassword,
    MasterPasswordUnlock: hasMasterPassword
      ? {
          Kdf: {
            KdfType: user.client_kdf_type,
            Iterations: user.client_kdf_iter,
            Memory: user.client_kdf_memory,
            Parallelism: user.client_kdf_parallelism,
          },
          MasterKeyEncryptedUserKey: user.key,
          MasterKeyWrappedUserKey: user.key,
          Salt: user.email,
        }
      : null,
    Object: "userDecryptionOptions",
  };
}

/** Sync 响应的 `userDecryption`（lowercase，Vaultwarden sync 行为）。 */
export function buildSyncUserDecryption(
  user: UserRecord
): Record<string, unknown> {
  const hasMasterPassword = user.password_hash.length > 0;
  const result: Record<string, unknown> = {
    masterPasswordUnlock: hasMasterPassword
      ? {
          kdf: {
            kdfType: user.client_kdf_type,
            iterations: user.client_kdf_iter,
            memory: user.client_kdf_memory,
            parallelism: user.client_kdf_parallelism,
          },
          masterKeyEncryptedUserKey: user.key,
          masterKeyWrappedUserKey: user.key,
          salt: user.email,
          containedKeyId: user.key_id,
        }
      : null,
  };

  if (user.key_id !== null) {
    result.userKeyId = user.key_id;
  }
  if (user.v2_upgrade_token !== null) {
    result.v2UpgradeToken = user.v2_upgrade_token;
  }
  return result;
}

/** Vaultwarden `User::public_keys_json`。 */
export function buildPublicKeys(
  user: UserRecord,
  signatureKeyPair: UserSignatureKeyPairRecord | null
): Record<string, unknown> {
  return {
    publicKey: user.public_key,
    signedPublicKey: user.signed_public_key,
    verifyingKey: signatureKeyPair?.verifying_key ?? null,
    object: "publicKeys",
  };
}

/** 仅用于兼容现有调用方：profile 的 creationDate 等日期格式化。 */
export function formatUserDate(value: string): string {
  return formatDateRequired(value);
}
