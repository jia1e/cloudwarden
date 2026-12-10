/** Bitwarden KDF 标识，与客户端一致。 */
export const KdfType = {
  PBKDF2: 0,
  Argon2id: 1,
} as const;

export type KdfType = (typeof KdfType)[keyof typeof KdfType];

/** `POST /identity/accounts/prelogin` 的响应；与 Vaultwarden 一致仅 lowercase。 */
export interface PreloginResponse {
  kdf: KdfType;
  kdfIterations: number;
  kdfMemory: number | null;
  kdfParallelism: number | null;
  kdfSettings: {
    kdfType: KdfType;
    iterations: number;
    memory: number | null;
    parallelism: number | null;
  };
  salt: string | null;
}

/** `users` 表行（snake_case 与 D1 一致）。 */
export interface UserRecord {
  uuid: string;
  email: string;
  name: string;
  password_hash: string;
  password_hint: string | null;
  client_kdf_type: number;
  client_kdf_iter: number;
  client_kdf_memory: number | null;
  client_kdf_parallelism: number | null;
  key: string | null;
  private_key: string | null;
  public_key: string | null;
  security_stamp: string;
  signed_public_key: string | null;
  security_state: string | null;
  security_version: number | null;
  key_id: string | null;
  v2_upgrade_token: string | null;
  avatar_color?: string | null;
  api_key?: string | null;
  email_new?: string | null;
  email_new_token?: string | null;
  email_new_expires_at?: string | null;
  email_new_attempts?: number;
  last_verifying_at?: string | null;
  login_verify_count?: number;
  equivalent_domains?: string;
  excluded_globals?: string;
  totp_secret: string | null;
  totp_recover: string | null;
  enabled: number;
  verified_at: string | null;
  created_at: string;
  updated_at: string;
}

/** v2 签名密钥对；仅 v2 账户存在。 */
export interface UserSignatureKeyPairRecord {
  uuid: string;
  user_uuid: string;
  signature_algorithm: number;
  signing_key: string;
  verifying_key: string;
  created_at: string;
  updated_at: string;
}

/** `devices` 表行。 */
export interface DeviceRecord {
  uuid: string;
  user_uuid: string;
  name: string;
  atype: number;
  push_token: string | null;
  twofactor_remember: string | null;
  created_at: string;
  updated_at: string;
}

/** `sessions` 表行。 */
export interface SessionRecord {
  id: string;
  user_uuid: string;
  device_uuid: string | null;
  refresh_token_hash: string;
  expires_at: string;
  created_at: string;
  revoked_at: string | null;
}

/** `twofactor` 表行（M3 使用）。 */
export interface TwoFactorRecord {
  uuid: string;
  user_uuid: string;
  atype: number;
  enabled: number;
  data: string;
  last_used: number;
  created_at: string;
  updated_at: string;
}

/** 登录 token 端点的规范化请求（camelCase/snake_case 已归一）。 */
export interface TokenRequest {
  grantType: string;
  username?: string;
  password?: string;
  scope?: string;
  clientId?: string;
  deviceType?: string;
  deviceIdentifier?: string;
  deviceName?: string;
  devicePushToken?: string;
  twoFactorProvider?: number;
  twoFactorToken?: string;
  twoFactorRemember?: number;
  refreshToken?: string;
  /** P3 Sends：grant_type=send_access 的字段。 */
  sendId?: string;
  passwordHashB64?: string;
  email?: string;
  otp?: string;
  /** 设备授权登录：POST /api/auth-requests 返回的请求 id。 */
  authRequest?: string;
}
