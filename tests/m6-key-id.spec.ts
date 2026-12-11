import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { bearer, signIn, uniqueEmail } from "./helpers/m3";
import { get, postJson } from "./helpers/http";
import { createTestUser } from "./helpers/users";

describe("user key id backfill", () => {
  it("stores the key id once and exposes it in sync decryption data", async () => {
    const email = uniqueEmail("key-id");
    const { user, clientHash } = await createTestUser({ email });
    const tokens = await signIn(email, clientHash);
    const keyId = crypto.randomUUID();

    const res = await postJson(
      "/api/accounts/key-management/user-key-id",
      { userKeyId: keyId },
      bearer(tokens.access_token)
    );
    expect(res.status).toBe(200);

    const row = await env.DB.prepare("SELECT key_id FROM users WHERE uuid = ?")
      .bind(user.uuid)
      .first<{ key_id: string | null }>();
    expect(row?.key_id).toBe(keyId);

    const sync = (await (await get("/api/sync", tokens.access_token)).json()) as {
      userDecryption: Record<string, unknown>;
    };
    expect(sync.userDecryption).toMatchObject({
      userKeyId: keyId,
      masterPasswordUnlock: { containedKeyId: keyId },
    });

    const again = await postJson(
      "/api/accounts/key-management/user-key-id",
      { userKeyId: crypto.randomUUID() },
      bearer(tokens.access_token)
    );
    expect(again.status).toBe(400);
  });
});
