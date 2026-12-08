import { apiRequest } from "./client";
import { bytesToUrlB64, createSendMaterial, encryptSendMaterial, encryptSendText, urlB64ToBytes, decryptSendText, decryptSendMaterial } from "../crypto";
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

export type CreatedSend = { send: Send; accessKey: string };

export async function createTextSend(
  token: string,
  userKey: Uint8Array,
  input: { name: string; content: string; password?: string; maxAccessCount?: number | null }
): Promise<CreatedSend> {
  const expiration = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  const deletion = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  const material = createSendMaterial();
  const send = await apiRequest<Send>("/api/sends", {
    method: "POST",
    token,
    json: {
      type: 0,
      authType: input.password ? 1 : 2,
      key: await encryptSendMaterial(material, userKey),
      password: input.password || null,
      name: await encryptSendText(material, input.name),
      notes: null,
      text: { text: await encryptSendText(material, input.content), hidden: false },
      maxAccessCount: input.maxAccessCount ?? null,
      expirationDate: expiration,
      deletionDate: deletion,
      disabled: false,
      hideEmail: true,
      emails: null,
    },
  });
  return { send, accessKey: bytesToUrlB64(material) };
}

export async function createFileSend(
  token: string,
  userKey: Uint8Array,
  input: { name: string; file: File; password?: string }
): Promise<CreatedSend> {
  const expiration = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  const deletion = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  const material = createSendMaterial();
  const created = await apiRequest<{ sendResponse: Send; url: string }>("/api/sends/file/v2", {
    method: "POST",
    token,
    json: {
      type: 1,
      authType: input.password ? 1 : 2,
      key: await encryptSendMaterial(material, userKey),
      password: input.password || null,
      name: await encryptSendText(material, input.name),
      notes: null,
      file: { fileName: await encryptSendText(material, input.file.name), size: input.file.size, sizeName: `${Math.ceil(input.file.size / 1024)} KB` },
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
  return { send, accessKey: bytesToUrlB64(material) };
}

export async function materialFromSendKey(userKey: Uint8Array, sendKey: string): Promise<Uint8Array | null> {
  try {
    return await decryptSendMaterial(sendKey, userKey);
  } catch {
    return null;
  }
}

export async function decryptSendName(material: Uint8Array, name: string): Promise<string> {
  try {
    return await decryptSendText(material, name);
  } catch {
    return name;
  }
}

export async function decryptSendContent(materialValue: string, value: unknown): Promise<string> {
  const material = urlB64ToBytes(materialValue);
  if (value && typeof value === "object" && "text" in value && typeof (value as { text: unknown }).text === "string") {
    try {
      return await decryptSendText(material, (value as { text: string }).text);
    } catch {
      return (value as { text: string }).text;
    }
  }
  return typeof value === "string" ? value : JSON.stringify(value, null, 2);
}
