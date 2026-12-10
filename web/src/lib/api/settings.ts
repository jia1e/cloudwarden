import { apiRequest } from "./client";
import type { Device, ListResponse, TwoFactorChallenge } from "./types";

export type TwoFactorProvider = { type: number; enabled: boolean; object?: string };

export async function listTwoFactor(token: string): Promise<TwoFactorProvider[]> {
  const response = await apiRequest<{ data: TwoFactorProvider[] }>("/api/two-factor", { token });
  return response.data;
}

export async function getAuthenticator(token: string, masterPasswordHash: string) {
  return await apiRequest<{ authenticator: { enabled: boolean; key: string }; userVerificationToken: string }>(
    "/api/two-factor/get-authenticator",
    { method: "POST", token, json: { masterPasswordHash } }
  );
}

export async function updateAuthenticator(
  token: string,
  input: { key: string; token: string; userVerificationToken: string }
): Promise<void> {
  await apiRequest("/api/two-factor/authenticator", { method: "POST", token, json: input });
}

export async function disableTwoFactor(
  token: string,
  input: { masterPasswordHash: string; type: number }
): Promise<void> {
  await apiRequest("/api/two-factor/disable", { method: "POST", token, json: input });
}

export async function getRecoverCode(token: string, masterPasswordHash: string) {
  return await apiRequest<{ code: string }>("/api/two-factor/get-recover", {
    method: "POST",
    token,
    json: { masterPasswordHash },
  });
}

export async function listDevices(token: string): Promise<Device[]> {
  const response = await apiRequest<ListResponse<Device>>("/api/devices", { token });
  return response.data;
}

export async function getApiKey(token: string, masterPasswordHash: string) {
  return await apiRequest<{ apiKey: string }>("/api/accounts/api-key", {
    method: "POST",
    token,
    json: { masterPasswordHash },
  });
}

export async function rotateApiKey(token: string, masterPasswordHash: string) {
  return await apiRequest<{ apiKey: string }>("/api/accounts/rotate-api-key", {
    method: "POST",
    token,
    json: { masterPasswordHash },
  });
}

export async function deleteAccount(token: string, masterPasswordHash: string): Promise<void> {
  await apiRequest("/api/accounts", { method: "DELETE", token, json: { masterPasswordHash } });
}

export async function updateAvatar(token: string, avatarColor: string) {
  return await apiRequest("/api/accounts/avatar", { method: "PUT", token, json: { avatarColor } });
}

export async function changeEmailUnavailable(): Promise<never> {
  throw new Error("Email change is not configured on this server");
}

export type { TwoFactorChallenge };

export async function deauthorizeSessions(token: string, masterPasswordHash: string): Promise<void> {
  await apiRequest("/api/accounts/security-stamp", {
    method: "POST",
    token,
    json: { masterPasswordHash },
  });
}

export async function purgeVault(token: string, masterPasswordHash: string): Promise<void> {
  await apiRequest("/api/ciphers/purge", {
    method: "POST",
    token,
    json: { masterPasswordHash },
  });
}

export type EmailChangeTokenInput = {
  masterPasswordHash: string;
  newEmail: string;
};

export type EmailChangeConfirmInput = {
  masterPasswordHash: string;
  newEmail: string;
  newMasterPasswordHash: string;
  key: string;
  token: string;
};

export async function requestEmailChange(token: string, input: EmailChangeTokenInput): Promise<void> {
  await apiRequest("/api/accounts/email-token", { method: "POST", token, json: input });
}

export async function confirmEmailChange(token: string, input: EmailChangeConfirmInput): Promise<void> {
  await apiRequest("/api/accounts/email", { method: "POST", token, json: input });
}
