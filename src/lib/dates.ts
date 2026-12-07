/**
 * Vaultwarden `format_date` 使用 RFC3339 UTC + 6 位微秒。
 * D1 默认只保存毫秒；这里统一补齐到 6 位，保证客户端看到的格式一致。
 */
export function formatDate(value: string | null | undefined): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) {
    return value;
  }
  const iso = new Date(parsed).toISOString(); // ...sssZ
  return iso.replace(/\.(\d{3})Z$/u, ".$1000Z");
}

export function formatDateRequired(value: string): string {
  return formatDate(value) ?? value;
}

/** 生成严格递增、格式为 Vaultwarden 微秒的当前时间。 */
export function nowDate(): string {
  return formatDateRequired(new Date().toISOString());
}
