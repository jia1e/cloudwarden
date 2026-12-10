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

export async function acceptEmergencyAccess(token: string, id: string): Promise<void> {
  await apiRequest(`/api/emergency-access/${id}/accept`, { method: "POST", token, json: {} });
}

export async function confirmEmergencyAccess(token: string, id: string): Promise<void> {
  await apiRequest(`/api/emergency-access/${id}/confirm`, { method: "POST", token, json: {} });
}

export async function approveEmergencyAccess(token: string, id: string): Promise<void> {
  await apiRequest(`/api/emergency-access/${id}/approve`, { method: "POST", token, json: {} });
}

export async function rejectEmergencyAccess(token: string, id: string): Promise<void> {
  await apiRequest(`/api/emergency-access/${id}/reject`, { method: "POST", token, json: {} });
}

export async function reinviteEmergencyAccess(token: string, id: string): Promise<void> {
  await apiRequest(`/api/emergency-access/${id}/reinvite`, { method: "POST", token, json: {} });
}

export async function deleteEmergencyAccess(token: string, id: string): Promise<void> {
  await apiRequest(`/api/emergency-access/${id}`, { method: "DELETE", token });
}

export async function initiateEmergencyAccess(token: string, id: string): Promise<void> {
  await apiRequest(`/api/emergency-access/${id}/initiate`, { method: "POST", token, json: {} });
}
