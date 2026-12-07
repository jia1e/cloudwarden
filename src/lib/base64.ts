const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

/** UTF-8 字节转标准 Base64（带填充）。 */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/** 标准 Base64 转字节。 */
export function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/** Base64URL（无填充）编码。 */
export function toBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/u, "");
}

/** Base64URL（无填充）解码。 */
export function fromBase64Url(value: string): Uint8Array {
  let base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  while (base64.length % 4 !== 0) {
    base64 += "=";
  }
  return base64ToBytes(base64);
}

/** UTF-8 字符串转 Base64URL。 */
export function utf8ToBase64Url(value: string): string {
  return toBase64Url(textEncoder.encode(value));
}

/** Base64URL 转 UTF-8 字符串。 */
export function base64UrlToUtf8(value: string): string {
  return textDecoder.decode(fromBase64Url(value));
}
