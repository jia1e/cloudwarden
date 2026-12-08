import type { AppEnv } from "../env";

type Env = AppEnv["Bindings"];

function envString(env: Env, key: keyof Env): string | undefined {
  const value = env[key];
  return typeof value === "string" ? value : undefined;
}

/** 注册总开关；默认与 Vaultwarden 一致为开启。 */
export function isRegistrationDisabled(env: Env): boolean {
  const raw = envString(env, "SIGNUPS_ALLOWED");
  if (raw === undefined || raw.trim() === "") {
    return false;
  }
  return !["true", "1", "yes", "on"].includes(raw.trim().toLowerCase());
}

/** 邮箱域名白名单；空配置/`*` 表示不限制。 */
export function isSignupDomainAllowed(env: Env, email: string): boolean {
  const raw = envString(env, "SIGNUPS_DOMAINS_WHITELIST");
  if (!raw || raw.trim() === "" || raw.trim() === "*") {
    return true;
  }
  const domain = email.split("@")[1]?.toLowerCase();
  if (!domain) {
    return false;
  }
  return raw
    .split(",")
    .map((item) => item.trim().toLowerCase().replace(/^@/u, ""))
    .filter(Boolean)
    .includes(domain);
}

export function isSignupAllowed(env: Env, email: string): boolean {
  return !isRegistrationDisabled(env) && isSignupDomainAllowed(env, email);
}

/** 是否要求注册邮箱验证；生产配置为 true 时邮件发送失败会直接报错。 */
export function isSignupVerificationRequired(env: Env): boolean {
  const raw = envString(env, "SIGNUPS_VERIFY");
  if (raw === undefined || raw.trim() === "") {
    return false;
  }
  return ["true", "1", "yes", "on"].includes(raw.trim().toLowerCase());
}

/** CORS 白名单；空配置/`*` 表示允许所有 Origin。 */
export function isOriginAllowed(env: Env, origin: string | undefined): boolean {
  const raw = envString(env, "CORS_ALLOWED_ORIGINS");
  if (!raw || raw.trim() === "" || raw.trim() === "*") {
    return true;
  }
  if (!origin) {
    return false;
  }
  return raw
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)
    .includes(origin);
}

/** Hono CORS 回调：默认保持 `*`，配置白名单时回显允许的 Origin。 */
export function corsOrigin(env: Env, origin: string | undefined): string {
  const raw = envString(env, "CORS_ALLOWED_ORIGINS");
  if (!raw || raw.trim() === "" || raw.trim() === "*") {
    return "*";
  }
  return isOriginAllowed(env, origin) && origin ? origin : "";
}

export interface RateLimitConfig {
  limit: number;
  windowSeconds: number;
}

const RATE_LIMIT_DEFAULTS: Record<string, RateLimitConfig> = {
  "login:ip": { limit: 20, windowSeconds: 300 },
  "login:email": { limit: 10, windowSeconds: 300 },
  "prelogin:ip": { limit: 60, windowSeconds: 300 },
  "register:ip": { limit: 5, windowSeconds: 3600 },
  "2fa:user": { limit: 10, windowSeconds: 300 },
  "send-access:ip": { limit: 30, windowSeconds: 300 },
};

const RATE_LIMIT_ENV: Record<string, keyof Env> = {
  "login:ip": "RATE_LIMIT_LOGIN_IP",
  "login:email": "RATE_LIMIT_LOGIN_EMAIL",
  "prelogin:ip": "RATE_LIMIT_PRELOGIN_IP",
  "register:ip": "RATE_LIMIT_REGISTER_IP",
  "2fa:user": "RATE_LIMIT_2FA_USER",
  "send-access:ip": "RATE_LIMIT_SEND_ACCESS_IP",
};

export function rateLimitConfig(env: Env, bucket: string): RateLimitConfig {
  const defaultValue = RATE_LIMIT_DEFAULTS[bucket] ?? { limit: 100, windowSeconds: 300 };
  const key = RATE_LIMIT_ENV[bucket];
  if (!key) {
    return defaultValue;
  }
  const raw = envString(env, key);
  if (!raw) {
    return defaultValue;
  }
  const parsed = Number.parseInt(raw.trim(), 10);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    return defaultValue;
  }
  return { limit: parsed, windowSeconds: defaultValue.windowSeconds };
}
