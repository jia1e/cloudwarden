import { toBase64Url } from "./base64";

const encoder = new TextEncoder();
const HEX_CHARS = "0123456789abcdef";

function toHex(bytes: Uint8Array): string {
  let hex = "";
  for (const byte of bytes) {
    hex += HEX_CHARS[byte >>> 4] ?? "0";
    hex += HEX_CHARS[byte & 0x0f] ?? "0";
  }
  return hex;
}

function fromHex(hex: string): Uint8Array {
  if (hex.length % 2 !== 0) {
    return new Uint8Array();
  }
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

/** HMAC-SHA256；返回 32 字节。 */
export async function hmacSha256(
  secret: string | Uint8Array,
  message: string | Uint8Array
): Promise<Uint8Array> {
  const keyBytes = typeof secret === "string" ? encoder.encode(secret) : secret;
  const messageBytes = typeof message === "string" ? encoder.encode(message) : message;
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign("HMAC", key, messageBytes);
  return new Uint8Array(signature);
}

/** SHA-256 十六进制摘要。 */
export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return toHex(new Uint8Array(digest));
}

/**
 * 常量时间比较。长度不同直接返回 false（长度本身不是秘密）。
 */
export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
}

/** 密码学安全随机字节。 */
export function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return bytes;
}

/** 密码学安全随机令牌（Base64URL，无填充）。 */
export function randomToken(byteLength = 32): string {
  return toBase64Url(randomBytes(byteLength));
}

/**
 * 将客户端提交的 masterPasswordHash 转为入库值：
 * hex(HMAC-SHA256(PASSWORD_PEPPER, clientHash))。详见 ADR-0001。
 */
export async function hashPasswordForStorage(clientHash: string, pepper: string): Promise<string> {
  const digest = await hmacSha256(pepper, clientHash);
  return toHex(digest);
}

/** 常量时间校验客户端 masterPasswordHash。 */
export async function verifyPasswordHash(
  clientHash: string,
  storedHash: string,
  pepper: string
): Promise<boolean> {
  const expected = fromHex(storedHash);
  const actual = await hmacSha256(pepper, clientHash);
  return constantTimeEqual(expected, actual);
}

export { fromHex, toHex };
