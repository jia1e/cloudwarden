import type { AppBindings } from "../env";
import { ApiError } from "../lib/errors";

/**
 * 邮件适配器（P2 起只有禁用态）。
 *
 * Cloudwarden 默认不配置邮件供应商：需要发信的功能必须返回明确错误，
 * 不能静默成功。管理员可通过 `MAIL_ENABLED=true` + `MAIL_WEBHOOK_URL`
 * 接入任意 HTTP 邮件网关；Workers 环境不直接使用传统 SMTP。
 */

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}

export const EMAIL_NOT_CONFIGURED_MESSAGE = "Email is not configured on this server";

export function isEmailConfigured(env: AppBindings): boolean {
  const url = env.MAIL_WEBHOOK_URL;
  return env.MAIL_ENABLED === "true" && typeof url === "string" && url.trim().length > 0;
}

/** 需要发信的端点统一调用；未配置时返回 Vaultwarden 风格的 400。 */
export function requireEmailConfigured(env: AppBindings): void {
  if (!isEmailConfigured(env)) {
    throw ApiError.badRequest(EMAIL_NOT_CONFIGURED_MESSAGE);
  }
}

export async function sendMail(env: AppBindings, message: MailMessage): Promise<void> {
  requireEmailConfigured(env);
  const response = await fetch(env.MAIL_WEBHOOK_URL as string, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      from: env.MAIL_FROM ?? "no-reply@cloudwarden.local",
      to: message.to,
      subject: message.subject,
      text: message.text,
    }),
  });
  if (!response.ok) {
    console.error("[cloudwarden] 邮件网关返回错误", response.status);
    throw new ApiError(500, "Failed to send email");
  }
}
