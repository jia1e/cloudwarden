import { ApiError, apiRequest } from "./client";
import type { Prelogin, Profile, TokenResponse, TwoFactorChallenge } from "./types";
import { deriveMasterPasswordHash, generateRegistrationKeys, reencryptUserKey, type Kdf } from "../crypto";

export type LoginInput = {
  email: string;
  password: string;
  rememberTwoFactor?: boolean;
};

export type LoginSuccess = {
  token: TokenResponse;
  profile: Profile;
  kdf: Kdf;
  masterPasswordHash: string;
};

export type PendingTwoFactor = {
  input: LoginInput;
  token: TokenResponse;
  challenge: TwoFactorChallenge;
  kdf: Kdf;
  masterPasswordHash: string;
};

export class TwoFactorRequiredError extends Error {
  readonly pending: PendingTwoFactor;
  constructor(pending: PendingTwoFactor) {
    super("Two factor required");
    this.name = "TwoFactorRequiredError";
    this.pending = pending;
  }
}

function toKdf(prelogin: Prelogin): Kdf {
  return {
    kdfType: prelogin.kdf,
    iterations: prelogin.kdfIterations,
    memory: prelogin.kdfMemory,
    parallelism: prelogin.kdfParallelism,
  };
}

function deviceId(): string {
  const key = "cloudwarden.device";
  const existing = localStorage.getItem(key);
  if (existing) return existing;
  const created = crypto.randomUUID();
  localStorage.setItem(key, created);
  return created;
}

function tokenForm(input: {
  email: string;
  hash: string;
  twoFactorProvider?: number;
  twoFactorToken?: string;
  remember?: boolean;
}): Record<string, string | number> {
  return {
    grant_type: "password",
    username: input.email,
    password: input.hash,
    scope: "api offline_access",
    client_id: "web",
    deviceType: 10,
    deviceIdentifier: deviceId(),
    deviceName: "Cloudwarden Web",
    ...(input.twoFactorProvider !== undefined ? { twoFactorProvider: input.twoFactorProvider } : {}),
    ...(input.twoFactorToken !== undefined ? { twoFactorToken: input.twoFactorToken } : {}),
    ...(input.remember ? { twoFactorRemember: 1 } : {}),
  };
}

function isChallenge(error: unknown): error is ApiError {
  return error instanceof ApiError && Array.isArray(error.details.TwoFactorProviders);
}

async function fetchProfile(token: string): Promise<Profile> {
  return await apiRequest<Profile>("/api/accounts/profile", { token });
}

export async function login(input: LoginInput): Promise<LoginSuccess> {
  const email = input.email.trim().toLowerCase();
  const prelogin = await apiRequest<Prelogin>("/identity/accounts/prelogin", {
    json: { email },
  });
  const kdf = toKdf(prelogin);
  const hash = await deriveMasterPasswordHash(email, input.password, kdf);

  try {
    const token = await apiRequest<TokenResponse>("/identity/connect/token", {
      form: tokenForm({ email, hash }),
    });
    const profile = await fetchProfile(token.access_token);
    return { token, profile, kdf, masterPasswordHash: hash };
  } catch (error) {
    if (!isChallenge(error)) throw error;
    const challenge: TwoFactorChallenge = {
      providers: (error.details.TwoFactorProviders as Array<Record<string, unknown>>).map((provider) => ({
        type: Number(provider.type ?? 0),
        enabled: provider.enabled !== false,
      })),
      providers2: (error.details.TwoFactorProviders2 as Record<string, unknown> | undefined) ?? null,
      message: error.message,
    };
    throw new TwoFactorRequiredError({
      input,
      token: {} as TokenResponse,
      challenge,
      kdf,
      masterPasswordHash: hash,
    });
  }
}

export async function completeTwoFactor(pending: PendingTwoFactor, code: string, remember: boolean): Promise<LoginSuccess> {
  const token = await apiRequest<TokenResponse>("/identity/connect/token", {
    form: tokenForm({
      email: pending.input.email.trim().toLowerCase(),
      hash: pending.masterPasswordHash,
      twoFactorProvider: 0,
      twoFactorToken: code,
      remember,
    }),
  });
  const profile = await fetchProfile(token.access_token);
  return { token, profile, kdf: pending.kdf, masterPasswordHash: pending.masterPasswordHash };
}

/** 开始普通邮箱注册；验证邮件模式下返回空对象，否则返回 finish-signup token。 */
export async function startRegistration(input: { email: string; name?: string }): Promise<{ token?: string }> {
  const email = input.email.trim().toLowerCase();
  const result = await apiRequest<unknown>("/identity/accounts/register/send-verification-email", {
    json: {
      email,
      ...(input.name?.trim() ? { name: input.name.trim().slice(0, 50) } : {}),
    },
  });
  return typeof result === "string" && result.length > 0 ? { token: result } : {};
}

export async function registerFinish(input: {
  email: string;
  name: string;
  password: string;
  token: string;
}): Promise<void> {
  const email = input.email.trim().toLowerCase();
  // 注册时使用稳定的 Cloudwarden 默认 KDF；不要采用未知邮箱的随机 prelogin 值。
  const kdf: Kdf = { kdfType: 0, iterations: 600_000, memory: null, parallelism: null };
  const keys = await generateRegistrationKeys(email, input.password, kdf);

  await apiRequest("/identity/accounts/register/verification-email-clicked", {
    json: { email, emailVerificationToken: input.token },
  });
  await apiRequest("/identity/accounts/register/finish", {
    json: {
      email,
      name: input.name.trim(),
      emailVerificationToken: input.token,
      masterPasswordHash: keys.masterPasswordHash,
      key: keys.key,
      privateKey: keys.privateKey,
      publicKey: keys.publicKey,
      kdfType: kdf.kdfType,
      kdfIterations: kdf.iterations,
      kdfMemory: kdf.memory,
      kdfParallelism: kdf.parallelism,
    },
  });
}

export async function refreshToken(refresh: string): Promise<TokenResponse> {
  return await apiRequest<TokenResponse>("/identity/connect/token", {
    form: {
      grant_type: "refresh_token",
      refresh_token: refresh,
      client_id: "web",
      deviceType: 10,
      deviceIdentifier: deviceId(),
    },
  });
}

export async function getProfile(token: string): Promise<Profile> {
  return await fetchProfile(token);
}

export async function updateProfile(token: string, name: string): Promise<Profile> {
  return await apiRequest<Profile>("/api/accounts/profile", {
    method: "PUT",
    token,
    json: { name },
  });
}

export async function changePassword(input: {
  token: string;
  email: string;
  oldPassword: string;
  newPassword: string;
  profile: Profile;
  kdf: Kdf;
}): Promise<void> {
  if (!input.profile.key) throw new Error("Account key is missing");
  const oldHash = await deriveMasterPasswordHash(input.email, input.oldPassword, input.kdf);
  const newHash = await deriveMasterPasswordHash(input.email, input.newPassword, input.kdf);
  const key = await reencryptUserKey(
    input.profile.key,
    input.oldPassword,
    input.newPassword,
    input.email,
    input.kdf,
    input.kdf
  );
  await apiRequest("/api/accounts/password", {
    method: "POST",
    token: input.token,
    json: { masterPasswordHash: oldHash, newMasterPasswordHash: newHash, key },
  });
}

export async function changeKdf(input: {
  token: string;
  email: string;
  password: string;
  profile: Profile;
  oldKdf: Kdf;
  newKdf: Kdf;
}): Promise<void> {
  if (!input.profile.key) throw new Error("Account key is missing");
  const oldHash = await deriveMasterPasswordHash(input.email, input.password, input.oldKdf);
  const newHash = await deriveMasterPasswordHash(input.email, input.password, input.newKdf);
  const key = await reencryptUserKey(
    input.profile.key,
    input.password,
    input.password,
    input.email,
    input.oldKdf,
    input.newKdf
  );
  await apiRequest("/api/accounts/kdf", {
    method: "POST",
    token: input.token,
    json: {
      masterPasswordHash: oldHash,
      newMasterPasswordHash: newHash,
      kdfType: input.newKdf.kdfType,
      kdfIterations: input.newKdf.iterations,
      kdfMemory: input.newKdf.memory,
      kdfParallelism: input.newKdf.parallelism,
      key,
    },
  });
}

export async function recoverTwoFactor(input: { email: string; recoveryCode: string }): Promise<LoginSuccess> {
  const token = await apiRequest<TokenResponse>("/api/two-factor/recover", {
    method: "POST",
    json: {
      email: input.email.trim().toLowerCase(),
      recoveryCode: input.recoveryCode,
      deviceIdentifier: deviceId(),
      deviceName: "Cloudwarden Web",
      deviceType: 10,
      client_id: "web",
      scope: "api offline_access",
    },
  });
  const profile = await fetchProfile(token.access_token);
  return {
    token,
    profile,
    kdf: {
      kdfType: (token.Kdf ?? 0) as 0 | 1,
      iterations: token.KdfIterations ?? 600_000,
      memory: token.KdfMemory ?? null,
      parallelism: token.KdfParallelism ?? null,
    },
    masterPasswordHash: "",
  };
}
