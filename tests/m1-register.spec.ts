import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { postJson } from "./helpers/http";
import { computeClientHash } from "./helpers/users";
import { registerViaFinish } from "./helpers/register";

const KDF_FIELDS = {
  kdfType: 0,
  kdfIterations: 100_000,
  kdfMemory: null,
  kdfParallelism: null,
};

async function legacyBody(email: string, password = "password123") {
  return {
    email,
    name: "Test User",
    masterPasswordHash: await computeClientHash(email, password, 100_000),
    masterPasswordHint: null,
    key: "encrypted-user-key",
    privateKey: "encrypted-private-key",
    publicKey: "public-key",
    ...KDF_FIELDS,
  };
}

describe("POST /accounts/register", () => {
  it("registers a legacy-format user and stores an HMAC instead of the client hash", async () => {
    const email = "register-legacy@example.com";
    const body = await legacyBody(email);
    const res = await registerViaFinish(body);

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      object: "register",
      captchaBypassToken: "",
    });

    const row = await env.DB.prepare(
      "SELECT password_hash, key, private_key, public_key, client_kdf_iter FROM users WHERE email = ?"
    )
      .bind(email)
      .first<Record<string, unknown>>();

    expect(row).not.toBeNull();
    expect(row?.password_hash).not.toBe(body.masterPasswordHash);
    expect(String(row?.password_hash)).toMatch(/^[0-9a-f]{64}$/u);
    expect(row?.key).toBe("encrypted-user-key");
    expect(row?.private_key).toBe("encrypted-private-key");
    expect(row?.public_key).toBe("public-key");
    expect(row?.client_kdf_iter).toBe(100_000);
  });

  it("registers a current-format payload with nested KDF and account keys", async () => {
    const email = "register-current@example.com";
    const hash = await computeClientHash(email, "password123", 100_000);
    const kdf = { kdfType: 0, iterations: 100_000, memory: null, parallelism: null };

    const res = await registerViaFinish({
      email,
      name: "Current User",
      masterPasswordAuthentication: { hash, salt: email, kdf },
      masterPasswordUnlock: { key: "nested-key", salt: email, kdf },
      accountKeys: {
        userKeyEncryptedAccountPrivateKey: "nested-private",
        accountPublicKey: "nested-public",
      },
    });

    expect(res.status).toBe(200);

    const row = await env.DB.prepare(
      "SELECT key, private_key, public_key, name FROM users WHERE email = ?"
    )
      .bind(email)
      .first<Record<string, unknown>>();
    expect(row?.key).toBe("nested-key");
    expect(row?.private_key).toBe("nested-private");
    expect(row?.public_key).toBe("nested-public");
    expect(row?.name).toBe("Current User");
  });

  it("allows registration without a password hint (regression)", async () => {
    const email = "register-nohint@example.com";
    const body = await legacyBody(email);
    delete (body as Record<string, unknown>).masterPasswordHint;

    const res = await registerViaFinish(body);
    expect(res.status).toBe(200);
  });

  it("rejects duplicate emails with 400", async () => {
    const email = "register-dup@example.com";
    expect((await registerViaFinish(await legacyBody(email))).status).toBe(200);

    const second = await registerViaFinish(await legacyBody(email));
    expect(second.status).toBe(400);
    await expect(second.json()).resolves.toEqual(expect.objectContaining({ message: "Registration not allowed or user already exists" }));
  });

  it("rejects a mismatched salt in the current format", async () => {
    const email = "register-salt@example.com";
    const kdf = { kdfType: 0, iterations: 100_000, memory: null, parallelism: null };

    const res = await registerViaFinish({
      email,
      masterPasswordAuthentication: {
        hash: await computeClientHash(email, "password123", 100_000),
        salt: "other@example.com",
        kdf,
      },
      masterPasswordUnlock: { key: "k", salt: email, kdf },
    });

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({ message: "Invalid salt" });
  });

  it("rejects out-of-range KDF parameters", async () => {
    const email = "register-kdf@example.com";
    const body = {
      ...(await legacyBody(email)),
      kdfIterations: 1,
    };

    const res = await registerViaFinish(body);
    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({ message: "Invalid KDF iterations" });
  });

  it("rejects a name longer than 50 characters", async () => {
    const email = "register-name@example.com";
    const body = { ...(await legacyBody(email)), name: "x".repeat(51) };

    const res = await registerViaFinish(body);
    expect(res.status).toBe(400);
  });

  it("removes the non-Vaultwarden registration aliases", async () => {
    const email = "register-alias@example.com";
    const body = await legacyBody(email);
    expect((await postJson("/identity/accounts/register", body)).status).toBe(404);
    expect((await postJson("/api/accounts/register", body)).status).toBe(404);
  });
});
