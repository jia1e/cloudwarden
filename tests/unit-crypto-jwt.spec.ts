import { describe, expect, it } from "vitest";
import { fromBase64Url, utf8ToBase64Url } from "../src/lib/base64";
import {
  constantTimeEqual,
  hashPasswordForStorage,
  randomToken,
  verifyPasswordHash,
} from "../src/lib/crypto";
import { signAccessToken, verifyAccessToken } from "../src/lib/jwt";

describe("lib/base64", () => {
  it("round-trips UTF-8 through base64url", () => {
    const value = "Cloudwarden 测试 ✓";
    expect(fromBase64Url(utf8ToBase64Url(value))).toEqual(new TextEncoder().encode(value));
  });
});

describe("lib/crypto", () => {
  it("stores an HMAC of the client hash and verifies in constant time", async () => {
    const clientHash = "client-hash-value";
    const stored = await hashPasswordForStorage(clientHash, "pepper");

    expect(stored).not.toBe(clientHash);
    await expect(verifyPasswordHash(clientHash, stored, "pepper")).resolves.toBe(true);
    await expect(verifyPasswordHash("other", stored, "pepper")).resolves.toBe(false);
    await expect(verifyPasswordHash(clientHash, stored, "other-pepper")).resolves.toBe(false);
  });

  it("compares equal-length byte arrays safely", () => {
    expect(constantTimeEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 3]))).toBe(true);
    expect(constantTimeEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 4]))).toBe(false);
    expect(constantTimeEqual(new Uint8Array([1]), new Uint8Array([1, 2]))).toBe(false);
  });

  it("generates unique URL-safe tokens", () => {
    const a = randomToken(32);
    const b = randomToken(32);
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[A-Za-z0-9_-]+$/u);
    expect(fromBase64Url(a).length).toBe(32);
  });
});

describe("lib/jwt", () => {
  const secret = "test-secret";

  function claims(overrides: Record<string, unknown> = {}) {
    return {
      sub: "user-1",
      iat: 1_000,
      nbf: 1_000,
      exp: 2_000,
      client_id: "cli",
      device: "device-1",
      sstamp: "stamp",
      name: "Test",
      email: "test@example.com",
      email_verified: true,
      premium: true,
      scope: "api offline_access",
      amr: ["Application"],
      ...overrides,
    };
  }

  it("signs and verifies claims", async () => {
    const token = await signAccessToken(claims(), secret);
    const verified = await verifyAccessToken(token, secret, 1_500);

    expect(verified).toMatchObject({
      sub: "user-1",
      client_id: "cli",
      device: "device-1",
      sstamp: "stamp",
      iss: "cloudwarden|login",
    });
  });

  it("rejects expired tokens", async () => {
    const token = await signAccessToken(claims(), secret);
    await expect(verifyAccessToken(token, secret, 3_000)).resolves.toBeNull();
  });

  it("rejects tampered or wrongly signed tokens", async () => {
    const token = await signAccessToken(claims(), secret);
    await expect(verifyAccessToken(`${token}x`, secret, 1_500)).resolves.toBeNull();
    await expect(verifyAccessToken(token, "other-secret", 1_500)).resolves.toBeNull();
  });
});
