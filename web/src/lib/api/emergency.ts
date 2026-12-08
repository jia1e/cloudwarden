import { apiRequest } from "./client";
import type { ListResponse } from "./types";

export type EmergencyAccess = {
  id: string;
  status: number;
  type: number;
  waitTimeDays: number;
  email: string;
  name: string | null;
  object: "emergencyAccess";
};

export async function listTrusted(token: string): Promise<EmergencyAccess[]> {
  return (await apiRequest<ListResponse<EmergencyAccess>>("/api/emergency-access/trusted", { token })).data;
}

export async function listGranted(token: string): Promise<EmergencyAccess[]> {
  return (await apiRequest<ListResponse<EmergencyAccess>>("/api/emergency-access/granted", { token })).data;
}

export async function inviteEmergencyAccess(
  token: string,
  input: { email: string; type: 0 | 1; waitTimeDays: number }
): Promise<void> {
  await apiRequest("/api/emergency-access/invite", {
    method: "POST",
    token,
    json: input,
  });
}
