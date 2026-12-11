/**
 * Bitwarden 兼容的最小客户端加密实现。
 * 所有密钥材料只存在于浏览器内存/加密后的服务端字段中。
 */

export type Kdf = {
  kdfType: 0 | 1;
  iterations: number;
  memory: number | null;
  parallelism: number | null;
};

export type RegistrationKeys = {
  masterPasswordHash: string;
  key: string;
  privateKey: string;
  publicKey: string;
};

const encoder = new TextEncoder();

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const length = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

async function pbkdf2(password: Uint8Array, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", password as BufferSource, "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations },
    key,
    256
  );
  return new Uint8Array(bits);
}

async function argon2id(password: string, salt: string, kdf: Kdf): Promise<Uint8Array> {
  const { argon2id } = await import("hash-wasm");
  return await argon2id({
    password,
    salt,
    parallelism: kdf.parallelism ?? 4,
    iterations: kdf.iterations,
    memorySize: kdf.memory ?? 65_536,
    hashLength: 32,
    outputType: "binary",
  });
}

/** masterKey：Bitwarden 的 KDF 输出。 */
export async function deriveMasterKey(
  email: string,
  password: string,
  kdf: Kdf
): Promise<Uint8Array> {
  const salt = email.trim().toLowerCase();
  if (kdf.kdfType === 1) return await argon2id(password, salt, kdf);
  return await pbkdf2(encoder.encode(password), encoder.encode(salt), kdf.iterations);
}

/** masterPasswordHash：服务端存储的认证哈希。 */
export async function deriveMasterPasswordHash(
  email: string,
  password: string,
  kdf: Kdf
): Promise<string> {
  const masterKey = await deriveMasterKey(email, password, kdf);
  return bytesToBase64(await pbkdf2(masterKey, encoder.encode(password), 1));
}

/** RFC 5869 HKDF-Expand；Bitwarden 的 stretchKey 使用纯 Expand，不做 Extract。 */
async function hkdfExpandSha256(prk: Uint8Array, info: string, length: number): Promise<Uint8Array> {
  if (prk.length < 32) throw new Error("HKDF PRK is too short");
  const hmacKey = await crypto.subtle.importKey(
    "raw",
    prk as BufferSource,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const infoBytes = encoder.encode(info);
  const blocks = Math.ceil(length / 32);
  const okm = new Uint8Array(blocks * 32);
  let previous = new Uint8Array(0);
  for (let index = 0; index < blocks; index += 1) {
    const input = concat(previous, infoBytes, new Uint8Array([index + 1]));
    const block = new Uint8Array(await crypto.subtle.sign("HMAC", hmacKey, input as BufferSource));
    okm.set(block, index * 32);
    previous = block;
  }
  return okm.slice(0, length);
}

/** Bitwarden stretchedMasterKey：enc = HKDF-Expand(masterKey, "enc"), mac = HKDF-Expand(masterKey, "mac")。 */
export async function deriveStretchedMasterKey(masterKey: Uint8Array): Promise<Uint8Array> {
  const encKey = await hkdfExpandSha256(masterKey, "enc", 32);
  const macKey = await hkdfExpandSha256(masterKey, "mac", 32);
  return concat(encKey, macKey);
}

/** 旧版 Console 注册的账户使用一次性 64 字节 HKDF 派生；仅用于兼容读取。 */
async function deriveLegacyStretchedMasterKey(masterKey: Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", masterKey as BufferSource, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: encoder.encode("enc") },
    key,
    512
  );
  return new Uint8Array(bits);
}

/** EncString 类型 2：AES-256-CBC + HMAC-SHA256。 */
export async function encryptString(plaintext: Uint8Array, key: Uint8Array): Promise<string> {
  if (key.length !== 64) throw new Error("Encryption key must be 64 bytes");
  const encKey = key.slice(0, 32);
  const macKey = key.slice(32);
  const iv = crypto.getRandomValues(new Uint8Array(16));
  const aesKey = await crypto.subtle.importKey("raw", encKey as BufferSource, "AES-CBC", false, ["encrypt"]);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-CBC", iv: iv as BufferSource }, aesKey, plaintext as BufferSource)
  );
  const hmacKey = await crypto.subtle.importKey(
    "raw",
    macKey as BufferSource,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", hmacKey, concat(iv, ciphertext) as BufferSource));
  return `2.${bytesToBase64(iv)}|${bytesToBase64(ciphertext)}|${bytesToBase64(mac)}`;
}

export async function decryptString(value: string, key: Uint8Array): Promise<Uint8Array> {
  if (!value.startsWith("2.")) throw new Error("Unsupported encrypted string");
  const [ivB64, ctB64, macB64] = value.slice(2).split("|");
  if (!ivB64 || !ctB64 || !macB64) throw new Error("Invalid encrypted string");
  const iv = base64ToBytes(ivB64);
  const ciphertext = base64ToBytes(ctB64);
  const mac = base64ToBytes(macB64);
  const hmacKey = await crypto.subtle.importKey(
    "raw",
    key.slice(32),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"]
  );
  const valid = await crypto.subtle.verify("HMAC", hmacKey, mac as BufferSource, concat(iv, ciphertext) as BufferSource);
  if (!valid) throw new Error("Encrypted string MAC verification failed");
  const aesKey = await crypto.subtle.importKey(
    "raw",
    key.slice(0, 32) as BufferSource,
    "AES-CBC",
    false,
    ["decrypt"]
  );
  return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-CBC", iv: iv as BufferSource }, aesKey, ciphertext as BufferSource));
}

export async function encryptUserKey(userKey: Uint8Array, masterKey: Uint8Array): Promise<string> {
  return await encryptString(userKey, await deriveStretchedMasterKey(masterKey));
}

export async function decryptUserKey(
  encryptedUserKey: string,
  password: string,
  email: string,
  kdf: Kdf
): Promise<Uint8Array> {
  const masterKey = await deriveMasterKey(email, password, kdf);
  try {
    return await decryptString(encryptedUserKey, await deriveStretchedMasterKey(masterKey));
  } catch (modernError) {
    // 兼容 2026-12 之前 Console 注册时使用的一次性 HKDF 派生。
    try {
      return await decryptString(encryptedUserKey, await deriveLegacyStretchedMasterKey(masterKey));
    } catch {
      throw modernError instanceof Error ? modernError : new Error("Encrypted string MAC verification failed");
    }
  }
}

/** 注册时生成 user key、RSA keypair，并按 Bitwarden 兼容格式加密。 */
export async function generateRegistrationKeys(
  email: string,
  password: string,
  kdf: Kdf
): Promise<RegistrationKeys> {
  const masterKey = await deriveMasterKey(email, password, kdf);
  const masterPasswordHash = bytesToBase64(
    await pbkdf2(masterKey, encoder.encode(password), 1)
  );
  const userKey = crypto.getRandomValues(new Uint8Array(64));
  const stretchedMasterKey = await deriveStretchedMasterKey(masterKey);
  const key = await encryptString(userKey, stretchedMasterKey);

  const algorithm: RsaHashedKeyGenParams = {
    name: "RSA-OAEP",
    modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]),
    hash: "SHA-256",
  };
  const keyPair = (await crypto.subtle.generateKey(algorithm, true, [
    "encrypt",
    "decrypt",
  ])) as CryptoKeyPair;
  const publicKey = new Uint8Array(await crypto.subtle.exportKey("spki", keyPair.publicKey));
  const privateKey = new Uint8Array(await crypto.subtle.exportKey("pkcs8", keyPair.privateKey));

  return {
    masterPasswordHash,
    key,
    privateKey: await encryptString(privateKey, userKey),
    publicKey: bytesToBase64(publicKey),
  };
}

/**
 * 紧急访问确认：用被授权人的 RSA 公钥加密 grantor 的 user key。
 * 对齐 Bitwarden EncString type 4（RSA-2048 / OAEP-SHA1）。
 */
export async function encryptUserKeyForPublicKey(
  userKey: Uint8Array,
  publicKeyBase64: string
): Promise<string> {
  if (userKey.length !== 64) {
    throw new Error("User key must be 64 bytes");
  }
  const publicKey = await crypto.subtle.importKey(
    "spki",
    base64ToBytes(publicKeyBase64) as BufferSource,
    { name: "RSA-OAEP", hash: "SHA-1" },
    false,
    ["encrypt"]
  );
  const ciphertext = await crypto.subtle.encrypt(
    { name: "RSA-OAEP" },
    publicKey,
    userKey as BufferSource
  );
  return `4.${bytesToBase64(new Uint8Array(ciphertext))}`;
}

/** 修改主密码/KDF 时，用旧主密钥解出 user key，再用新主密钥重新加密。 */
export async function reencryptUserKey(
  encryptedUserKey: string,
  oldPassword: string,
  newPassword: string,
  email: string,
  oldKdf: Kdf,
  newKdf: Kdf
): Promise<string> {
  const userKey = await decryptUserKey(encryptedUserKey, oldPassword, email, oldKdf);
  const newMasterKey = await deriveMasterKey(email, newPassword, newKdf);
  return await encryptUserKey(userKey, newMasterKey);
}

export function bytesToUrlB64(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/gu, "-").replace(/\//gu, "_").replace(/=+$/u, "");
}

export function urlB64ToBytes(value: string): Uint8Array {
  const normalized = value.replace(/-/gu, "+").replace(/_/gu, "/");
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
  return base64ToBytes(padded);
}

/** Send 密钥材料：32 字节。 */
export function createSendMaterial(): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(32));
}

/**
 * 官方客户端的 Send key 派生：
 * HKDF-SHA256(material, salt="bitwarden-send", info="send", 64 bytes)。
 */
export async function deriveSendKey(material: Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", material as BufferSource, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: encoder.encode("bitwarden-send"),
      info: encoder.encode("send"),
    },
    key,
    512
  );
  return new Uint8Array(bits);
}

export async function encryptSendText(material: Uint8Array, plaintext: string): Promise<string> {
  const key = await deriveSendKey(material);
  return await encryptString(encoder.encode(plaintext), key);
}

export async function decryptSendText(material: Uint8Array, encrypted: string): Promise<string> {
  const key = await deriveSendKey(material);
  return new TextDecoder().decode(await decryptString(encrypted, key));
}

/** Send.key 字段：用用户 64 字节 user key 加密 32 字节 material。 */
export async function encryptSendMaterial(material: Uint8Array, userKey: Uint8Array): Promise<string> {
  return await encryptString(material, userKey);
}

export async function decryptSendMaterial(encrypted: string, userKey: Uint8Array): Promise<Uint8Array> {
  return await decryptString(encrypted, userKey);
}
