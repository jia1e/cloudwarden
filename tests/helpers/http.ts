import { SELF } from "cloudflare:test";

export const TEST_ORIGIN = "https://cloudwarden.test";

export function url(path: string): string {
  return `${TEST_ORIGIN}${path}`;
}

export async function request(path: string, init?: RequestInit): Promise<Response> {
  return await SELF.fetch(url(path), init);
}

export async function postJson(
  path: string,
  body: unknown,
  headers: Record<string, string> = {}
): Promise<Response> {
  return await request(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

export async function postForm(
  path: string,
  fields: Record<string, string | number | undefined>
): Promise<Response> {
  const body = new URLSearchParams();
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) {
      body.set(key, String(value));
    }
  }
  return await request(path, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
}

export async function get(
  path: string,
  token?: string,
  headers: Record<string, string> = {}
): Promise<Response> {
  return await request(path, {
    method: "GET",
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
  });
}

export async function putJson(
  path: string,
  body: unknown,
  token?: string
): Promise<Response> {
  return await request(path, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
}

export async function login(
  email: string,
  password: string,
  overrides: Record<string, string | number> = {}
): Promise<Response> {
  return await postForm("/identity/connect/token", {
    scope: "api offline_access",
    client_id: "cli",
    deviceType: 24,
    deviceIdentifier: "device-1",
    deviceName: "macos",
    grant_type: "password",
    username: email,
    password,
    ...overrides,
  });
}

export interface TokenPayload {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  token_type: string;
  Key?: string;
  PrivateKey?: string;
  UserDecryptionOptions?: Record<string, unknown>;
}

export async function readTokenPayload(res: Response): Promise<TokenPayload> {
  return (await res.json()) as TokenPayload;
}

export function decodeJwtPayload(token: string): Record<string, unknown> {
  const raw = token.split(".")[1];
  if (!raw) {
    throw new Error("invalid JWT");
  }
  const padded = raw.replace(/-/g, "+").replace(/_/g, "/");
  const paddedWithPadding = padded + "=".repeat((4 - (padded.length % 4)) % 4);
  const binary = atob(paddedWithPadding);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
}
