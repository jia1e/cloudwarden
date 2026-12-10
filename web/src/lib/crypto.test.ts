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


  it("decrypts a user key encrypted with Bitwarden's HKDF-Expand stretching", async () => {
    // 由独立 Node crypto 实现生成：PBKDF2 + HKDF-Expand("enc"/"mac") + AES-CBC + HMAC。
    const encrypted =
      "2.MDEyMzQ1Njc4OWFiY2RlZg==|Y7ML1d9szh9ShZTSC67FAvZW5vXoKpCeLt4aNJnDnKKF23fdVfGNpE/lm4hQRmu1/gCD+dxXGIOBfRkw/uW7mOsgSfUaudcLyWusTbWBWW8=|XHrKkZTgovzY1Yq3+mHw93nGy1iD3KSH5S79RpL7h8E=";
    const userKey = await decryptUserKey(encrypted, "correct horse", "user@example.com", KDF);
    expect(Array.from(userKey)).toEqual(Array.from({ length: 64 }, (_, index) => index));
  });

  it("still decrypts keys created by the legacy console stretching", async () => {
    const encrypted =
      "2.ZmVkY2JhOTg3NjU0MzIxMA==|TXFS0ngQF6aEsX6gmNrymMOZ1yV9HVkvdQsPh+VFBiVbeHDkr5DWg/JEIzhZbaInBLsSFntZolG724KA3boqRgEORFxgopZ3zFR7b33+I+A=|6/C0iF2iZhHuQ4F4Jrcgcbc7tZ73BPzk9tu8eTIpSAQ=";
    const userKey = await decryptUserKey(encrypted, "correct horse", "user@example.com", KDF);
    expect(Array.from(userKey)).toEqual(Array.from({ length: 64 }, (_, index) => index));
  });
});
