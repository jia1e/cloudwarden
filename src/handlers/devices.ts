import type { Context } from "hono";
import type { AppEnv } from "../env";
import { base64UrlToUtf8 } from "../lib/base64";
import { ApiError } from "../lib/errors";
import { z } from "zod";
import { parseJson } from "../lib/validation";
import { enforceRateLimit, getClientIp } from "../middleware/rate-limit";
import { getDb } from "../services/db";
import {
  findDeviceByUuidAndUser,
  listDevices,
  normalizeEmail,
  toDeviceJson,
  updateDevicePushToken,
} from "../services/users";

const pushTokenSchema = z
  .object({
    pushToken: z.string().optional(),
  })
  .passthrough();

function deviceIdParam(c: Context<AppEnv>): string {
  const id = c.req.param("id");
  if (!id) {
    throw ApiError.badRequest("Missing device id");
  }
  return id;
}

function decodeHeaderEmail(c: Context<AppEnv>): string | undefined {
  const encoded = c.req.header("X-Request-Email");
  if (!encoded) {
    return undefined;
  }
  try {
    return base64UrlToUtf8(encoded.replace(/=+$/u, ""));
  } catch {
    return undefined;
  }
}

/**
 * `GET /api/devices/knowndevice`
 *
 * 官方客户端通过 `X-Request-Email`（base64url）与 `X-Device-Identifier` 传递；
 * 与 Vaultwarden 一致只接受请求头，且返回裸布尔的 known 值。
 */
export async function getKnownDevice(c: Context<AppEnv>): Promise<Response> {
  const email = decodeHeaderEmail(c);
  const deviceId = c.req.header("X-Device-Identifier");

  if (!email || !deviceId) {
    throw ApiError.badRequest("X-Request-Email and X-Device-Identifier are required");
  }

  // 未鉴权端点直接查 D1：与 prelogin 共用 per-IP 预算，避免无限流配额放大。
  const limited = await enforceRateLimit(c, "prelogin:ip", getClientIp(c));
  if (limited) {
    return limited;
  }

  const db = getDb(c);
  const user = await db
    .prepare("SELECT uuid FROM users WHERE email = ?")
    .bind(normalizeEmail(email))
    .first<{ uuid: string }>();
  if (!user) {
    return c.json(false);
  }

  const device = await findDeviceByUuidAndUser(db, deviceId, user.uuid);
  return c.json(device !== null);
}

export async function getDevices(c: Context<AppEnv>): Promise<Response> {
  const user = c.get("user");
  const devices = await listDevices(getDb(c), user.userId);
  return c.json({
    data: devices.map(toDeviceJson),
    object: "list",
    continuationToken: null,
  });
}

export async function getDevice(c: Context<AppEnv>): Promise<Response> {
  const user = c.get("user");
  const deviceId = deviceIdParam(c);
  const device = await findDeviceByUuidAndUser(getDb(c), deviceId, user.userId);
  if (!device) {
    throw ApiError.notFound("No device found");
  }
  return c.json(toDeviceJson(device));
}

export async function putDeviceToken(c: Context<AppEnv>): Promise<Response> {
  const user = c.get("user");
  const deviceId = deviceIdParam(c);
  const body = await parseJson(c, pushTokenSchema);
  const pushToken = typeof body.pushToken === "string" ? body.pushToken : null;
  const updated = await updateDevicePushToken(getDb(c), deviceId, user.userId, pushToken);
  if (!updated) {
    throw ApiError.notFound("No device found");
  }
  return c.body(null, 204);
}

export async function clearDeviceToken(c: Context<AppEnv>): Promise<Response> {
  const user = c.get("user");
  const deviceId = deviceIdParam(c);
  const updated = await updateDevicePushToken(getDb(c), deviceId, user.userId, null);
  if (!updated) {
    throw ApiError.notFound("No device found");
  }
  return c.body(null, 204);
}
