export type KdfType = 0 | 1;

export type Prelogin = {
  kdf: KdfType;
  kdfIterations: number;
  kdfMemory: number | null;
  kdfParallelism: number | null;
};

export type TokenResponse = {
  access_token: string;
  expires_in: number;
  token_type: string;
  refresh_token: string;
  Key?: string | null;
  PrivateKey?: string | null;
  Kdf?: number;
  KdfIterations?: number;
  KdfMemory?: number | null;
  KdfParallelism?: number | null;
  TwoFactorToken?: string;
};

export type Profile = {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  twoFactorEnabled: boolean;
  key: string | null;
  privateKey: string | null;
  securityStamp: string;
  avatarColor: string | null;
  creationDate: string;
  object: "profile";
};

export type TwoFactorChallenge = {
  providers: Array<{ type: number; enabled: boolean; object?: string }>;
  providers2?: Record<string, unknown> | null;
  message: string;
};

export type Device = {
  id: string;
  name: string;
  type: number;
  identifier: string;
  creationDate: string;
  revisionDate: string;
  lastActivityDate?: string;
  object: "device";
};

export type Send = {
  id: string;
  accessId: string;
  type: 0 | 1;
  name: string;
  notes: string | null;
  text: Record<string, unknown> | null;
  file: Record<string, unknown> | null;
  key: string;
  maxAccessCount: number | null;
  accessCount: number;
  authType: number;
  disabled: boolean;
  hideEmail: boolean;
  emails: string | null;
  revisionDate: string;
  expirationDate: string | null;
  deletionDate: string;
  object: "send";
};

export type ListResponse<T> = {
  data: T[];
  object: "list";
  continuationToken: string | null;
};
