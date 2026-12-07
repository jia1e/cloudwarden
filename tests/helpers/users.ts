import { env } from "cloudflare:test";
import { bytesToBase64, base64ToBytes } from "../../src/lib/base64";
import { hashPasswordForStorage } from "../../src/lib/crypto";
import { insertUser, normalizeEmail } from "../../src/services/users";
import type { UserRecord } from "../../src/types";

async function pbkdf2(
  password: Uint8Array,
  salt: Uint8Array,
  iterations: number
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", password, { name: "PBKDF2" }, false, [
    "deriveBits",
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
    key,
    256
  );
  return new Uint8Array(bits);
}

/**
 * 按官方客户端算法计算 masterPasswordHash：
 * masterKey = PBKDF2(password, email 小写, iterations)
 * hash      = Base64(PBKDF2(masterKey, password, 1))
 *
 * 默认使用 100k 迭代以加快测试；CLI E2E 使用 600k。
 */
export async function computeClientHash(
  email: string,
  password: string,
  iterations = 100_000
): Promise<string> {
  const encoder = new TextEncoder();
  const masterKey = await pbkdf2(
    encoder.encode(password),
    encoder.encode(normalizeEmail(email)),
    iterations
  );
  const authHash = await pbkdf2(masterKey, encoder.encode(password), 1);
  return bytesToBase64(authHash);
}

export interface TestUserOptions {
  email: string;
  password?: string;
  iterations?: number;
  /** 直接在 DB 中存为 colored 客户端的哈希（用于 Argon2 用户测试）。 */
  clientHash?: string;
  key?: string | null;
  privateKey?: string | null;
  publicKey?: string | null;
  name?: string;
}

export interface TestUser {
  user: UserRecord;
  clientHash: string;
  plainPassword: string;
}

export async function createTestUser(options: TestUserOptions): Promise<TestUser> {
  const plainPassword = options.password ?? "password123";
  const iterations = options.iterations ?? 100_000;
  const clientHash =
    options.clientHash ?? (await computeClientHash(options.email, plainPassword, iterations));
  const passwordHash = await hashPasswordForStorage(clientHash, env.PASSWORD_PEPPER);

  const user = await insertUser(env.DB, {
    email: options.email,
    name: options.name ?? "Test User",
    passwordHash,
    passwordHint: null,
    key: options.key === undefined ? "encrypted-user-key" : (options.key ?? ""),
    privateKey: options.privateKey === undefined ? "encrypted-private-key" : options.privateKey,
    publicKey: options.publicKey === undefined ? "public-key" : options.publicKey,
    kdfType: 0,
    kdfIterations: iterations,
    kdfMemory: null,
    kdfParallelism: null,
  });

  return { user, clientHash, plainPassword };
}

export function decodeTestBase64(value: string): Uint8Array {
  return base64ToBytes(value);
}
