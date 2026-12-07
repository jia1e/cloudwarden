import { env } from "cloudflare:test";
import { generateTotp } from "../../src/lib/totp";
import { readTokenPayload, request, type TokenPayload } from "./http";

/** 生成每个测试唯一的邮箱，避免测试间共享状态。 */
export function uniqueEmail(prefix: string): string {
  return `${prefix}-${crypto.randomUUID()}@example.com`;
}

export function bearer(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

/**
 * 登录请求（支持自定义请求头，用于注入 CF-Connecting-IP 测试限流隔离）。
 * 默认 deviceIdentifier 唯一，避免多个测试共用设备。
 */
export async function loginWithHeaders(
  email: string,
  password: string,
  overrides: Record<string, string | number> = {},
  headers: Record<string, string> = {}
): Promise<Response> {
  const body = new URLSearchParams({
    scope: "api offline_access",
    client_id: "cli",
    deviceType: "24",
    deviceIdentifier: `device-${crypto.randomUUID()}`,
    deviceName: "macos",
    grant_type: "password",
    username: email,
    password,
    ...Object.fromEntries(Object.entries(overrides).map(([key, value]) => [key, String(value)])),
  });

  return await request("/identity/connect/token", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      ...headers,
    },
    body: body.toString(),
  });
}

/** 登录并断言成功，返回 token payload；失败时抛出带响应体的错误便于定位。 */
export async function signIn(
  email: string,
  clientHash: string,
  deviceId?: string,
  headers: Record<string, string> = {}
): Promise<TokenPayload> {
  const overrides: Record<string, string | number> = {};
  if (deviceId !== undefined) {
    overrides.deviceIdentifier = deviceId;
  }
  const res = await loginWithHeaders(email, clientHash, overrides, headers);
  if (res.status !== 200) {
    throw new Error(`login failed with ${res.status}: ${await res.text()}`);
  }
  return await readTokenPayload(res);
}

/** 当前时间步的 TOTP 验证码（毫秒时间戳）。 */
export async function currentTotp(secret: string): Promise<string> {
  return await generateTotp(secret, Date.now());
}

/**
 * 生成一个不可能通过 ±1 时间步校验的 6 位验证码。
 * 覆盖边界漂移，避免测试因恰好跨步而偶然命中。
 */
export async function wrongTotp(secret: string): Promise<string> {
  const now = Date.now();
  const valid = new Set(
    await Promise.all([-2, -1, 0, 1, 2].map((offset) => generateTotp(secret, now + offset * 30_000)))
  );
  for (const candidate of [
    "000000",
    "111111",
    "222222",
    "333333",
    "444444",
    "555555",
    "666666",
    "777777",
    "888888",
    "999999",
  ]) {
    if (!valid.has(candidate)) {
      return candidate;
    }
  }
  throw new Error("无法生成错误 TOTP（概率极低）");
}

/** 修改 provider 的 last_used，便于在固定测试流程中模拟“进入下一个时间步”。 */
export async function setTotpLastUsed(userUuid: string, step: number): Promise<void> {
  await env.DB.prepare("UPDATE twofactor SET last_used = ? WHERE user_uuid = ?")
    .bind(step, userUuid)
    .run();
}

export interface AuthenticatorSetup {
  authenticator: { enabled: boolean; key: string };
  userVerificationToken: string;
}

/** 调用 get-authenticator 并断言成功。 */
export async function getAuthenticator(
  accessToken: string,
  masterPasswordHash: string
): Promise<AuthenticatorSetup> {
  const res = await request("/api/two-factor/get-authenticator", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...bearer(accessToken) },
    body: JSON.stringify({ masterPasswordHash }),
  });
  if (res.status !== 200) {
    throw new Error(`get-authenticator failed with ${res.status}: ${await res.text()}`);
  }
  return (await res.json()) as AuthenticatorSetup;
}

export interface ActivatedTotp {
  secret: string;
  setup: AuthenticatorSetup;
}

/**
 * 完整执行 get-authenticator → 生成验证码 → 激活。
 * 激活后把 last_used 重置为 0，便于后续测试在固定时间注入下得到确定性结果。
 */
export async function activateTotp(
  accessToken: string,
  masterPasswordHash: string
): Promise<ActivatedTotp> {
  const setup = await getAuthenticator(accessToken, masterPasswordHash);
  const secret = setup.authenticator.key;
  const code = await currentTotp(secret);

  const res = await request("/api/two-factor/authenticator", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...bearer(accessToken) },
    body: JSON.stringify({
      key: secret,
      token: code,
      userVerificationToken: setup.userVerificationToken,
    }),
  });
  if (res.status !== 200) {
    throw new Error(`enable authenticator failed with ${res.status}: ${await res.text()}`);
  }

  return { secret, setup };
}

/** 清空限流计数（测试文件共享 D1 存储，逐用例重置以保证确定性）。 */
export async function deleteRateLimits(): Promise<void> {
  await env.DB.prepare("DELETE FROM rate_limits").run();
}

/** 数据库标量查询便捷函数。 */
export async function scalar<T>(sql: string, ...values: unknown[]): Promise<T | null> {
  const row = await env.DB.prepare(sql)
    .bind(...values)
    .first<T>();
  return row ?? null;
}
