import { login, postJson, readTokenPayload, request } from "./http";
import type { TestUser } from "./users";

/** 统一的 Bearer 头，便于在 postJson/putJson/request 之间复用。 */
export function authHeader(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

/** 测试登录：每个测试使用独立设备 ID，避免设备记录互相影响。 */
export async function signInAs(testUser: TestUser, deviceId: string): Promise<string> {
  const res = await login(testUser.user.email, testUser.clientHash, {
    deviceIdentifier: deviceId,
    deviceName: "m2-test",
  });
  if (res.status !== 200) {
    throw new Error(`测试登录失败: ${res.status}`);
  }
  const payload = await readTokenPayload(res);
  return payload.access_token;
}

export async function readJson(res: Response): Promise<Record<string, unknown>> {
  return (await res.json()) as Record<string, unknown>;
}

/** 创建文件夹并返回响应对象；失败时直接抛错，便于定位。 */
export async function createFolder(
  token: string,
  name: string
): Promise<Record<string, unknown>> {
  const res = await postJson("/api/folders", { name }, authHeader(token));
  if (res.status !== 200) {
    throw new Error(`创建文件夹失败: ${res.status} ${await res.text()}`);
  }
  return await readJson(res);
}

/** 创建 cipher 并返回响应对象；失败时直接抛错，便于定位。 */
export async function createCipher(
  token: string,
  body: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const res = await postJson("/api/ciphers", body, authHeader(token));
  if (res.status !== 200) {
    throw new Error(`创建 cipher 失败: ${res.status} ${await res.text()}`);
  }
  return await readJson(res);
}

/** DELETE 携带 JSON body（批量删除端点需要）。 */
export async function deleteJson(
  path: string,
  body: Record<string, unknown>,
  token: string
): Promise<Response> {
  return await request(path, {
    method: "DELETE",
    headers: { "Content-Type": "application/json", ...authHeader(token) },
    body: JSON.stringify(body),
  });
}

/** 断言值是合法 ISO 时间字符串。 */
export function isIsoDate(value: unknown): value is string {
  return typeof value === "string" && !Number.isNaN(Date.parse(value));
}

/** 从列表响应中取出 data 数组。 */
export function listData(body: Record<string, unknown>): Array<Record<string, unknown>> {
  return body.data as Array<Record<string, unknown>>;
}
