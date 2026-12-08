import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { postJson } from "./helpers/http";
import { computeClientHash } from "./helpers/users";

const KDF = { kdfType: 0, iterations: 100_000, memory: null, parallelism: null };

async function sendVerification(email: string, name: string): Promise<string> {
  const res = await postJson(
    "/identity/accounts/register/send-verification-email",
    { email, name },
    { Accept: "application/json" }
  );
  expect(res.status).toBe(200);
  const token = await res.json();
  expect(typeof token).toBe("string");
  return token as string;
}

describe("registration verification flow (iOS 2026.11+)", () => {
  it("returns a token, verifies it, and finishes registration", async () => {
    const email = "ios-flow@example.com";
    const token = await sendVerification(email, "iOS User");
    const hash = await computeClientHash(email, "password123", 100_000);

    const clicked = await postJson("/identity/accounts/register/verification-email-clicked", {
      email,
      emailVerificationToken: token,
    });
    expect(clicked.status).toBe(200);

    const res = await postJson("/identity/accounts/register/finish", {
      email,
      name: "iOS User",
      emailVerificationToken: token,
      masterPasswordAuthentication: { hash, salt: email, kdf: KDF },
      masterPasswordUnlock: { key: "ios-key", salt: email, kdf: KDF },
    });
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ object: "register" });

    const row = await env.DB.prepare(
      "SELECT name, key, private_key, public_key, verified_at FROM users WHERE email = ?"
    )
      .bind(email)
      .first<Record<string, unknown>>();
    expect(row?.name).toBe("iOS User");
    expect(row?.key).toBe("ios-key");
    expect(row?.verified_at).not.toBeNull();
  });

  it("rejects an invalid verification token", async () => {
    const res = await postJson("/identity/accounts/register/finish", {
      email: "ios-bad@example.com",
      emailVerificationToken: "not-a-token",
      masterPasswordAuthentication: {
        hash: await computeClientHash("ios-bad@example.com", "password123", 100_000),
        salt: "ios-bad@example.com",
        kdf: KDF,
      },
      masterPasswordUnlock: { key: "k", salt: "ios-bad@example.com", kdf: KDF },
    });
    expect(res.status).toBe(400);
  });

  it("accepts iOS masterPasswordAuthenticationHash alias", async () => {
    const email = "ios-alias@example.com";
    const token = await sendVerification(email, "iOS Alias");
    const hash = await computeClientHash(email, "password123", 100_000);
    const res = await postJson("/identity/accounts/register/finish", {
      email,
      emailVerificationToken: token,
      masterPasswordAuthentication: {
        masterPasswordAuthenticationHash: hash,
        salt: email,
        kdf: KDF,
      },
      masterPasswordUnlock: { masterKeyWrappedUserKey: "ios-alias-key", salt: email, kdf: KDF },
    });
    expect(res.status).toBe(200);
    const row = await env.DB.prepare("SELECT key FROM users WHERE email = ?")
      .bind(email)
      .first<{ key: string }>();
    expect(row?.key).toBe("ios-alias-key");
  });

  it("accepts iOS userAsymmetricKeys and userSymmetricKey aliases", async () => {
    const email = "ios-asymmetric@example.com";
    const token = await sendVerification(email, "iOS Asymmetric");
    const hash = await computeClientHash(email, "password123", 100_000);
    const res = await postJson("/identity/accounts/register/finish", {
      email,
      emailVerificationToken: token,
      userAsymmetricKeys: { publicKey: "ios-public", encryptedPrivateKey: "ios-private" },
      masterPasswordAuthentication: {
        masterPasswordAuthenticationHash: hash,
        salt: email,
        kdf: KDF,
      },
      masterPasswordUnlock: { masterKeyWrappedUserKey: "ios-key", salt: email, kdf: KDF },
    });
    expect(res.status).toBe(200);
    const row = await env.DB.prepare(
      "SELECT key, private_key, public_key FROM users WHERE email = ?"
    )
      .bind(email)
      .first<Record<string, unknown>>();
    expect(row).toMatchObject({ key: "ios-key", private_key: "ios-private", public_key: "ios-public" });
  });

  it("requires an email verification token", async () => {
    const email = "no-verification-token@example.com";
    const hash = await computeClientHash(email, "password123", 100_000);
    const res = await postJson("/identity/accounts/register/finish", {
      email,
      name: "No Token",
      masterPasswordAuthentication: { hash, salt: email, kdf: KDF },
      masterPasswordUnlock: { key: "no-token-key", salt: email, kdf: KDF },
    });
    expect(res.status).toBe(400);
  });
});
