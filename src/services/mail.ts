import { Resend } from "resend";
import type { AppBindings } from "../env";
import { ApiError } from "../lib/errors";
import { isMailEnabled, publicBaseUrl } from "./email";

/**
 * 事务邮件适配器。
 *
 * 优先使用 MAIL_WEBHOOK_URL；未配置 webhook 时回退到 Resend
 * （注册/改邮箱与紧急访问共用同一套能力判定）。
 */

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export const EMAIL_NOT_CONFIGURED_MESSAGE = "Email is not configured on this server";

function envValue(env: AppBindings, key: keyof AppBindings): string | undefined {
  const value = env[key];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

export function isEmailConfigured(env: AppBindings): boolean {
  if (env.MAIL_ENABLED !== "true") return false;
  return Boolean(envValue(env, "MAIL_WEBHOOK_URL")) || isMailEnabled(env);
}

/** 需要发信的端点统一调用；未配置时返回 Vaultwarden 风格的 400。 */
export function requireEmailConfigured(env: AppBindings): void {
  if (!isEmailConfigured(env)) {
    throw ApiError.badRequest(EMAIL_NOT_CONFIGURED_MESSAGE);
  }
}

export async function sendMail(env: AppBindings, message: MailMessage): Promise<void> {
  requireEmailConfigured(env);
  const webhook = envValue(env, "MAIL_WEBHOOK_URL");
  const from = envValue(env, "MAIL_FROM") ?? "no-reply@cloudwarden.local";

  if (webhook) {
    const response = await fetch(webhook, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        from,
        to: message.to,
        subject: message.subject,
        text: message.text,
        ...(message.html ? { html: message.html } : {}),
      }),
    });
    if (!response.ok) {
      console.error("[cloudwarden] 邮件网关返回错误", response.status);
      throw new ApiError(503, "Failed to send email");
    }
    return;
  }

  const apiKey = envValue(env, "RESEND_API_KEY");
  if (!apiKey) {
    throw new ApiError(503, "邮件服务未配置");
  }
  const resend = new Resend(apiKey);
  const { error } = await resend.emails.send({
    from,
    to: message.to,
    subject: message.subject,
    text: message.text,
    ...(message.html ? { html: message.html } : {}),
    ...(envValue(env, "MAIL_REPLY_TO") ? { replyTo: envValue(env, "MAIL_REPLY_TO") } : {}),
  });
  if (error) {
    // 不把供应商原文（可能含收件人/域名细节）返回给调用方。
    console.error("[cloudwarden] resend delivery failed", { name: error.name ?? "unknown" });
    throw new ApiError(503, "Email delivery failed. Please try again later.");
  }
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** 账号相关邮件里的前端链接：与 Web Vault 的 hash 路由保持一致。 */
function accountActionUrl(
  env: AppBindings,
  origin: string,
  route: string,
  userId: string,
  token: string
): string {
  const query = new URLSearchParams({ userId, token });
  return `${publicBaseUrl(env, origin)}/#/${route}?${query.toString()}`;
}

/** 发送当前邮箱验证链接（P2 `POST /api/accounts/verify-email`）。 */
export async function sendEmailVerificationMail(
  env: AppBindings,
  origin: string,
  to: string,
  userId: string,
  token: string
): Promise<void> {
  const link = accountActionUrl(env, origin, "verify-email", userId, token);
  const safeLink = escapeHtml(link);
  await sendMail(env, {
    to,
    subject: "验证你的 Cloudwarden 邮箱",
    text: `请打开以下链接验证你的 Cloudwarden 邮箱：\n${link}\n\n链接 30 分钟内有效。如果这不是你的操作，请忽略此邮件。`,
    html: `<p>请打开以下链接验证你的 Cloudwarden 邮箱：</p><p><a href="${safeLink}">验证邮箱</a></p><p>链接 30 分钟内有效。如果这不是你的操作，请忽略此邮件。</p>`,
  });
}

/**
 * 发送删号恢复链接（P2 `POST /api/accounts/delete-recover`）。
 *
 * 安全提示：该链接可直接删除账号（无需主密码），因此邮件正文明确告知风险。
 */
export async function sendDeleteRecoverMail(
  env: AppBindings,
  origin: string,
  to: string,
  userId: string,
  token: string
): Promise<void> {
  const link = accountActionUrl(env, origin, "recover-delete", userId, token);
  const safeLink = escapeHtml(link);
  await sendMail(env, {
    to,
    subject: "Cloudwarden 账号删除确认",
    text: `你请求删除 Cloudwarden 账号及其全部数据（不可恢复）。\n打开以下链接确认删除：\n${link}\n\n链接 30 分钟内有效。如果这不是你的操作，请忽略此邮件并立即修改主密码。`,
    html: `<p>你请求删除 Cloudwarden 账号及其全部数据（<strong>不可恢复</strong>）。</p><p><a href="${safeLink}">确认删除账号</a></p><p>链接 30 分钟内有效。如果这不是你的操作，请忽略此邮件并立即修改主密码。</p>`,
  });
}
