import { apiRequest } from "./client";
import type { ListResponse, Send } from "./types";

export async function listSends(token: string): Promise<Send[]> {
  const response = await apiRequest<ListResponse<Send>>("/api/sends", { token });
  return response.data;
}

export async function getSend(token: string, id: string): Promise<Send> {
  return await apiRequest<Send>(`/api/sends/${encodeURIComponent(id)}`, { token });
}

export async function deleteSend(token: string, id: string): Promise<void> {
  await apiRequest(`/api/sends/${encodeURIComponent(id)}`, { method: "DELETE", token });
}

export type SendAccess = {
  id: string;
  type: 0 | 1;
  name: string;
  text: unknown;
  file: unknown;
  expirationDate: string | null;
  creatorIdentifier: string | null;
  object: "send-access";
};

export async function accessSend(accessId: string, password?: string): Promise<SendAccess> {
  return await apiRequest<SendAccess>("/api/sends/access", {
    json: { accessId, password: password ?? null },
  });
}

export async function accessSendFile(accessId: string, fileId: string, password?: string) {
  return await apiRequest<{ url: string }>(`/api/sends/access/file/${encodeURIComponent(fileId)}`, {
    json: { accessId, password: password ?? null },
  });
}

export async function createTextSend(
  token: string,
  input: { name: string; content: string; password?: string; maxAccessCount?: number | null }
): Promise<Send> {
  const expiration = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  const deletion = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  return await apiRequest<Send>("/api/sends", {
    method: "POST",
    token,
    json: {
      type: 0,
      authType: input.password ? 1 : 2,
      key: crypto.randomUUID(),
      password: input.password || null,
      name: input.name,
      notes: null,
      text: { text: input.content },
      maxAccessCount: input.maxAccessCount ?? null,
      expirationDate: expiration,
      deletionDate: deletion,
      disabled: false,
      hideEmail: true,
      emails: null,
    },
  });
}

export async function createFileSend(
  token: string,
  input: { name: string; file: File; password?: string }
): Promise<Send> {
  const expiration = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  const deletion = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  const created = await apiRequest<{ sendResponse: Send; url: string }>("/api/sends/file/v2", {
    method: "POST",
    token,
    json: {
      type: 1,
      authType: input.password ? 1 : 2,
      key: crypto.randomUUID(),
      password: input.password || null,
      name: input.name,
      notes: null,
      file: { fileName: input.file.name, size: input.file.size, sizeName: `${Math.ceil(input.file.size / 1024)} KB` },
      fileLength: input.file.size,
      maxAccessCount: null,
      expirationDate: expiration,
      deletionDate: deletion,
      disabled: false,
      hideEmail: true,
      emails: null,
    },
  });
  const send = created.sendResponse;
  const fileData = send.file as { id?: string } | null;
  if (!fileData?.id) throw new Error("File Send upload id was not returned");
  const body = new FormData();
  body.set("data", input.file, input.file.name);
  const response = await fetch(`/api/sends/${encodeURIComponent(send.id)}/file/${encodeURIComponent(fileData.id)}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body,
  });
  if (!response.ok) throw new Error(`File upload failed (${response.status})`);
  return send;
}
