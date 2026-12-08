import { describe, expect, it } from "vitest";
import {
  decryptString,
  decryptUserKey,
  deriveMasterPasswordHash,
  encryptString,
  generateRegistrationKeys,
} from "./crypto";

const KDF = { kdfType: 0 as const, iterations: 100_000, memory: null, parallelism: null };

describe("Bitwarden compatible crypto", () => {
  it("encrypts and decrypts EncString type 2", async () => {
    const key = crypto.getRandomValues(new Uint8Array(64));
    const plain = new TextEncoder().encode("cloudwarden secret");
    const encrypted = await encryptString(plain, key);
    expect(encrypted).toMatch(/^2\.[^|]+\|[^|]+\|[^|]+$/u);
    expect(Array.from(await decryptString(encrypted, key))).toEqual(Array.from(plain));
  });

  it("creates a registration payload that can be unlocked with the same password", async () => {
    const keys = await generateRegistrationKeys("User@Example.com", "correct horse", KDF);
    expect(keys.masterPasswordHash).toBe(
      await deriveMasterPasswordHash("user@example.com", "correct horse", KDF)
    );
    expect(Array.from(await decryptUserKey(keys.key, "correct horse", "user@example.com", KDF))).toHaveLength(64);
  });
});
