import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { get, login, postJson, putJson, readTokenPayload } from "./helpers/http";
import { computeClientHash, createTestUser } from "./helpers/users";
import { authHeader, createCipher, createFolder, readJson, signInAs } from "./helpers/vault";
import { activateTotp } from "./helpers/m3";
import { generateTotp } from "../src/lib/totp";

const KDF = { kdfType: 0, iterations: 100_000, memory: null, parallelism: null };

describe("P2 password/KDF request structures", () => {
  it("accepts Vaultwarden authenticationData/unlockData password change", async () => {
    const email = "p2-password-nested@example.com";
    const { user, clientHash } = await createTestUser({ email });
    const token = await signInAs({ user, clientHash, plainPassword: "password123" }, "p2-pw-device");
    const newHash = await computeClientHash(email, "new-password", 100_000);

    const res = await postJson(
      "/api/accounts/password",
      {
        masterPasswordHash: clientHash,
        authenticationData: {
          kdf: KDF,
          masterPasswordAuthenticationHash: newHash,
          salt: email,
        },
        unlockData: {
          kdf: KDF,
          masterKeyWrappedUserKey: "p2-new-key",
          masterKeyEncryptedUserKey: "p2-new-key",
          salt: email,
        },
      },
      authHeader(token)
    );
    expect(res.status).toBe(200);

    expect((await login(email, clientHash, { deviceIdentifier: "p2-old-login" })).status).toBe(400);
    const fresh = await login(email, newHash, { deviceIdentifier: "p2-new-login" });
    expect(fresh.status).toBe(200);
    expect((await readTokenPayload(fresh)).Key).toBe("p2-new-key");
  });

  it("rejects mismatched KDF in authenticationData/unlockData", async () => {
    const email = "p2-password-badkdf@example.com";
    const { user, clientHash } = await createTestUser({ email });
    const token = await signInAs({ user, clientHash, plainPassword: "password123" }, "p2-badkdf-device");

    const res = await postJson(
      "/api/accounts/password",
      {
        masterPasswordHash: clientHash,
        authenticationData: { kdf: KDF, masterPasswordAuthenticationHash: "hash", salt: email },
        unlockData: {
          kdf: { kdfType: 1, iterations: 3, memory: 65536, parallelism: 4 },
          masterKeyWrappedUserKey: "key",
          salt: email,
        },
      },
      authHeader(token)
    );
    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({
      message: "KDF settings must be equal for authentication and unlock",
    });
  });
});

describe("P2 account lifecycle", () => {
  it("updates avatar color and returns the profile", async () => {
    const account = await createTestUser({ email: "p2-avatar@example.com" });
    const token = await signInAs(account, "p2-avatar-device");
    const res = await putJson("/api/accounts/avatar", { avatarColor: "#a1b2c3" }, token);
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({
      avatarColor: "#a1b2c3",
      object: "profile",
    });

    const bad = await putJson("/api/accounts/avatar", { avatarColor: "red" }, token);
    expect(bad.status).toBe(400);
  });

  it("creates and rotates an API key", async () => {
    const account = await createTestUser({ email: "p2-apikey@example.com" });
    const token = await signInAs(account, "p2-apikey-device");
    const created = await postJson(
      "/api/accounts/api-key",
      { masterPasswordHash: account.clientHash },
      authHeader(token)
    );
    expect(created.status).toBe(200);
    const first = (await created.json()) as { apiKey: string; object: string };
    expect(first.object).toBe("apiKey");
    expect(first.apiKey.length).toBeGreaterThan(20);

    const rotated = await postJson(
      "/api/accounts/rotate-api-key",
      { masterPasswordHash: account.clientHash },
      authHeader(token)
    );
    expect(rotated.status).toBe(200);
    const second = (await rotated.json()) as { apiKey: string };
    expect(second.apiKey).not.toBe(first.apiKey);
  });

  it("deletes the account with password confirmation", async () => {
    const email = "p2-delete@example.com";
    const { user, clientHash } = await createTestUser({ email });
    const token = await signInAs({ user, clientHash, plainPassword: "password123" }, "p2-delete-device");
    const res = await postJson(
      "/api/accounts/delete",
      { masterPasswordHash: clientHash },
      authHeader(token)
    );
    expect(res.status).toBe(200);
    const row = await env.DB.prepare("SELECT uuid FROM users WHERE email = ?").bind(email).first();
    expect(row).toBeNull();
  });
});

describe("P2 cipher extensions", () => {
  it("archives, unarchives and partially updates a cipher", async () => {
    const account = await createTestUser({ email: "p2-archive@example.com" });
    const token = await signInAs(account, "p2-archive-device");
    const cipher = await createCipher(token, {
      type: 2,
      name: "p2-before",
      secureNote: { type: 0 },
    });

    const archived = await putJson(`/api/ciphers/${cipher.id}/archive`, {}, token);
    expect(archived.status).toBe(200);
    expect((await archived.json()) as Record<string, unknown>).toMatchObject({
      archivedDate: expect.any(String),
    });

    const partial = await putJson(
      `/api/ciphers/${cipher.id}/partial`,
      { name: "p2-after", favorite: true },
      token
    );
    expect(partial.status).toBe(200);
    await expect(partial.json()).resolves.toMatchObject({
      name: "p2-after",
      favorite: true,
      archivedDate: expect.any(String),
    });

    const unarchived = await putJson(`/api/ciphers/${cipher.id}/unarchive`, {}, token);
    expect(unarchived.status).toBe(200);
    expect((await unarchived.json()) as Record<string, unknown>).toMatchObject({
      archivedDate: null,
    });
  });

  it("imports folders and ciphers with folder relationships", async () => {
    const account = await createTestUser({ email: "p2-import@example.com" });
    const token = await signInAs(account, "p2-import-device");
    const res = await postJson(
      "/api/ciphers/import",
      {
        folders: [{ id: null, name: "p2-import-folder" }],
        ciphers: [
          {
            type: 1,
            name: "p2-import-login",
            login: { uris: [], username: "u", password: "p" },
          },
        ],
        folderRelationships: [{ key: 0, value: 0 }],
      },
      authHeader(token)
    );
    expect(res.status).toBe(204);

    const sync = await readJson(await get("/api/sync", token));
    expect(sync.folders).toHaveLength(1);
    expect(sync.ciphers).toHaveLength(1);
    expect((sync.ciphers as Array<Record<string, unknown>>)[0]!.folderId).toBe(
      (sync.folders as Array<Record<string, unknown>>)[0]!.id
    );
  });

  it("restores multiple ciphers and purges the personal vault", async () => {
    const account = await createTestUser({ email: "p2-purge@example.com" });
    const token = await signInAs(account, "p2-purge-device");
    const first = await createCipher(token, { type: 2, name: "p2-del-1", secureNote: { type: 0 } });
    const second = await createCipher(token, { type: 2, name: "p2-del-2", secureNote: { type: 0 } });
    await postJson("/api/ciphers/delete", { ids: [first.id, second.id] }, authHeader(token));

    const restored = await putJson("/api/ciphers/restore", { ids: [first.id, second.id] }, token);
    expect(restored.status).toBe(204);
    expect((await readJson(await get("/api/ciphers", token))).data).toHaveLength(2);

    const purged = await postJson(
      "/api/ciphers/purge",
      { masterPasswordHash: account.clientHash },
      authHeader(token)
    );
    expect(purged.status).toBe(204);
    expect((await readJson(await get("/api/ciphers", token))).data).toHaveLength(0);
  });
});

describe("P2 2FA remember", () => {
  it("issues a remember token and accepts provider 5 on a later login", async () => {
    const email = "p2-remember@example.com";
    const { user, clientHash } = await createTestUser({ email });
    const tokens = await signInAs({ user, clientHash, plainPassword: "password123" }, "p2-remember-device");
    const { secret } = await activateTotp(tokens, clientHash);
    const code = await generateTotp(secret, Date.now() + 30_000);

    const first = await login(email, clientHash, {
      deviceIdentifier: "p2-remember-device",
      twoFactorProvider: 0,
      twoFactorToken: code,
      twoFactorRemember: 1,
    });
    expect(first.status).toBe(200);
    const payload = (await first.json()) as Record<string, unknown>;
    expect(typeof payload.TwoFactorToken).toBe("string");

    const second = await login(email, clientHash, {
      deviceIdentifier: "p2-remember-device",
      twoFactorProvider: 5,
      twoFactorToken: payload.TwoFactorToken as string,
    });
    expect(second.status).toBe(200);
    const row = await env.DB.prepare(
      "SELECT twofactor_remember FROM devices WHERE uuid = ?"
    )
      .bind("p2-remember-device")
      .first<{ twofactor_remember: string | null }>();
    expect(row?.twofactor_remember).toBeNull();
  });
});
