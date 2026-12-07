import type { Context } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { ApiError } from "../lib/errors";
import { parseJson } from "../lib/validation";
import { getClientIp } from "../middleware/rate-limit";
import { verifyPasswordWithRotation } from "../services/password-rotation";
import { getDb } from "../services/db";
import { consumeRateLimit } from "../services/rate-limit";
import {
  approveAuthRequest,
  checkAuthAccessCode,
  createAuthRequest,
  deleteAuthRequest,
  findAuthRequestById,
  findAuthRequestByIdAndUser,
  isAuthRequestExpired,
  listPendingAuthRequests,
  purgeExpiredAuthRequests,
  toAuthRequestJson,
} from "../services/auth-requests";
import { findDeviceByUuidAndUser, findUserByEmail, normalizeEmail } from "../services/users";

/**
 * Auth Requests（设备授权请求），路由与字段严格对齐 Vaultwarden
 * `src/api/core/accounts.rs` 的 auth-requests 部分。
 *
 * 匿名通知通道（WebSocket）不可用时由客户端轮询 `/:id/response`，
 * 本实现不依赖 WebSocket，批准后状态直接落库。
 */

const createAuthRequestSchema = z
  .object({
    accessCode: z.string().min(1),
    deviceIdentifier: z.string().min(1),
    email: z.string().min(1),
    publicKey: z.string().min(1),
    // Vaultwarden 当前忽略请求里的 type，设备类型来自 Device-Type 头。
    type: z.union([z.number(), z.string()]).optional(),
  })
  .passthrough();

const respondAuthRequestSchema = z
  .object({
    deviceIdentifier: z.string().min(1),
    key: z.string().min(1),
    masterPasswordHash: z.string().min(1).optional(),
    requestApproved: z.boolean(),
  })
  .passthrough();

function authRequestId(c: Context<AppEnv>): string {
  const id = c.req.param("id");
  if (!id) {
    throw ApiError.badRequest("AuthRequest doesn't exist");
  }
  return id;
}

function requestOrigin(c: Context<AppEnv>): string {
  return new URL(c.req.url).origin;
}

/** 从 Device-Type 头读取设备类型；缺失时返回 null。 */
function deviceTypeHeader(c: Context<AppEnv>): number | null {
  const raw = c.req.header("Device-Type");
  if (!raw) {
    return null;
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isNaN(parsed) ? null : parsed;
}

/** 匿名端点限流：与 Vaultwarden 的 check_limit_unauthenticated 对应。 */
async function rateLimitAnonymous(c: Context<AppEnv>): Promise<Response | null> {
  const decision = await consumeRateLimit(
    getDb(c),
    `auth-request:ip:${getClientIp(c)}`,
    60,
    300
  );
  if (decision.allowed) {
    return null;
  }
  return c.json(new ApiError(429, "Too many requests").body, 429, {
    "Retry-After": String(decision.retryAfterSeconds),
  });
}

/** POST /api/auth-requests —— 未认证发起设备授权。 */
export async function postAuthRequest(c: Context<AppEnv>): Promise<Response> {
  const limited = await rateLimitAnonymous(c);
  if (limited) {
    return limited;
  }
  const body = await parseJson(c, createAuthRequestSchema);
  const db = getDb(c);
  const email = normalizeEmail(body.email);

  const user = await findUserByEmail(db, email);
  if (!user) {
    // 与 Vaultwarden 一致：不区分“用户不存在/设备不属于用户”，避免枚举。
    throw ApiError.badRequest("AuthRequest doesn't exist");
  }

  const device = await findDeviceByUuidAndUser(db, body.deviceIdentifier, user.uuid);
  if (!device) {
    throw ApiError.badRequest("AuthRequest doesn't exist");
  }

  // 严格模式：客户端提供 Device-Type 时必须与已登记设备类型一致。
  const headerType = deviceTypeHeader(c);
  if (headerType !== null && headerType !== device.atype) {
    throw ApiError.badRequest("AuthRequest doesn't exist");
  }
  const deviceType = headerType ?? device.atype;

  await purgeExpiredAuthRequests(db, user.uuid);
  const record = await createAuthRequest(db, {
    userUuid: user.uuid,
    deviceUuid: device.uuid,
    type: deviceType,
    accessCode: body.accessCode,
    publicKey: body.publicKey,
    ip: getClientIp(c),
  });

  return c.json(toAuthRequestJson(record, requestOrigin(c)));
}

/** GET /api/auth-requests/:id —— 已登录端查询请求状态。 */
export async function getAuthRequest(c: Context<AppEnv>): Promise<Response> {
  const user = c.get("user");
  const record = await findAuthRequestByIdAndUser(
    getDb(c),
    authRequestId(c),
    user.userId
  );
  if (!record || isAuthRequestExpired(record)) {
    throw ApiError.badRequest("AuthRequest doesn't exist");
  }
  return c.json(toAuthRequestJson(record, requestOrigin(c)));
}

/** PUT /api/auth-requests/:id —— 已登录设备批准或拒绝。 */
export async function putAuthRequest(c: Context<AppEnv>): Promise<Response> {
  const body = await parseJson(c, respondAuthRequestSchema);
  const user = c.get("user");
  const db = getDb(c);
  const id = authRequestId(c);

  const record = await findAuthRequestByIdAndUser(db, id, user.userId);
  if (!record || isAuthRequestExpired(record)) {
    throw ApiError.badRequest("AuthRequest doesn't exist");
  }

  // Vaultwarden 要求批准请求携带当前登录设备的 identifier，防止跨设备批准。
  if (!user.deviceId || body.deviceIdentifier !== user.deviceId) {
    throw ApiError.badRequest("AuthRequest doesn't exist");
  }

  if (record.request_approved === 1) {
    throw ApiError.badRequest("An authentication request with the same device already exists");
  }

  if (!body.requestApproved) {
    // 拒绝后不保留记录；与 Vaultwarden 一样返回带 responseDate 的已删除对象。
    const denied = {
      ...record,
      approved_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    await deleteAuthRequest(db, id);
    return c.json(toAuthRequestJson(denied, requestOrigin(c)));
  }

  // 批准必须提供主密码哈希并在服务端校验（Vaultwarden 客户端流程同样要求
  // 已登录，此处额外做一次密码确认，避免仅凭 access token 批准新设备）。
  if (!body.masterPasswordHash) {
    throw ApiError.badRequest("Invalid password");
  }
  const passwordValid = await verifyPasswordWithRotation(
    c,
    c.get("userRecord"),
    body.masterPasswordHash
  );
  if (!passwordValid) {
    throw ApiError.badRequest("Invalid password");
  }

  const approved = await approveAuthRequest(db, id, {
    key: body.key,
    masterPasswordHash: body.masterPasswordHash,
    responseDeviceUuid: body.deviceIdentifier,
  });
  if (!approved) {
    throw ApiError.badRequest("An authentication request with the same device already exists");
  }

  const updated = await findAuthRequestById(db, id);
  if (!updated) {
    throw ApiError.badRequest("AuthRequest doesn't exist");
  }
  return c.json(toAuthRequestJson(updated, requestOrigin(c)));
}

/**
 * GET /api/auth-requests/:id/response?code=... —— 未认证轮询授权结果。
 *
 * 与 Vaultwarden 一致校验 accessCode、请求 IP 与 Device-Type；通知不可用时
 * 客户端依赖本端点轮询。
 */
export async function getAuthRequestResponse(c: Context<AppEnv>): Promise<Response> {
  const limited = await rateLimitAnonymous(c);
  if (limited) {
    return limited;
  }
  const code = c.req.query("code");
  if (!code) {
    throw ApiError.badRequest("AuthRequest doesn't exist");
  }

  const db = getDb(c);
  const record = await findAuthRequestById(db, authRequestId(c));
  if (!record || isAuthRequestExpired(record)) {
    throw ApiError.badRequest("AuthRequest doesn't exist");
  }

  if (record.ip !== getClientIp(c)) {
    throw ApiError.badRequest("AuthRequest doesn't exist");
  }

  // Device-Type 头为可选校验：客户端发送时必须与创建请求一致。
  const headerType = deviceTypeHeader(c);
  if (headerType !== null && headerType !== record.type) {
    throw ApiError.badRequest("AuthRequest doesn't exist");
  }

  if (!(await checkAuthAccessCode(record, code))) {
    throw ApiError.badRequest("AuthRequest doesn't exist");
  }

  return c.json(toAuthRequestJson(record, requestOrigin(c)));
}

async function listPending(c: Context<AppEnv>): Promise<Response> {
  const user = c.get("user");
  const db = getDb(c);
  await purgeExpiredAuthRequests(db, user.userId);
  const requests = await listPendingAuthRequests(db, user.userId);
  return c.json({
    data: requests.map((request) => toAuthRequestJson(request, requestOrigin(c))),
    continuationToken: null,
    object: "list",
  });
}

/** GET /api/auth-requests —— Vaultwarden 中与 pending 等价。 */
export async function getAuthRequests(c: Context<AppEnv>): Promise<Response> {
  return await listPending(c);
}

/** GET /api/auth-requests/pending —— 已登录端待处理列表。 */
export async function getPendingAuthRequests(c: Context<AppEnv>): Promise<Response> {
  return await listPending(c);
}
