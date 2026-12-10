import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { get, login, postJson, readTokenPayload } from "./helpers/http";
import { computeClientHash, createTestUser } from "./helpers/users";
import { registerViaFinish } from "./helpers/register";
import { authHeader, createCipher, createFolder, readJson, signInAs } from "./helpers/vault";

const KDF = { kdfType: 0, iterations: 100_000, memory: null, parallelism: null };

describe("P0 contract: Vaultwarden-compatible responses", () => {
  it("token includes AccountKeys/UserDecryptionOptions and no ResetMasterPassword", async () => {
    const { user, clientHash } = await createTestUser({ email: "p0-token@example.com" });
    const res = await login(user.email, clientHash, { deviceIdentifier: "p0-token-device" });
    expect(res.status).toBe(200);
    const payload = await readTokenPayload(res);

    expect(payload.Key).toBe("encrypted-user-key");
    expect(payload.PrivateKey).toBe("encrypted-private-key");
    expect(payload).toHaveProperty("AccountKeys");
    expect(payload).toHaveProperty("UserDecryptionOptions");
    expect(payload).not.toHaveProperty("ResetMasterPassword");
  });

  it("profile and sync use lowercase Vaultwarden fields", async () => {
    const account = await createTestUser({ email: "p0-profile@example.com" });
    const token = await signInAs(account, "p0-profile-device");

    const profile = await readJson(await get("/api/accounts/profile", token));
    expect(profile).toMatchObject({
      id: account.user.uuid,
      name: "Test User",
      email: account.user.email,
      emailVerified: false,
      twoFactorEnabled: false,
      key: "encrypted-user-key",
      privateKey: "encrypted-private-key",
      object: "profile",
    });
    expect(profile).toHaveProperty("accountKeys");
    expect(profile).toMatchObject({
      userDecryptionOptions: {
        HasMasterPassword: true,
        MasterPasswordUnlock: {
          MasterKeyEncryptedUserKey: "encrypted-user-key",
          Salt: account.user.email,
        },
      },
    });
    expect(profile).not.toHaveProperty("Id");

    const sync = await readJson(await get("/api/sync", token));
    expect(sync.object).toBe("sync");
    expect(sync.profile).toMatchObject({ id: account.user.uuid, object: "profile" });
    expect(sync).toHaveProperty("userDecryption");
    expect(sync).toHaveProperty("policiesNew");
    expect(sync.domains).toMatchObject({ object: "domains" });
  });

  it("cipher responses are cipherDetails with lowercase fields and permissions", async () => {
    const account = await createTestUser({ email: "p0-cipher@example.com" });
    const token = await signInAs(account, "p0-cipher-device");
    const folder = await createFolder(token, "p0-folder");
    const cipher = await createCipher(token, {
      type: 1,
      name: "p0-login",
      folderId: folder.id,
      login: { uris: [{ uri: "https://example.com", match: null }], username: "u", password: "p" },
      fields: [],
      passwordHistory: [],
    });

    expect(cipher).toMatchObject({
      object: "cipherDetails",
      id: expect.any(String),
      type: 1,
      folderId: folder.id,
      organizationId: null,
      organizationUseTotp: true,
      collectionIds: [],
      permissions: { delete: true, restore: true },
      edit: true,
      viewPassword: true,
      archivedDate: null,
      favorite: false,
    });
    expect(cipher.login).toMatchObject({ uri: "https://example.com", username: "u" });
    expect((cipher.login as Record<string, unknown>).uris).toEqual([
      { uri: "https://example.com", match: null },
    ]);
    expect(cipher).not.toHaveProperty("Id");
    expect(cipher).not.toHaveProperty("RevisionDate");
  });

  it("config exposes the full Vaultwarden field set", async () => {
    const config = await readJson(await get("/api/config"));
    expect(config).toMatchObject({
      object: "config",
      version: "2026.6.0",
      settings: {
        disableUserRegistration: false,
        suppressOnboardingInterstitials: false,
      },
      environment: { sso: "", cloudRegion: null },
      push: { pushTechnology: 0, vapidPublicKey: null },
      communication: null,
    });
    expect(config).toHaveProperty("server");
    expect(config).toHaveProperty("featureStates");
  });

  it("errors use the full ApiErrorResponse model", async () => {
    const res = await postJson("/api/accounts/prelogin", { email: "   " });
    expect(res.status).toBe(400);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      message: "Invalid request",
      error: "",
      error_description: "",
      object: "error",
    });
    expect(body).toHaveProperty("validationErrors");
    expect(body).toHaveProperty("errorModel");
  });

  it("v2 registration stores accountKeys and keys endpoint returns them", async () => {
    const email = "p0-v2@example.com";
    const hash = await computeClientHash(email, "password123", 100_000);
    const res = await registerViaFinish({
      email,
      name: "V2 User",
      masterPasswordAuthentication: { hash, salt: email, kdf: KDF },
      masterPasswordUnlock: { key: "v2-key", salt: email, kdf: KDF },
      accountKeys: {
        userKeyEncryptedAccountPrivateKey: "v2-private",
        accountPublicKey: "v2-public",
        publicKeyEncryptionKeyPair: {
          wrappedPrivateKey: "v2-private",
          publicKey: "v2-public",
          signedPublicKey: "v2-signed-public",
        },
        signatureKeyPair: {
          signatureAlgorithm: "ed25519",
          wrappedSigningKey: "v2-signing",
          verifyingKey: "v2-verifying",
        },
        securityState: { securityState: "v2-state", securityVersion: 2 },
      },
    });
    expect(res.status).toBe(200);

    const loginRes = await login(email, hash, { deviceIdentifier: "p0-v2-device" });
    expect(loginRes.status).toBe(200);
    const token = (await readTokenPayload(loginRes)).access_token;
    const keys = await readJson(await get("/api/accounts/keys", token));
    expect(keys).toMatchObject({
      object: "keys",
      publicKey: "v2-public",
      privateKey: "v2-private",
      accountKeys: {
        publicKeyEncryptionKeyPair: {
          wrappedPrivateKey: "v2-private",
          publicKey: "v2-public",
          signedPublicKey: "v2-signed-public",
          object: "publicKeyEncryptionKeyPair",
        },
        securityState: { securityState: "v2-state", securityVersion: 2 },
        signatureKeyPair: {
          wrappedSigningKey: "v2-signing",
          verifyingKey: "v2-verifying",
          object: "signatureKeyPair",
        },
        object: "privateKeys",
      },
    });

    const profile = await readJson(await get("/api/accounts/profile", token));
    expect(profile.accountKeys).toMatchObject({
      signatureKeyPair: { verifyingKey: "v2-verifying" },
    });

    const sync = await readJson(await get("/api/sync", token));
    expect(sync.userDecryption).toMatchObject({
      masterPasswordUnlock: {
        masterKeyEncryptedUserKey: "v2-key",
        salt: email,
      },
    });
  });

  it("POST /accounts/keys initializes a user with no key pair", async () => {
    const account = await createTestUser({
      email: "p0-keys@example.com",
      privateKey: null,
      publicKey: null,
    });
    const token = await signInAs(account, "p0-keys-device");
    const res = await postJson(
      "/api/accounts/keys",
      { encryptedPrivateKey: "new-private", publicKey: "new-public" },
      authHeader(token)
    );
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({
      object: "keys",
      privateKey: "new-private",
      publicKey: "new-public",
    });

    const row = await env.DB.prepare("SELECT private_key, public_key FROM users WHERE uuid = ?")
      .bind(account.user.uuid)
      .first<{ private_key: string; public_key: string }>();
    expect(row).toEqual({ private_key: "new-private", public_key: "new-public" });
  });
});
