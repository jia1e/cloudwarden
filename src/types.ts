/** Bitwarden KDF identifiers as sent by clients. */
export const KdfType = {
  PBKDF2: 0,
  Argon2id: 1,
} as const;

export type KdfType = (typeof KdfType)[keyof typeof KdfType];

/** Response body for `POST /identity/accounts/prelogin`. */
export interface PreloginResponse {
  Kdf: KdfType;
  KdfIterations: number;
  KdfMemory: number | null;
  KdfParallelism: number | null;
  Object: "prelogin";
}
