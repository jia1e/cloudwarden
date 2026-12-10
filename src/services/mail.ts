import { Resend } from "resend";
import type { AppBindings } from "../env";
import { ApiError } from "../lib/errors";
import { isMailEnabled } from "./email";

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
    console.error("[cloudwarden] Resend 返回错误", error.message);
    throw new ApiError(503, `Failed to send email: ${error.message}`);
  }
}
