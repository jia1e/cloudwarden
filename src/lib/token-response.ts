import {
  buildAccountKeys,
  buildUserDecryptionOptions,
} from "./account-keys";
import type { UserRecord, UserSignatureKeyPairRecord } from "../types";

export const ACCESS_TOKEN_TTL_SECONDS = 7_200;

/** Vaultwarden identity `authenticated_response` 的字段集合。 */
export function buildTokenResponse(
  user: UserRecord,
  accessToken: string,
  refreshToken: string,
  scope: string,
  signatureKeyPair: UserSignatureKeyPairRecord | null = null,
  extra: Record<string, unknown> = {}
): Record<string, unknown> {
  const response: Record<string, unknown> = {
    access_token: accessToken,
    expires_in: ACCESS_TOKEN_TTL_SECONDS,
    token_type: "Bearer",
    refresh_token: refreshToken,
    PrivateKey: user.private_key,
    Kdf: user.client_kdf_type,
    KdfIterations: user.client_kdf_iter,
    KdfMemory: user.client_kdf_memory,
    KdfParallelism: user.client_kdf_parallelism,
    ForcePasswordReset: false,
    MasterPasswordPolicy: null,
    scope,
    AccountKeys: buildAccountKeys(user, signatureKeyPair),
    UserDecryptionOptions: buildUserDecryptionOptions(user),
    ...extra,
  };

  if (user.key !== null && user.key.length > 0) {
    response.Key = user.key;
  }
  return response;
}
