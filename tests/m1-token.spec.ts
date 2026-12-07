import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import {
  decodeJwtPayload,
  login,
  postForm,
  readTokenPayload,
} from "./helpers/http";
import { createTestUser } from "./helpers/users";

const DEVICE = {
  deviceType: 24,
  deviceIdentifier: "device-token-1",
  deviceName: "macos",
};

describe("POST /identity/connect/token (password)", () => {
  it("logs in and returns a decodable access token plus key material", async () => {
    const { user, clientHash } = await createTestUser({ email: "login@example.com" });
    const res = await login(user.email, clientHash, { ...DEVICE, deviceIdentifier: user.email });

    expect(res.status).toBe(200);
    const payload = await readTokenPayload(res);
    expect(payload.token_type).toBe("Bearer");
    expect(payload.expires_in).toBe(7200);
    expect(payload.Key).toBe("encrypted-user-key");
    expect(payload.PrivateKey).toBe("encrypted-private-key");
    expect(payload.UserDecryptionOptions).toMatchObject({
      HasMasterPassword: true,
      MasterPasswordUnlock: {
        Salt: user.email,
        MasterKeyEncryptedUserKey: "encrypted-user-key",
      },
    });

    const claims = decodeJwtPayload(payload.access_token);
    expect(claims.sub).toBe(user.uuid);
    expect(claims.client_id).toBe("cli");
    expect(claims.sstamp).toBe(user.security_stamp);
    expect(claims.email).toBe(user.email);
    expect(claims.name).toBe(user.name);
  });

  it("accepts snake_case device fields", async () => {
    const { user, clientHash } = await createTestUser({ email: "login-snake@example.com" });
    const res = await postForm("/identity/connect/token", {
      scope: "api offline_access",
      client_id: "cli",
      device_type: 24,
      device_identifier: "device-snake",
      device_name: "linux",
      grant_type: "password",
      username: user.email,
      password: clientHash,
    });

    expect(res.status).toBe(200);
  });

  it("returns the same error for wrong password and unknown user", async () => {
    const { user, clientHash } = await createTestUser({ email: "login-wrong@example.com" });

    const wrong = await login(user.email, "wrong-hash", {
      ...DEVICE,
      deviceIdentifier: user.email,
    });
    const unknown = await login("missing@example.com", clientHash, {
      ...DEVICE,
      deviceIdentifier: "device-missing",
    });

    expect(wrong.status).toBe(400);
    expect(unknown.status).toBe(400);
    const wrongBody = (await wrong.json()) as { message: string };
    const unknownBody = (await unknown.json()) as { message: string };
    expect(wrongBody.message).toBe("Username or password is incorrect. Try again");
    expect(unknownBody.message).toBe(wrongBody.message);
  });

  it("rejects disabled users", async () => {
    const { user, clientHash } = await createTestUser({ email: "login-disabled@example.com" });
    await env.DB.prepare("UPDATE users SET enabled = 0 WHERE uuid = ?").bind(user.uuid).run();

    const res = await login(user.email, clientHash, {
      ...DEVICE,
      deviceIdentifier: "device-disabled",
    });
    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({
      message: "This user has been disabled",
    });
  });

  it("rejects missing device fields", async () => {
    const { user, clientHash } = await createTestUser({ email: "login-nodevice@example.com" });
    const res = await postForm("/identity/connect/token", {
      scope: "api offline_access",
      client_id: "cli",
      grant_type: "password",
      username: user.email,
      password: clientHash,
    });

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({
      message: "device_identifier cannot be blank",
    });
  });

  it("upserts the device on first login only", async () => {
    const { user, clientHash } = await createTestUser({ email: "login-device@example.com" });

    expect((await login(user.email, clientHash, { ...DEVICE, deviceIdentifier: user.email })).status).toBe(200);
    expect((await login(user.email, clientHash, { ...DEVICE, deviceIdentifier: user.email })).status).toBe(200);

    const row = await env.DB.prepare(
      "SELECT COUNT(*) AS count FROM devices WHERE user_uuid = ? AND uuid = ?"
    )
      .bind(user.uuid, user.email)
      .first<{ count: number }>();
    expect(row?.count).toBe(1);
  });
});

describe("POST /identity/connect/token (refresh_token)", () => {
  it("rotates refresh tokens and rejects the old one", async () => {
    const { user, clientHash } = await createTestUser({ email: "refresh@example.com" });
    const first = await readTokenPayload(
      await login(user.email, clientHash, { ...DEVICE, deviceIdentifier: "device-refresh" })
    );

    const refreshed = await postForm("/identity/connect/token", {
      grant_type: "refresh_token",
      refresh_token: first.refresh_token,
      client_id: "cli",
      scope: "api offline_access",
    });

    expect(refreshed.status).toBe(200);
    const next = (await refreshed.json()) as { refresh_token: string; access_token: string };
    expect(next.refresh_token).not.toBe(first.refresh_token);
    expect(next.access_token).not.toBe(first.access_token);

    const reused = await postForm("/identity/connect/token", {
      grant_type: "refresh_token",
      refresh_token: first.refresh_token,
      client_id: "cli",
    });
    expect(reused.status).toBe(400);
    await expect(reused.json()).resolves.toEqual({ error: "invalid_grant" });
  });

  it("rejects expired sessions", async () => {
    const { user, clientHash } = await createTestUser({ email: "refresh-expired@example.com" });
    const tokens = await readTokenPayload(
      await login(user.email, clientHash, { ...DEVICE, deviceIdentifier: "device-expired" })
    );

    await env.DB.prepare("UPDATE sessions SET expires_at = ? WHERE user_uuid = ?")
      .bind("2000-01-01T00:00:00.000Z", user.uuid)
      .run();

    const res = await postForm("/identity/connect/token", {
      grant_type: "refresh_token",
      refresh_token: tokens.refresh_token,
      client_id: "cli",
    });
    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({ error: "invalid_grant" });
  });

  it("rejects a mismatched device identifier", async () => {
    const { user, clientHash } = await createTestUser({ email: "refresh-device@example.com" });
    const tokens = await readTokenPayload(
      await login(user.email, clientHash, { ...DEVICE, deviceIdentifier: "device-bound" })
    );

    const res = await postForm("/identity/connect/token", {
      grant_type: "refresh_token",
      refresh_token: tokens.refresh_token,
      client_id: "cli",
      deviceIdentifier: "other-device",
    });
    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({ error: "invalid_grant" });
  });

  it("returns invalid_grant for unknown refresh tokens", async () => {
    const res = await postForm("/identity/connect/token", {
      grant_type: "refresh_token",
      refresh_token: "does-not-exist",
      client_id: "cli",
    });
    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({ error: "invalid_grant" });
  });
});
