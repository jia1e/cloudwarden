// 浏览器/Node 端生成 Bitwarden 兼容账户材料，用于 E2E 注册。
//
// 仅用于本地测试：生成 PBKDF2 主密钥、masterPasswordHash、
// master-key 加密的 user key、user-key 加密的 RSA 私钥。
//
// 算法与官方客户端一致（CLI 2025.10.0 实测）：
//   masterKey  = PBKDF2-SHA256(password, email, iterations)
//   authHash   = Base64(PBKDF2-SHA256(masterKey, password, 1))
//   stretchKey = HKDF-SHA256(masterKey, info="enc") || HKDF-SHA256(masterKey, info="mac")
//   EncString  = "2.<iv>|<ciphertext>|<mac>"（AES-256-CBC + HMAC-SHA256）

import {
  createCipheriv,
  createHmac,
  generateKeyPairSync,
  randomBytes,
  webcrypto,
} from "node:crypto";

const encoder = new TextEncoder();
const { subtle } = webcrypto;

export async function deriveMasterKey(password, email, iterations = 600_000) {
  const key = await subtle.importKey(
    "raw",
    encoder.encode(password),
    { name: "PBKDF2" },
    false,
    ["deriveBits"]
  );
  const bits = await subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: encoder.encode(email.trim().toLowerCase()),
      iterations,
      hash: "SHA-256",
    },
    key,
    256
  );
  return Buffer.from(bits);
}

export async function deriveAuthHash(password, masterKey) {
  const key = await subtle.importKey("raw", masterKey, { name: "PBKDF2" }, false, [
    "deriveBits",
  ]);
  const bits = await subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: encoder.encode(password),
      iterations: 1,
      hash: "SHA-256",
    },
    key,
    256
  );
  return Buffer.from(bits).toString("base64");
}

// Bitwarden 的 stretchKey 使用 HKDF-Expand（不做 extract），单块输出 32 字节：
// T(1) = HMAC-SHA256(PRK, info || 0x01)
function hkdfExpandOneBlock(prk, info) {
  return createHmac("sha256", prk)
    .update(Buffer.concat([Buffer.from(info, "utf8"), Buffer.from([0x01])]))
    .digest();
}

export async function stretchMasterKey(masterKey) {
  const encKey = hkdfExpandOneBlock(masterKey, "enc");
  const macKey = hkdfExpandOneBlock(masterKey, "mac");
  return Buffer.concat([encKey, macKey]);
}

export function encryptType2(plaintext, key64) {
  const iv = randomBytes(16);
  const aesKey = key64.subarray(0, 32);
  const macKey = key64.subarray(32, 64);
  const cipher = createCipheriv("aes-256-cbc", aesKey, iv);
  const ciphertext = Buffer.concat([cipher.update(Buffer.from(plaintext)), cipher.final()]);
  const mac = createHmac("sha256", macKey)
    .update(Buffer.concat([iv, ciphertext]))
    .digest();
  return `2.${iv.toString("base64")}|${ciphertext.toString("base64")}|${mac.toString("base64")}`;
}

/**
 * 生成注册所需的账户材料。
 */
export async function createAccount(email, password, iterations = 600_000) {
  const masterKey = await deriveMasterKey(password, email, iterations);
  const masterPasswordHash = await deriveAuthHash(password, masterKey);
  const stretchedMasterKey = await stretchMasterKey(masterKey);

  // 64 字节用户密钥：前 32 字节 AES，后 32 字节 HMAC。
  const userKey = randomBytes(64);
  const encryptedUserKey = encryptType2(userKey, stretchedMasterKey);

  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicExponent: 0x10001,
  });
  const privateKeyDer = privateKey.export({ type: "pkcs8", format: "der" });
  const publicKeyDer = publicKey.export({ type: "spki", format: "der" });

  return {
    email: email.trim().toLowerCase(),
    name: email.split("@")[0] ?? "E2E User",
    masterPasswordHash,
    masterPasswordHint: null,
    key: encryptedUserKey,
    privateKey: encryptType2(privateKeyDer, userKey),
    publicKey: publicKeyDer.toString("base64"),
    kdfType: 0,
    kdfIterations: iterations,
    kdfMemory: null,
    kdfParallelism: null,
  };
}
