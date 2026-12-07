#!/usr/bin/env node
/**
 * 生成当前时间的 TOTP（SHA-1 / 6 位 / 30 秒），用于 CLI 2FA E2E。
 *
 * 用法：node scripts/e2e/totp.mjs <BASE32_SECRET> [unix_seconds]
 */
import { createHmac } from "node:crypto";
import { fileURLToPath } from "node:url";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Decode(input) {
  const cleaned = input.toUpperCase().replace(/=+$/u, "").replace(/\s+/gu, "");
  let bits = 0;
  let value = 0;
  const output = [];
  for (const char of cleaned) {
    const index = ALPHABET.indexOf(char);
    if (index === -1) {
      throw new Error(`无效的 Base32 字符: ${char}`);
    }
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      output.push((value >>> bits) & 0xff);
    }
  }
  return Buffer.from(output);
}

export function generateTotp(secret, timestampSeconds = Math.floor(Date.now() / 1000), step = 30, digits = 6) {
  const counter = Math.floor(timestampSeconds / step);
  const buffer = Buffer.alloc(8);
  buffer.writeUInt32BE(Math.floor(counter / 2 ** 32), 0);
  buffer.writeUInt32BE(counter >>> 0, 4);
  const digest = createHmac("sha1", base32Decode(secret)).update(buffer).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const code =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);
  return String(code % 10 ** digits).padStart(digits, "0");
}

const isMain =
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const [secret, timestamp] = process.argv.slice(2);
  if (secret) {
    console.log(generateTotp(secret, timestamp ? Number.parseInt(timestamp, 10) : undefined));
  }
}
