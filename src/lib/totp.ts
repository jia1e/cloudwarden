import { constantTimeEqual } from "./crypto";

/**
 * TOTP（RFC 6238）实现。
 *
 * - 算法固定为 HMAC-SHA1（RFC 6238 默认值，官方验证器均支持）。
 * - secret 为 Base32 文本；20 字节 secret 编码为 32 个字符。
 * - `now` 同时接受毫秒时间戳（`Date.now()`）与秒时间戳（RFC 向量常用），
 *   以 1e11 为分界：小于该值按秒处理，否则按毫秒处理。
 */

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const BASE32_LOOKUP = new Map<string, number>();
for (let index = 0; index < BASE32_ALPHABET.length; index += 1) {
  BASE32_LOOKUP.set(BASE32_ALPHABET[index] as string, index);
}

const encoder = new TextEncoder();
const DEFAULT_STEP_SECONDS = 30;
const DEFAULT_DIGITS = 6;
const DEFAULT_WINDOW = 1;

export interface TotpVerification {
  /** 验证码是否有效（时间窗口内且时间步大于 lastUsed）。 */
  valid: boolean;
  /** 命中的时间步；未命中为 0。 */
  step: number;
}

/** Base32 编码（RFC 4648，无填充，大写）。 */
export function base32Encode(bytes: Uint8Array): string {
  let buffer = 0;
  let bits = 0;
  let output = "";

  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      output += BASE32_ALPHABET[(buffer >>> bits) & 0x1f] as string;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(buffer << (5 - bits)) & 0x1f] as string;
  }
  return output;
}

/**
 * Base32 解码；忽略空白、短横线、填充符并接受小写。
 *
 * @throws Error 当包含非 Base32 字符时。
 */
export function base32Decode(value: string): Uint8Array {
  const cleaned = value.replace(/[\s=-]/gu, "").toUpperCase();
  if (cleaned.length === 0) {
    return new Uint8Array();
  }

  const output: number[] = [];
  let buffer = 0;
  let bits = 0;

  for (const character of cleaned) {
    const decoded = BASE32_LOOKUP.get(character);
    if (decoded === undefined) {
      throw new Error("Invalid Base32 value");
    }
    buffer = (buffer << 5) | decoded;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      output.push((buffer >>> bits) & 0xff);
    }
  }

  return Uint8Array.from(output);
}

function toMilliseconds(now: number): number {
  if (!Number.isFinite(now) || now < 0) {
    throw new RangeError("Invalid timestamp");
  }
  // 1e12 以上必为毫秒；1e9 以上是常见的 epoch 秒。
  // 更小的历史/RFC 向量时间：整秒且 >= 1000 视为毫秒，否则视为秒。
  if (now >= 1_000_000_000_000) {
    return now;
  }
  if (now >= 1_000_000_000) {
    return now * 1000;
  }
  if (now >= 1000 && now % 1000 === 0) {
    return now;
  }
  return now * 1000;
}

function normalizeStep(step: number): number {
  if (!Number.isInteger(step) || step <= 0) {
    throw new RangeError("Invalid TOTP step");
  }
  return step;
}

function normalizeDigits(digits: number): number {
  if (!Number.isInteger(digits) || digits < 1 || digits > 10) {
    throw new RangeError("Invalid TOTP digits");
  }
  return digits;
}

function counterForTime(now: number, step: number): number {
  return Math.floor(toMilliseconds(now) / 1000 / step);
}

async function hmacSha1(secret: Uint8Array, counter: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    secret,
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"]
  );
  const message = new Uint8Array(8);
  new DataView(message.buffer).setBigUint64(0, BigInt(counter), false);
  const signature = await crypto.subtle.sign("HMAC", key, message);
  return new Uint8Array(signature);
}

/** 按时间步直接计算验证码（内部使用，避免重复换算时间）。 */
async function codeForCounter(secret: Uint8Array, counter: number, digits: number): Promise<string> {
  const digest = await hmacSha1(secret, counter);
  const offset = (digest[digest.length - 1] ?? 0) & 0x0f;
  const binary =
    (((digest[offset] ?? 0) & 0x7f) << 24) |
    (((digest[offset + 1] ?? 0) & 0xff) << 16) |
    (((digest[offset + 2] ?? 0) & 0xff) << 8) |
    ((digest[offset + 3] ?? 0) & 0xff);
  return String(binary % 10 ** digits).padStart(digits, "0");
}

/**
 * 生成 TOTP 验证码。
 *
 * @param now 当前时间（毫秒或秒；默认 `Date.now()`）
 * @param step 时间步长（秒），默认 30
 * @param digits 验证码位数，默认 6
 */
export async function generateTotp(
  secret: string,
  now: number = Date.now(),
  step: number = DEFAULT_STEP_SECONDS,
  digits: number = DEFAULT_DIGITS
): Promise<string> {
  const bytes = base32Decode(secret);
  const counter = counterForTime(now, normalizeStep(step));
  return await codeForCounter(bytes, counter, normalizeDigits(digits));
}

function normalizeCode(code: string, digits: number): string | null {
  const compact = code.trim().replace(/\s+/gu, "");
  if (!/^\d+$/u.test(compact) || compact.length !== digits) {
    return null;
  }
  return compact;
}

/**
 * 校验 TOTP，允许前后各 1 个时间步的时钟漂移。
 *
 * `lastUsed` 为上次成功使用的时间步；只有严格更大的时间步才算通过，
 * 从而拒绝同一验证码的重放。
 */
export async function verifyTotp(
  secret: string,
  code: string,
  lastUsed = 0,
  now: number = Date.now(),
  step: number = DEFAULT_STEP_SECONDS,
  digits: number = DEFAULT_DIGITS,
  window: number = DEFAULT_WINDOW
): Promise<TotpVerification> {
  const normalizedDigits = normalizeDigits(digits);
  const normalized = normalizeCode(code, normalizedDigits);
  if (normalized === null) {
    return { valid: false, step: 0 };
  }

  const bytes = base32Decode(secret);
  const counter = counterForTime(now, normalizeStep(step));
  const provided = encoder.encode(normalized);

  let matchedStep: number | null = null;
  for (let offset = -window; offset <= window; offset += 1) {
    const candidateStep = counter + offset;
    if (candidateStep < 0) {
      continue;
    }
    const candidate = encoder.encode(await codeForCounter(bytes, candidateStep, normalizedDigits));
    if (constantTimeEqual(provided, candidate)) {
      matchedStep = candidateStep;
      break;
    }
  }

  if (matchedStep === null) {
    return { valid: false, step: 0 };
  }
  return { valid: matchedStep > lastUsed, step: matchedStep };
}
