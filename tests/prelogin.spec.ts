import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

async function postPrelogin(body: unknown): Promise<Response> {
  return SELF.fetch("https://cloudwarden.test/identity/accounts/prelogin", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /identity/accounts/prelogin", () => {
  it("returns default KDF parameters for unknown emails", async () => {
    const res = await postPrelogin({ email: "nobody@example.com" });

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      Kdf: 0,
      KdfIterations: 600_000,
      KdfMemory: null,
      KdfParallelism: null,
      Object: "prelogin",
    });
  });

  it("returns the stored KDF parameters for a known user", async () => {
    await env.DB.prepare(
      `INSERT INTO users (uuid, email, password_hash, client_kdf_type, client_kdf_iter, client_kdf_memory, client_kdf_parallelism)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
      .bind("user-1", "user@example.com", "hash", 1, 3, 65_536, 4)
      .run();

    const res = await postPrelogin({ email: "USER@example.com" });

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      Kdf: 1,
      KdfIterations: 3,
      KdfMemory: 65_536,
      KdfParallelism: 4,
      Object: "prelogin",
    });
  });

  it("rejects a request without an email", async () => {
    const res = await postPrelogin({ email: "   " });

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
