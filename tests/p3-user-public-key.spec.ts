import { describe, expect, it } from "vitest";
import { get, login, readTokenPayload } from "./helpers/http";
import { createTestUser } from "./helpers/users";

async function tokenFor(account: Awaited<ReturnType<typeof createTestUser>>): Promise<string> {
  const res = await login(account.user.email, account.clientHash, {
    deviceIdentifier: `public-key-${crypto.randomUUID()}`,
  });
  expect(res.status).toBe(200);
  return (await readTokenPayload(res)).access_token;
}

describe("GET /api/users/:id/public-key", () => {
  it("returns the Vaultwarden userKey shape for an authenticated user", async () => {
    const owner = await createTestUser({ email: "public-key-owner@example.com" });
    const token = await tokenFor(owner);

    const res = await get(`/api/users/${owner.user.uuid}/public-key`, token);
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      userId: owner.user.uuid,
      publicKey: "public-key",
      object: "userKey",
    });
  });

  it("requires authentication", async () => {
    const owner = await createTestUser({ email: "public-key-auth@example.com" });
    expect((await get(`/api/users/${owner.user.uuid}/public-key`)).status).toBe(401);
  });

  it("returns Vaultwarden 404 messages for missing users and keys", async () => {
    const owner = await createTestUser({ email: "public-key-404@example.com" });
    const token = await tokenFor(owner);

    const missing = await get(`/api/users/${crypto.randomUUID()}/public-key`, token);
    expect(missing.status).toBe(404);
    await expect(missing.json()).resolves.toMatchObject({ message: "User doesn't exist" });

    const noKey = await createTestUser({
      email: "public-key-absent@example.com",
      privateKey: null,
      publicKey: null,
    });
    const noKeyToken = await tokenFor(noKey);
    const absent = await get(`/api/users/${noKey.user.uuid}/public-key`, noKeyToken);
    expect(absent.status).toBe(404);
    await expect(absent.json()).resolves.toMatchObject({ message: "User has no public_key" });
  });
});
