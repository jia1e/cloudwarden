import type { AppBindings } from "../env";

/**
 * 文件大小/配额配置。
 *
 * 默认值按“免费版可用”取舍：Workers 单请求体上限 100 MiB，这里留出余量；
 * 生产可通过 wrangler vars 覆盖，测试通过 vitest 的 miniflare bindings 注入更小值。
 * 单位均为字节；配置为 0 表示禁用对应上传。
 */
export const DEFAULT_ATTACHMENT_MAX_BYTES = 25 * 1024 * 1024;
export const DEFAULT_ATTACHMENT_USER_QUOTA_BYTES = 1024 * 1024 * 1024;
export const DEFAULT_SEND_MAX_BYTES = 25 * 1024 * 1024;
export const DEFAULT_SEND_USER_QUOTA_BYTES = 1024 * 1024 * 1024;

type LimitEnv = Pick<
  AppBindings,
  "ATTACHMENT_MAX_BYTES" | "ATTACHMENT_USER_QUOTA_BYTES" | "SEND_MAX_BYTES" | "SEND_USER_QUOTA_BYTES"
>;

function readPositiveInt(value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === "") {
    return fallback;
  }
  const parsed = Number.parseInt(value.trim(), 10);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return fallback;
  }
  return parsed;
}

export function attachmentMaxBytes(env: LimitEnv): number {
  return readPositiveInt(env.ATTACHMENT_MAX_BYTES, DEFAULT_ATTACHMENT_MAX_BYTES);
}

export function attachmentUserQuotaBytes(env: LimitEnv): number {
  return readPositiveInt(env.ATTACHMENT_USER_QUOTA_BYTES, DEFAULT_ATTACHMENT_USER_QUOTA_BYTES);
}

export function sendMaxBytes(env: LimitEnv): number {
  return readPositiveInt(env.SEND_MAX_BYTES, DEFAULT_SEND_MAX_BYTES);
}

export function sendUserQuotaBytes(env: LimitEnv): number {
  return readPositiveInt(env.SEND_USER_QUOTA_BYTES, DEFAULT_SEND_USER_QUOTA_BYTES);
}

/** 上传请求允许的 multipart 额外开销（边界、字段名等）。 */
export function uploadOverheadBytes(): number {
  return 1024 * 1024;
}

/**
 * 与 Vaultwarden `get_display_size` 对齐：保留两位小数，1024 进制。
 * 例：5 bytes -> "5.00 bytes"；1536 -> "1.50 KB"。
 */
export function getDisplaySize(size: number): string {
  const units = ["bytes", "KB", "MB", "GB", "TB", "PB"];
  if (!Number.isFinite(size)) {
    return `${size} bytes`;
  }
  let value = size;
  let unit = 0;
  while (value > 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(2)} ${units[unit]}`;
}
