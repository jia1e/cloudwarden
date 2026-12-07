import type { UserRecord } from "./types";

/** Hono 的绑定与变量类型。secrets 通过 wrangler secret 注入。 */
export interface AppBindings extends CloudflareBindings {
  ATTACHMENTS?: R2Bucket;
  JWT_SECRET: string;
  PASSWORD_PEPPER: string;
  JWT_SECRET_PREVIOUS?: string;
  PASSWORD_PEPPER_PREVIOUS?: string;
  SIGNUPS_ALLOWED?: string;
  SIGNUPS_DOMAINS_WHITELIST?: string;
  CORS_ALLOWED_ORIGINS?: string;
  RATE_LIMIT_LOGIN_IP?: string;
  RATE_LIMIT_LOGIN_EMAIL?: string;
  RATE_LIMIT_PRELOGIN_IP?: string;
  RATE_LIMIT_REGISTER_IP?: string;
  RATE_LIMIT_2FA_USER?: string;
  /** 邮件供应商开关；默认关闭，邀请/通知端点会返回明确错误。 */
  MAIL_ENABLED?: string;
  MAIL_WEBHOOK_URL?: string;
  MAIL_FROM?: string;
}

export interface AppEnv {
  Bindings: AppBindings;
  Variables: {
    user: {
      userId: string;
      deviceId?: string;
      clientId?: string;
    };
    /** 鉴权中间件加载的完整用户记录，供需要密码哈希/安全戳的 handler 使用。 */
    userRecord: UserRecord;
  };
}
