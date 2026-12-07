import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { postJson } from "./helpers/http";
import { createTestUser } from "./helpers/users";

describe("POST /identity/accounts/prelogin", () => {
  it("returns default KDF parameters for unknown emails", async () => {
    const res = await postJson("/identity/accounts/prelogin", {
      email: "nobody@example.com",
    });

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({
      Kdf: 0,
      KdfIterations: 600_000,
      KdfMemory: null,
      KdfParallelism: null,
      kdf: 0,
      kdfIterations: 600_000,
      kdfMemory: null,
      kdfParallelism: null,
      kdfSettings: {
        kdfType: 0,
        iterations: 600_000,
        memory: null,
        parallelism: null,
      },
      salt: null,
      Object: "prelogin",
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
      Kdf: 1,
      KdfIterations: 3,
      KdfMemory: 65_536,
      KdfParallelism: 4,
      kdf: 1,
      kdfIterations: 3,
      kdfMemory: 65_536,
      kdfParallelism: 4,
    });
  });

  it("rejects a request without an email", async () => {
    const res = await postJson("/identity/accounts/prelogin", { email: "   " });

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({ error: "Invalid request" });
  });

  it("rejects malformed JSON with a 400 instead of a 500", async () => {
    const res = await SELF.fetch("https://cloudwarden.test/identity/accounts/prelogin", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{",
    });

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({ error: "Invalid JSON body" });
  });
});
