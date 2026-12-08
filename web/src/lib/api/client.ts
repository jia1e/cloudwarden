const API_BASE = (import.meta.env.VITE_API_BASE as string | undefined)?.replace(/\/+$/u, "") ?? "";

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly details: Json;

  constructor(message: string, status: number, code?: string, details: Json = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export type Json = Record<string, unknown>;

async function parseError(response: Response): Promise<ApiError> {
  let body: Json = {};
  try {
    body = (await response.json()) as Json;
  } catch {
    // ignore non-JSON errors
  }
  const message =
    (typeof body.message === "string" && body.message) ||
    (typeof body.error_description === "string" && body.error_description) ||
    (typeof body.error === "string" && body.error) ||
    (typeof body.title === "string" && body.title) ||
    `Request failed (${response.status})`;
  return new ApiError(message, response.status, typeof body.error === "string" ? body.error : undefined, body);
}

export type RequestOptions = {
  method?: string;
  token?: string | null;
  json?: unknown;
  form?: Record<string, string | number | null | undefined>;
  signal?: AbortSignal;
};

export async function apiRequest<T = Json>(path: string, options: RequestOptions = {}): Promise<T> {
  const headers = new Headers({ Accept: "application/json" });
  let body: BodyInit | undefined;

  if (options.json !== undefined) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(options.json);
  } else if (options.form !== undefined) {
    headers.set("Content-Type", "application/x-www-form-urlencoded");
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(options.form)) {
      if (value !== null && value !== undefined) params.set(key, String(value));
    }
    body = params.toString();
  }

  if (options.token) headers.set("Authorization", `Bearer ${options.token}`);

  const response = await fetch(`${API_BASE}${path}`, {
    method: options.method ?? (body ? "POST" : "GET"),
    headers,
    body,
    signal: options.signal,
    credentials: "same-origin",
  });

  if (!response.ok) throw await parseError(response);
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  if (!text) return undefined as T;
  return JSON.parse(text) as T;
}

export { API_BASE };
