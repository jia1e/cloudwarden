import { Resend } from "resend";
import type { AppBindings } from "../env";
import { ApiError } from "../lib/errors";

function envValue(env: AppBindings, key: keyof AppBindings): string | undefined {
  const value = env[key];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function flag(env: AppBindings, key: keyof AppBindings): boolean {
  const value = envValue(env, key)?.toLowerCase();
  return value !== undefined && ["true", "1", "yes", "on"].includes(value);
}

/** Vaultwarden 的 MAIL_ENABLED + Resend 配置均存在时才启用邮件。 */
export function isMailEnabled(env: AppBindings): boolean {
  return (
    flag(env, "MAIL_ENABLED") &&
    envValue(env, "RESEND_API_KEY") !== undefined &&
    envValue(env, "MAIL_FROM") !== undefined
  );
}

/** 注册是否要求邮件验证。 */
export function isSignupVerificationRequired(env: AppBindings): boolean {
  return flag(env, "SIGNUPS_VERIFY");
}

/** 邮件里的站点根地址始终使用请求 origin；不配置 PUBLIC_URL。 */
export function publicBaseUrl(_env: AppBindings, origin: string): string {
  return origin.replace(/\/+$/u, "");
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** 与 Vaultwarden 的邮件链接保持同一 Web Vault finish-signup 路由。 */
export function registrationVerificationUrl(
  env: AppBindings,
  origin: string,
  email: string,
  token: string
): string {
  const query = new URLSearchParams({
    email,
    token,
    fromEmail: "true",
  });
  return `${publicBaseUrl(env, origin)}/#/finish-signup/?${query.toString()}`;
}

/**
 * 上游邮件投递失败：向客户端返回通用 503，供应商原文与收件人只留在服务端。
 * 日志仅记录错误类别，避免把邮箱地址/供应商细节写入可观测数据。
 */
function mailDeliveryFailed(error: { name?: string }): never {
  console.error("[cloudwarden] resend delivery failed", { name: error.name ?? "unknown" });
  throw new ApiError(503, "Email delivery failed. Please try again later.");
}

/**
 * 发送注册验证邮件。Resend SDK 在 Workers fetch 上运行；失败必须让注册端点
 * 返回错误，不能静默让用户进入没有验证邮件的状态。
 */
export async function sendRegistrationVerificationEmail(
  env: AppBindings,
  origin: string,
  email: string,
  token: string
): Promise<void> {
  const apiKey = envValue(env, "RESEND_API_KEY");
  const from = envValue(env, "MAIL_FROM");
  if (!apiKey || !from) {
    throw new ApiError(503, "邮件服务未配置");
  }

  const link = registrationVerificationUrl(env, origin, email, token);
  const safeEmail = escapeHtml(email);
  const safeLink = escapeHtml(link);
  const subject = "验证你的 Cloudwarden 邮箱";
  const resend = new Resend(apiKey);

  const { error } = await resend.emails.send({
    from,
    to: email,
    subject,
    ...(envValue(env, "MAIL_REPLY_TO") ? { replyTo: envValue(env, "MAIL_REPLY_TO") } : {}),
    html: `<p>你正在创建 Cloudwarden 账号：<strong>${safeEmail}</strong></p>
<p><a href="${safeLink}">点击这里验证邮箱并继续设置主密码</a></p>
<p>链接 30 分钟内有效。如果这不是你的操作，请忽略此邮件。</p>`,
    text: `你正在创建 Cloudwarden 账号：${email}\n\n打开以下链接验证邮箱并继续：\n${link}\n\n链接 30 分钟内有效。`,
  });

  if (error) {
    mailDeliveryFailed(error);
  }
}

/**
 * 发送更改邮箱的 6 位验证码。验证码只发往新邮箱；发送失败要让端点返回错误。
 */
export async function sendEmailChangeVerificationEmail(
  env: AppBindings,
  email: string,
  code: string
): Promise<void> {
  const apiKey = envValue(env, "RESEND_API_KEY");
  const from = envValue(env, "MAIL_FROM");
  if (!apiKey || !from) {
    throw new ApiError(503, "邮件服务未配置");
  }

  const safeEmail = escapeHtml(email);
  const safeCode = escapeHtml(code);
  const resend = new Resend(apiKey);
  const { error } = await resend.emails.send({
    from,
    to: email,
    subject: "更改 Cloudwarden 邮箱验证码",
    ...(envValue(env, "MAIL_REPLY_TO") ? { replyTo: envValue(env, "MAIL_REPLY_TO") } : {}),
    html: `<p>你正在将 Cloudwarden 账户邮箱更改为：<strong>${safeEmail}</strong></p>
<p>验证码：<strong style="font-size:24px;letter-spacing:4px">${safeCode}</strong></p>
<p>验证码 30 分钟内有效。如果这不是你的操作，请忽略此邮件。</p>`,
    text: `你正在将 Cloudwarden 账户邮箱更改为：${email}\n\n验证码：${code}\n\n验证码 30 分钟内有效。如果这不是你的操作，请忽略此邮件。`,
  });

  if (error) {
    mailDeliveryFailed(error);
  }
}
