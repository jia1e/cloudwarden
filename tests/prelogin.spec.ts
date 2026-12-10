import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { postJson } from "./helpers/http";
import { createTestUser } from "./helpers/users";

describe("POST /identity/accounts/prelogin", () => {
  it("returns deterministic lowercase KDF parameters for unknown emails", async () => {
    const body = { email: "nobody@example.com" };
    const first = await postJson("/identity/accounts/prelogin", body);
    const second = await postJson("/identity/accounts/prelogin", body);

    expect(first.status).toBe(200);
    const payload = (await first.json()) as Record<string, unknown>;
    const repeated = (await second.json()) as Record<string, unknown>;
    expect(payload).toEqual(repeated);
    expect(Object.keys(payload).sort()).toEqual([
      "kdf",
      "kdfIterations",
      "kdfMemory",
      "kdfParallelism",
      "kdfSettings",
      "salt",
    ]);
    expect(payload.salt).toBe("nobody@example.com");
    expect(payload.kdfSettings).toMatchObject({
      kdfType: payload.kdf,
      iterations: payload.kdfIterations,
      memory: payload.kdfMemory,
      parallelism: payload.kdfParallelism,
    });
  });

  it("returns the stored KDF parameters for a known user", async () => {
    const { user } = await createTestUser({ email: "kdf@example.com" });
    await env.DB.prepare(
      `UPDATE users SET client_kdf_type = 1, client_kdf_iter = 3,
         client_kdf_memory = 65536, client_kdf_parallelism = 4 WHERE uuid = ?`
    )
      .bind(user.uuid)
      .run();

    const res = await postJson("/identity/accounts/prelogin", {
      email: "KDF@example.com",
    });

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({
      kdf: 1,
      kdfIterations: 3,
      kdfMemory: 65_536,
      kdfParallelism: 4,
      salt: "kdf@example.com",
    });
  });

  it("is also exposed at /api/accounts/prelogin", async () => {
    const res = await postJson("/api/accounts/prelogin", { email: "api-prelogin@example.com" });
    expect(res.status).toBe(200);
    const payload = await res.json();
    expect(payload).toHaveProperty("kdf");
    expect(payload).toMatchObject({ salt: "api-prelogin@example.com" });
  });

  it("is also exposed at /identity/accounts/prelogin/password", async () => {
    const res = await postJson("/identity/accounts/prelogin/password", {
      email: "sdk-prelogin@example.com",
    });
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toHaveProperty("kdf");
  });

  it("rejects a request without an email", async () => {
    const res = await postJson("/identity/accounts/prelogin", { email: "   " });

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({ message: "Invalid request" });
  });

  it("rejects malformed JSON with a 400 instead of a 500", async () => {
    const res = await SELF.fetch("https://cloudwarden.test/identity/accounts/prelogin", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{",
    });

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({ message: "Invalid JSON body" });
  });
});
