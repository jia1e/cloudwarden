import type { Context } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { hashPasswordForStorage } from "../lib/crypto";
import { ApiError } from "../lib/errors";
import { parseJson } from "../lib/validation";
import { getDb } from "../services/db";
import {
  createEmergencyAccess,
  deleteEmergencyAccess,
  EmergencyAccessStatus,
  EmergencyAccessType,
  EMERGENCY_ACCESS_TIMEOUT_MAX_DAYS,
  EMERGENCY_ACCESS_TIMEOUT_MIN_DAYS,
  findEmergencyAccessByGrantee,
  findEmergencyAccessByGrantor,
  findEmergencyAccessByGrantorAndGrantee,
  findEmergencyAccessById,
  isValidEmergencyRequest,
  listEmergencyAccessByGrantee,
  listEmergencyAccessByGrantor,
  promoteTimedOutRecovery,
  saveEmergencyAccess,
  signEmergencyInviteToken,
  toEmergencyAccessJson,
  toEmergencyGranteeDetailsJson,
  toEmergencyGrantorDetailsJson,
  toEmergencyPendingGranteeDetailsJson,
  verifyEmergencyInviteToken,
  type EmergencyAccessRecord,
} from "../services/emergency-access";
import { isEmailConfigured, requireEmailConfigured, sendMail } from "../services/mail";
import { revokeAllSessions } from "../services/sessions";
import {
  findUserByEmail,
  findUserById,
  normalizeEmail,
  touchUserRevision,
  updateUserPassword,
} from "../services/users";
import { listCipherRows, toCipherJson } from "../services/ciphers";
import type { UserRecord } from "../types";

/**
 * Emergency Access（紧急访问），路由/字段/状态码对齐 Vaultwarden
 * `src/api/core/emergency_access.rs`。
 *
 * 邮件默认未配置：邀请/重发邀请必须返回明确错误，不能静默成功。
 * accept/confirm/initiate/approve/reject/view/takeover 等核心状态机
 * 面向已登录用户，不依赖邮件通道；通知邮件在配置后为 best-effort。
 */

function emergencyAccessId(c: Context<AppEnv>): string {
  const id = c.req.param("id");
  if (!id) {
    throw ApiError.badRequest("Emergency access not valid.");
  }
  return id;
}

function asObject(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function pickString(obj: Record<string, unknown>, ...names: string[]): string | undefined {
  for (const name of names) {
    const value = obj[name];
    if (typeof value === "string" && value.trim().length > 0) {
      return value;
    }
  }
  return undefined;
}

function pickNumber(obj: Record<string, unknown>, ...names: string[]): number | undefined {
  for (const name of names) {
    const value = obj[name];
    if (typeof value === "number" && Number.isFinite(value)) {
      return value;
    }
    if (typeof value === "string" && /^-?\d+$/u.test(value)) {
      return Number.parseInt(value, 10);
    }
  }
  return undefined;
}

/** 允许无请求体（accept 在已登录用户之间可只带登录态）。 */
async function readOptionalJsonObject(
  c: Context<AppEnv>
): Promise<Record<string, unknown>> {
  let text: string;
  try {
    text = await c.req.text();
  } catch {
    throw ApiError.badRequest("Invalid JSON body");
  }
  if (text.trim().length === 0) {
    return {};
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw ApiError.badRequest("Invalid JSON body");
  }
  const obj = asObject(parsed);
  if (!obj) {
    throw ApiError.badRequest("Invalid JSON body");
  }
  return obj;
}

/** Vaultwarden `NumberOrString`：0/"0"/"View"、1/"1"/"Takeover"。 */
function parseEmergencyType(value: unknown): number {
  if (value === 0 || value === "0" || value === "View") {
    return EmergencyAccessType.View;
  }
  if (value === 1 || value === "1" || value === "Takeover") {
    return EmergencyAccessType.Takeover;
  }
  throw ApiError.badRequest("Invalid emergency access type.");
}

function validateWaitTimeDays(value: number): number {
  if (
    !Number.isInteger(value) ||
    value < EMERGENCY_ACCESS_TIMEOUT_MIN_DAYS ||
    value > EMERGENCY_ACCESS_TIMEOUT_MAX_DAYS
  ) {
    throw ApiError.badRequest("Emergency access wait time is out-of-bounds!");
  }
  return value;
}

const inviteSchema = z
  .object({
    email: z.string().min(1),
    type: z.union([z.number(), z.string()]),
    waitTimeDays: z.number().int(),
  })
  .passthrough();

const updateSchema = z
  .object({
    type: z.union([z.number(), z.string()]),
    waitTimeDays: z.number().int(),
    keyEncrypted: z.string().nullable().optional(),
  })
  .passthrough();

const confirmSchema = z
  .object({
    key: z.string().min(1),
  })
  .passthrough();

// ---------------------------------------------------------------------------
// 列表 / 详情
// ---------------------------------------------------------------------------

async function promoteAll(
  db: D1Database,
  records: EmergencyAccessRecord[]
): Promise<EmergencyAccessRecord[]> {
  const result: EmergencyAccessRecord[] = [];
  for (const record of records) {
    result.push(await promoteTimedOutRecovery(db, record));
  }
  return result;
}

/** GET /api/emergency-access/trusted —— 我信任的人（grantor 视角）。 */
export async function getTrustedEmergencyAccess(c: Context<AppEnv>): Promise<Response> {
  const user = c.get("user");
  const db = getDb(c);
  const records = await promoteAll(db, await listEmergencyAccessByGrantor(db, user.userId));

  const data: Record<string, unknown>[] = [];
  for (const record of records) {
    const grantee = await resolveGrantee(db, record);
    if (!grantee) {
      // 被邀请邮箱尚未注册：保留待处理邀请，但不暴露"该邮箱是否存在"。
      if (record.email) {
        data.push(toEmergencyPendingGranteeDetailsJson(record));
      }
      continue;
    }
    data.push(toEmergencyGranteeDetailsJson(record, grantee));
  }

  return c.json({ data, object: "list", continuationToken: null });
}

/** GET /api/emergency-access/granted —— 可访问我的人（grantee 视角）。 */
export async function getGrantedEmergencyAccess(c: Context<AppEnv>): Promise<Response> {
  const user = c.get("user");
  const db = getDb(c);
  const records = await promoteAll(db, await listEmergencyAccessByGrantee(db, user.userId));

  const data: Record<string, unknown>[] = [];
  for (const record of records) {
    const grantor = await findUserById(db, record.grantor_uuid);
    if (!grantor) {
      continue;
    }
    data.push(toEmergencyGrantorDetailsJson(record, grantor));
  }

  return c.json({ data, object: "list", continuationToken: null });
}

async function resolveGrantee(
  db: D1Database,
  record: EmergencyAccessRecord
): Promise<UserRecord | null> {
  if (record.grantee_uuid) {
    const grantee = await findUserById(db, record.grantee_uuid);
    if (grantee) {
      return grantee;
    }
  }
  if (record.email) {
    return await findUserByEmail(db, record.email);
  }
  return null;
}

/** GET /api/emergency-access/:id —— 只有 grantor 可查看详情。 */
export async function getEmergencyAccess(c: Context<AppEnv>): Promise<Response> {
  const user = c.get("user");
  const db = getDb(c);
  const record = await findEmergencyAccessByGrantor(db, emergencyAccessId(c), user.userId);
  if (!record) {
    throw ApiError.badRequest("Emergency access not valid.");
  }
  const promoted = await promoteTimedOutRecovery(db, record);
  const grantee = await resolveGrantee(db, promoted);
  if (!grantee) {
    if (promoted.email) {
      return c.json(toEmergencyPendingGranteeDetailsJson(promoted));
    }
    throw ApiError.badRequest("Emergency access not valid.");
  }
  return c.json(toEmergencyGranteeDetailsJson(promoted, grantee));
}

// ---------------------------------------------------------------------------
// 邀请 / 接受 / 确认
// ---------------------------------------------------------------------------

/** POST /api/emergency-access/invite */
export async function inviteEmergencyAccess(c: Context<AppEnv>): Promise<Response> {
  const body = await parseJson(c, inviteSchema);
  const user = c.get("userRecord");
  const db = getDb(c);

  const type = parseEmergencyType(body.type);
  const waitTimeDays = validateWaitTimeDays(body.waitTimeDays);
  const email = normalizeEmail(body.email);

  if (email === normalizeEmail(user.email)) {
    throw ApiError.badRequest("You can not set yourself as an emergency contact.");
  }

  // 邮件未配置：邀请无法送达，必须明确失败而不是静默创建一条用户看不到的记录。
  requireEmailConfigured(c.env);

  // 与 Vaultwarden 一致：允许邀请尚未注册的邮箱。是否存在账号不影响响应，
  // 避免已登录用户借此枚举注册邮箱。
  const grantee = await findUserByEmail(db, email);
  const existing = await findEmergencyAccessByGrantorAndGrantee(
    db,
    user.uuid,
    grantee?.uuid ?? null,
    email
  );
  if (existing) {
    throw ApiError.badRequest("Emergency access already exists for this email.");
  }

  const record = await createEmergencyAccess(db, {
    grantorUuid: user.uuid,
    granteeUuid: null,
    email,
    type,
    waitTimeDays,
  });
  await sendInviteMail(c, record, user);
  await touchUserRevision(db, user.uuid);

  return c.body(null, 200);
}

/** POST /api/emergency-access/:id/reinvite */
export async function reinviteEmergencyAccess(c: Context<AppEnv>): Promise<Response> {
  const user = c.get("userRecord");
  const db = getDb(c);
  const record = await findEmergencyAccessByGrantor(db, emergencyAccessId(c), user.uuid);
  if (!record) {
    throw ApiError.badRequest("Emergency access not valid.");
  }
  if (record.status !== EmergencyAccessStatus.Invited) {
    throw ApiError.badRequest(
      "The grantee user is already accepted or confirmed for emergency access"
    );
  }
  if (!record.email) {
    throw ApiError.badRequest("Email not valid.");
  }

  requireEmailConfigured(c.env);
  // 邮箱可能尚未注册：仍然重发邀请，是否注册不由响应区分。
  await sendInviteMail(c, record, user);
  await touchUserRevision(db, user.uuid);
  return c.body(null, 200);
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

async function sendInviteMail(
  c: Context<AppEnv>,
  record: EmergencyAccessRecord,
  grantor: UserRecord
): Promise<void> {
  if (!isEmailConfigured(c.env) || !record.email) {
    return;
  }
  const token = await signEmergencyInviteToken(c.env.JWT_SECRET, {
    emerId: record.uuid,
    email: record.email,
    grantorName: grantor.name,
    grantorEmail: grantor.email,
  });
  const origin = new URL(c.req.url).origin;
  const acceptUrl = `${origin}/#/accept-emergency?id=${encodeURIComponent(record.uuid)}&token=${encodeURIComponent(token)}`;
  const grantorLabel = escapeHtml(`${grantor.name} (${grantor.email})`);
  await sendMail(c.env, {
    to: record.email,
    subject: "Cloudwarden emergency access invitation",
    text: `${grantor.name} (${grantor.email}) invited you as an emergency contact. Accept here: ${acceptUrl}`,
    html: `<p>${grantorLabel} invited you as an emergency contact.</p><p><a href="${acceptUrl}">Accept the invitation</a></p>`,
  });
}

/**
 * POST /api/emergency-access/:id/accept
 *
 * Vaultwarden 通过邮件 token 证明邮箱归属。在已登录用户之间，只要当前账号
 * 邮箱与邀请邮箱一致也可接受（邮件未配置时仍要求登录态）；token 存在时
 * 仍做完整签名与字段校验。
 */
export async function acceptEmergencyAccess(c: Context<AppEnv>): Promise<Response> {
  const body = await readOptionalJsonObject(c);
  const user = c.get("userRecord");
  const db = getDb(c);

  const record = await findEmergencyAccessById(db, emergencyAccessId(c));
  if (!record || record.grantor_uuid === user.uuid) {
    throw ApiError.badRequest("Emergency access not valid.");
  }
  if (record.status === EmergencyAccessStatus.Accepted) {
    throw ApiError.badRequest("Emergency contact already accepted.");
  }
  if (record.status !== EmergencyAccessStatus.Invited) {
    throw ApiError.badRequest("Emergency access not valid.");
  }

  const token = pickString(body, "token");
  if (token) {
    const claims = await verifyEmergencyInviteToken(c.env.JWT_SECRET, token);
    const grantor = await findUserById(db, record.grantor_uuid);
    if (
      !claims ||
      claims.emerId !== record.uuid ||
      normalizeEmail(claims.email) !== normalizeEmail(user.email) ||
      !grantor ||
      claims.grantorEmail !== grantor.email ||
      claims.grantorName !== grantor.name
    ) {
      throw ApiError.badRequest("Emergency access invitation error.");
    }
  } else if (
    record.grantee_uuid !== user.uuid &&
    (!record.email || normalizeEmail(record.email) !== normalizeEmail(user.email))
  ) {
    // 没有 token 时必须证明当前登录账号就是被邀请邮箱（或已被预先绑定）。
    throw ApiError.badRequest("Emergency access not valid.");
  }

  record.status = EmergencyAccessStatus.Accepted;
  record.grantee_uuid = user.uuid;
  record.email = null;
  await saveEmergencyAccess(db, record);
  await touchUserRevision(db, record.grantor_uuid);
  await touchUserRevision(db, user.uuid);
  return c.body(null, 200);
}

/** POST /api/emergency-access/:id/confirm —— grantor 确认并把加密后的 key 交给 grantee。 */
export async function confirmEmergencyAccess(c: Context<AppEnv>): Promise<Response> {
  const body = await parseJson(c, confirmSchema);
  const user = c.get("user");
  const db = getDb(c);
  const record = await findEmergencyAccessByGrantor(db, emergencyAccessId(c), user.userId);
  if (!record || record.status !== EmergencyAccessStatus.Accepted) {
    throw ApiError.badRequest("Emergency access not valid.");
  }
  if (!record.grantee_uuid) {
    throw ApiError.badRequest("Grantee user not found.");
  }
  const grantee = await findUserById(db, record.grantee_uuid);
  if (!grantee) {
    throw ApiError.badRequest("Grantee user not found.");
  }

  record.status = EmergencyAccessStatus.Confirmed;
  record.key_encrypted = body.key;
  record.email = null;
  const saved = await saveEmergencyAccess(db, record);
  await touchUserRevision(db, record.grantor_uuid);
  await touchUserRevision(db, grantee.uuid);
  return c.json(toEmergencyAccessJson(saved));
}

// ---------------------------------------------------------------------------
// 恢复状态机
// ---------------------------------------------------------------------------

/** POST /api/emergency-access/:id/initiate —— grantee 发起恢复，进入等待期。 */
export async function initiateEmergencyAccess(c: Context<AppEnv>): Promise<Response> {
  const user = c.get("user");
  const db = getDb(c);
  const record = await findEmergencyAccessByGrantee(db, emergencyAccessId(c), user.userId);
  if (!record || record.status !== EmergencyAccessStatus.Confirmed) {
    throw ApiError.badRequest("Emergency access not valid.");
  }
  validateWaitTimeDays(record.wait_time_days);

  const now = new Date().toISOString();
  record.status = EmergencyAccessStatus.RecoveryInitiated;
  record.recovery_initiated_at = now;
  record.last_notification_at = now;
  const saved = await saveEmergencyAccess(db, record);
  await touchUserRevision(db, record.grantor_uuid);
  await touchUserRevision(db, user.userId);

  // 通知邮件 best-effort：邮件未配置时核心状态机仍可用，grantor 可在
  // /trusted 列表看到恢复状态（与 Vaultwarden 的 if mail_enabled 行为一致）。
  await notifyRecovery(c, saved, "initiated");
  return c.json(toEmergencyAccessJson(saved));
}

/** POST /api/emergency-access/:id/approve —— grantor 手动批准恢复。 */
export async function approveEmergencyAccess(c: Context<AppEnv>): Promise<Response> {
  const user = c.get("user");
  const db = getDb(c);
  const record = await findEmergencyAccessByGrantor(db, emergencyAccessId(c), user.userId);
  if (!record || record.status !== EmergencyAccessStatus.RecoveryInitiated) {
    throw ApiError.badRequest("Emergency access not valid.");
  }

  record.status = EmergencyAccessStatus.RecoveryApproved;
  const saved = await saveEmergencyAccess(db, record);
  await touchUserRevision(db, record.grantor_uuid);
  if (record.grantee_uuid) {
    await touchUserRevision(db, record.grantee_uuid);
  }
  await notifyRecovery(c, saved, "approved");
  return c.json(toEmergencyAccessJson(saved));
}

/** POST /api/emergency-access/:id/reject —— grantor 拒绝/取消恢复，回到 Confirmed。 */
export async function rejectEmergencyAccess(c: Context<AppEnv>): Promise<Response> {
  const user = c.get("user");
  const db = getDb(c);
  const record = await findEmergencyAccessByGrantor(db, emergencyAccessId(c), user.userId);
  if (
    !record ||
    (record.status !== EmergencyAccessStatus.RecoveryInitiated &&
      record.status !== EmergencyAccessStatus.RecoveryApproved)
  ) {
    throw ApiError.badRequest("Emergency access not valid.");
  }

  record.status = EmergencyAccessStatus.Confirmed;
  const saved = await saveEmergencyAccess(db, record);
  await touchUserRevision(db, record.grantor_uuid);
  if (record.grantee_uuid) {
    await touchUserRevision(db, record.grantee_uuid);
  }
  await notifyRecovery(c, saved, "rejected");
  return c.json(toEmergencyAccessJson(saved));
}

async function notifyRecovery(
  c: Context<AppEnv>,
  record: EmergencyAccessRecord,
  stage: "initiated" | "approved" | "rejected"
): Promise<void> {
  if (!isEmailConfigured(c.env)) {
    return;
  }
  const db = getDb(c);
  // 发起恢复通知 grantor；批准/拒绝通知 grantee。
  const recipient =
    stage === "initiated"
      ? await findUserById(db, record.grantor_uuid)
      : record.grantee_uuid
        ? await findUserById(db, record.grantee_uuid)
        : null;
  if (!recipient) {
    return;
  }
  await sendMail(c.env, {
    to: recipient.email,
    subject: `Cloudwarden emergency access ${stage}`,
    text: `Emergency access ${record.uuid} recovery ${stage}.`,
  });
}

// ---------------------------------------------------------------------------
// 访问动作（仅 RecoveryApproved 后可用）
// ---------------------------------------------------------------------------

async function loadApprovedRequest(
  c: Context<AppEnv>,
  type: number
): Promise<{ record: EmergencyAccessRecord; db: D1Database }> {
  const user = c.get("user");
  const db = getDb(c);
  const found = await findEmergencyAccessByGrantee(db, emergencyAccessId(c), user.userId);
  if (!found) {
    throw ApiError.badRequest("Emergency access not valid.");
  }
  const record = await promoteTimedOutRecovery(db, found);
  if (!isValidEmergencyRequest(record, user.userId, type)) {
    throw ApiError.badRequest("Emergency access not valid.");
  }
  return { record, db };
}

/** POST /api/emergency-access/:id/view —— 只读查看 grantor vault。 */
export async function viewEmergencyAccess(c: Context<AppEnv>): Promise<Response> {
  const { record, db } = await loadApprovedRequest(c, EmergencyAccessType.View);
  const ciphers = (await listCipherRows(db, record.grantor_uuid)).map((cipher) => toCipherJson(cipher));
  return c.json({
    ciphers,
    keyEncrypted: record.key_encrypted,
    object: "emergencyAccessView",
  });
}

/** POST /api/emergency-access/:id/takeover —— 返回 KDF 参数与加密 key。 */
export async function takeoverEmergencyAccess(c: Context<AppEnv>): Promise<Response> {
  const { record, db } = await loadApprovedRequest(c, EmergencyAccessType.Takeover);
  const grantor = await findUserById(db, record.grantor_uuid);
  if (!grantor) {
    throw ApiError.badRequest("Grantor user not found.");
  }
  return c.json({
    kdf: grantor.client_kdf_type,
    kdfIterations: grantor.client_kdf_iter,
    kdfMemory: grantor.client_kdf_memory,
    kdfParallelism: grantor.client_kdf_parallelism,
    keyEncrypted: record.key_encrypted,
    salt: normalizeEmail(grantor.email),
    object: "emergencyAccessTakeover",
  });
}

// ---------------------------------------------------------------------------
// 接管后设置密码 / 策略
// ---------------------------------------------------------------------------

interface KdfInput {
  kdfType: number;
  iterations: number;
  memory: number | null;
  parallelism: number | null;
}

function parseKdf(value: unknown): KdfInput | null {
  const obj = asObject(value);
  if (!obj) {
    return null;
  }
  const kdfType = pickNumber(obj, "kdfType", "kdf_type");
  const iterations = pickNumber(obj, "iterations", "kdfIterations", "kdf_iterations");
  if (kdfType === undefined || iterations === undefined) {
    return null;
  }
  return {
    kdfType,
    iterations,
    memory: pickNumber(obj, "memory", "kdfMemory", "kdf_memory") ?? null,
    parallelism: pickNumber(obj, "parallelism", "kdfParallelism", "kdf_parallelism") ?? null,
  };
}

function equalKdf(a: KdfInput, b: KdfInput): boolean {
  return (
    a.kdfType === b.kdfType &&
    a.iterations === b.iterations &&
    a.memory === b.memory &&
    a.parallelism === b.parallelism
  );
}

function matchesGrantorKdf(kdf: KdfInput, grantor: UserRecord): boolean {
  return (
    kdf.kdfType === grantor.client_kdf_type &&
    kdf.iterations === grantor.client_kdf_iter &&
    kdf.memory === grantor.client_kdf_memory &&
    kdf.parallelism === grantor.client_kdf_parallelism
  );
}

/**
 * POST /api/emergency-access/:id/password —— grantee 在批准后重置 grantor 主密码。
 *
 * 支持 Vaultwarden 当前 authenticationData/unlockData 结构与旧版扁平字段。
 * 服务端只保存新密码哈希（pepper HMAC）与客户端加密后的 userKey，不接触明文。
 */
export async function passwordEmergencyAccess(c: Context<AppEnv>): Promise<Response> {
  const { record, db } = await loadApprovedRequest(c, EmergencyAccessType.Takeover);
  const body = await readOptionalJsonObject(c);

  const grantor = await findUserById(db, record.grantor_uuid);
  if (!grantor) {
    throw ApiError.badRequest("Grantor user not found.");
  }

  let newHash: string | undefined;
  let newKey: string | undefined;

  const authentication = asObject(body.authenticationData);
  const unlock = asObject(body.unlockData);
  if (authentication && unlock) {
    const authKdf = parseKdf(authentication.kdf);
    const unlockKdf = parseKdf(unlock.kdf);
    if (!authKdf || !unlockKdf || !equalKdf(authKdf, unlockKdf)) {
      throw ApiError.badRequest("KDF settings must be equal for authentication and unlock");
    }
    const authenticationSalt = pickString(authentication, "salt");
    const unlockSalt = pickString(unlock, "salt");
    if (
      authenticationSalt !== undefined &&
      normalizeEmail(authenticationSalt) !== normalizeEmail(grantor.email)
    ) {
      throw ApiError.badRequest("Invalid master password salt");
    }
    if (unlockSalt !== undefined && normalizeEmail(unlockSalt) !== normalizeEmail(grantor.email)) {
      throw ApiError.badRequest("Invalid master password salt");
    }
    if (!matchesGrantorKdf(authKdf, grantor)) {
      throw ApiError.badRequest("KDF settings do not match the grantor account");
    }
    newHash = pickString(authentication, "masterPasswordAuthenticationHash", "hash");
    newKey = pickString(unlock, "masterKeyWrappedUserKey", "key");
  } else {
    newHash = pickString(body, "newMasterPasswordHash", "new_master_password_hash");
    newKey = pickString(body, "key");
  }

  if (!newHash || !newKey) {
    throw ApiError.badRequest("Invalid request!");
  }

  const stored = await hashPasswordForStorage(newHash, c.env.PASSWORD_PEPPER);
  await db.prepare("DELETE FROM twofactor WHERE user_uuid = ?").bind(grantor.uuid).run();
  const updated = await updateUserPassword(db, grantor.uuid, stored, newKey);
  await revokeAllSessions(db, grantor.uuid);
  await touchUserRevision(db, updated.uuid);
  return c.body(null, 200);
}

/** GET /api/emergency-access/:id/policies —— 接管后可读策略（当前无组织，返回空列表）。 */
export async function policiesEmergencyAccess(c: Context<AppEnv>): Promise<Response> {
  await loadApprovedRequest(c, EmergencyAccessType.Takeover);
  return c.json({ data: [], object: "list", continuationToken: null });
}

// ---------------------------------------------------------------------------
// 更新 / 删除
// ---------------------------------------------------------------------------

/** PUT|POST /api/emergency-access/:id —— grantor 修改类型/等待期/加密 key。 */
export async function updateEmergencyAccess(c: Context<AppEnv>): Promise<Response> {
  const body = await parseJson(c, updateSchema);
  const user = c.get("user");
  const db = getDb(c);
  const record = await findEmergencyAccessByGrantor(db, emergencyAccessId(c), user.userId);
  if (!record) {
    throw ApiError.badRequest("Emergency access not valid.");
  }

  record.atype = parseEmergencyType(body.type);
  record.wait_time_days = validateWaitTimeDays(body.waitTimeDays);
  if (body.keyEncrypted !== undefined) {
    record.key_encrypted = body.keyEncrypted;
  }
  const saved = await saveEmergencyAccess(db, record);
  await touchUserRevision(db, user.userId);
  return c.json(toEmergencyAccessJson(saved));
}

async function removeEmergencyAccess(c: Context<AppEnv>): Promise<Response> {
  const user = c.get("user");
  const db = getDb(c);
  const record = await findEmergencyAccessById(db, emergencyAccessId(c));
  if (
    !record ||
    (record.grantor_uuid !== user.userId && record.grantee_uuid !== user.userId)
  ) {
    throw ApiError.badRequest("Emergency access not valid.");
  }

  await deleteEmergencyAccess(db, record.uuid);
  await touchUserRevision(db, record.grantor_uuid);
  if (record.grantee_uuid && record.grantee_uuid !== record.grantor_uuid) {
    await touchUserRevision(db, record.grantee_uuid);
  }
  return c.body(null, 200);
}

/** DELETE /api/emergency-access/:id 与 POST /:id/delete。 */
export async function deleteEmergencyAccessHandler(c: Context<AppEnv>): Promise<Response> {
  return await removeEmergencyAccess(c);
}
