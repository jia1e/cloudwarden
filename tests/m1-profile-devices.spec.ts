import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { utf8ToBase64Url } from "../src/lib/base64";
import {
  get,
  login,
  putJson,
  readTokenPayload,
  request,
} from "./helpers/http";
import { createTestUser } from "./helpers/users";

async function signIn(
  email: string,
  clientHash: string,
  deviceId = email
): Promise<string> {
  const res = await login(email, clientHash, {
    deviceIdentifier: deviceId,
    deviceName: "macos",
  });
  expect(res.status).toBe(200);
  const payload = await readTokenPayload(res);
  return payload.access_token;
}

describe("GET/PUT /api/accounts/profile", () => {
  it("returns the profile fields the clients expect", async () => {
    const { user, clientHash } = await createTestUser({ email: "profile@example.com" });
    const token = await signIn(user.email, clientHash);

    const res = await get("/api/accounts/profile", token);
    expect(res.status).toBe(200);

    await expect(res.json()).resolves.toMatchObject({
      id: user.uuid,
      name: "Test User",
      email: user.email,
      emailVerified: false,
      premium: true,
      twoFactorEnabled: false,
      key: "encrypted-user-key",
      privateKey: "encrypted-private-key",
      securityStamp: user.security_stamp,
      organizations: [],
      object: "profile",
    });
  });

  it("updates the name and bumps the revision date", async () => {
    const { user, clientHash } = await createTestUser({ email: "profile-update@example.com" });
    const token = await signIn(user.email, clientHash);

    const before = await get("/api/accounts/revision-date", token);
    const beforeValue = (await before.json()) as number;
    expect(typeof beforeValue).toBe("number");

    const update = await putJson("/api/accounts/profile", { name: "Renamed" }, token);
    expect(update.status).toBe(200);
    await expect(update.json()).resolves.toMatchObject({ name: "Renamed" });

    const after = await get("/api/accounts/revision-date", token);
    const afterValue = (await after.json()) as number;
    expect(afterValue).toBeGreaterThanOrEqual(beforeValue);

    const fetched = await get("/api/accounts/profile", token);
    await expect(fetched.json()).resolves.toMatchObject({ name: "Renamed" });
  });

  it("rejects names longer than 50 characters", async () => {
    const { user, clientHash } = await createTestUser({ email: "profile-long@example.com" });
    const token = await signIn(user.email, clientHash);

    const res = await putJson("/api/accounts/profile", { name: "x".repeat(51) }, token);
    expect(res.status).toBe(400);
  });
});

describe("Bearer authentication", () => {
  it("rejects missing and malformed tokens", async () => {
    expect((await request("/api/accounts/profile")).status).toBe(401);

    const malformed = await request("/api/accounts/profile", {
      headers: { Authorization: "Bearer not-a-jwt" },
    });
    expect(malformed.status).toBe(401);
  });

  it("rejects tampered tokens", async () => {
    const { user, clientHash } = await createTestUser({ email: "auth-tamper@example.com" });
    const token = await signIn(user.email, clientHash);

    const res = await get("/api/accounts/profile", `${token}x`);
    expect(res.status).toBe(401);
  });

  it("rejects tokens whose security stamp no longer matches", async () => {
    const { user, clientHash } = await createTestUser({ email: "auth-stamp@example.com" });
    const token = await signIn(user.email, clientHash);

    await env.DB.prepare("UPDATE users SET security_stamp = ? WHERE uuid = ?")
      .bind(crypto.randomUUID(), user.uuid)
      .run();

    const res = await get("/api/accounts/profile", token);
    expect(res.status).toBe(401);
  });

  it("rejects tokens for disabled users", async () => {
    const { user, clientHash } = await createTestUser({ email: "auth-disabled@example.com" });
    const token = await signIn(user.email, clientHash);

    await env.DB.prepare("UPDATE users SET enabled = 0 WHERE uuid = ?").bind(user.uuid).run();

    const res = await get("/api/accounts/profile", token);
    expect(res.status).toBe(401);
  });
});

describe("devices", () => {
  it("reports known devices via headers", async () => {
    const { user, clientHash } = await createTestUser({ email: "device-known@example.com" });
    const deviceId = "known-device-id";
    await signIn(user.email, clientHash, deviceId);

    const known = await request("/api/devices/knowndevice", {
      headers: {
        "X-Request-Email": utf8ToBase64Url(user.email),
        "X-Device-Identifier": deviceId,
      },
    });
    expect(known.status).toBe(200);
    await expect(known.json()).resolves.toBe(true);

    const unknown = await request("/api/devices/knowndevice", {
      headers: {
        "X-Request-Email": utf8ToBase64Url(user.email),
        "X-Device-Identifier": "never-seen",
      },
    });
    await expect(unknown.json()).resolves.toBe(false);
  });

  it("lists devices and returns device details", async () => {
    const { user, clientHash } = await createTestUser({ email: "device-list@example.com" });
    const deviceId = "listed-device";
    const token = await signIn(user.email, clientHash, deviceId);

    const list = await get("/api/devices", token);
    expect(list.status).toBe(200);
    const listBody = (await list.json()) as { data: Array<Record<string, unknown>> };
    expect(listBody.data).toHaveLength(1);
    expect(listBody.data[0]).toMatchObject({
      id: deviceId,
      name: "macos",
      type: 24,
      object: "device",
    });

    const detail = await get(`/api/devices/identifier/${deviceId}`, token);
    expect(detail.status).toBe(200);
    await expect(detail.json()).resolves.toMatchObject({ id: deviceId });
  });

  it("allows the same device identifier on multiple accounts", async () => {
    const first = await createTestUser({ email: "device-shared-a@example.com" });
    const second = await createTestUser({ email: "device-shared-b@example.com" });
    const sharedDeviceId = "same-client-device-identifier";

    const firstToken = await signIn(first.user.email, first.clientHash, sharedDeviceId);
    const secondToken = await signIn(second.user.email, second.clientHash, sharedDeviceId);

    const firstDevices = await get("/api/devices", firstToken);
    const firstBody = (await firstDevices.json()) as { data: Array<Record<string, unknown>> };
    expect(firstBody.data).toHaveLength(1);
    expect(firstBody.data[0]).toMatchObject({ id: sharedDeviceId, name: "macos" });

    const secondDevices = await get("/api/devices", secondToken);
    const secondBody = (await secondDevices.json()) as { data: Array<Record<string, unknown>> };
    expect(secondBody.data).toHaveLength(1);
    expect(secondBody.data[0]).toMatchObject({ id: sharedDeviceId, name: "macos" });

    // 两个账号共享 deviceIdentifier，但设备状态必须各自隔离。
    expect(
      (
        await putJson(
          `/api/devices/identifier/${sharedDeviceId}/token`,
          { pushToken: "first-account-push-token" },
          firstToken
        )
      ).status
    ).toBe(204);
    expect(
      (
        await putJson(
          `/api/devices/identifier/${sharedDeviceId}/token`,
          { pushToken: "second-account-push-token" },
          secondToken
        )
      ).status
    ).toBe(204);

    const rows = await env.DB.prepare(
      `SELECT d.uuid, d.user_uuid, d.push_token, u.email
         FROM devices d
         JOIN users u ON u.uuid = d.user_uuid
        WHERE d.uuid = ?
        ORDER BY u.email`
    )
      .bind(sharedDeviceId)
      .all<{ uuid: string; user_uuid: string; push_token: string | null; email: string }>();

    expect(rows.results).toHaveLength(2);
    expect(rows.results[0]).toMatchObject({
      uuid: sharedDeviceId,
      user_uuid: first.user.uuid,
      email: first.user.email,
      push_token: "first-account-push-token",
    });
    expect(rows.results[1]).toMatchObject({
      uuid: sharedDeviceId,
      user_uuid: second.user.uuid,
      email: second.user.email,
      push_token: "second-account-push-token",
    });

    const sessions = await env.DB.prepare(
      "SELECT user_uuid, device_uuid FROM sessions WHERE device_uuid = ? ORDER BY user_uuid"
    )
      .bind(sharedDeviceId)
      .all<{ user_uuid: string; device_uuid: string }>();
    expect(sessions.results).toHaveLength(2);
    expect(new Set(sessions.results.map((session) => session.user_uuid))).toEqual(
      new Set([first.user.uuid, second.user.uuid])
    );
  });

  it("updates and clears push tokens, and enforces ownership", async () => {
    const first = await createTestUser({ email: "device-owner@example.com" });
    const firstToken = await signIn(first.user.email, first.clientHash, "owner-device");

    const updated = await putJson(
      "/api/devices/identifier/owner-device/token",
      { pushToken: "push-123" },
      firstToken
    );
    expect(updated.status).toBe(204);

    const cleared = await putJson(
      "/api/devices/identifier/owner-device/clear-token",
      {},
      firstToken
    );
    expect(cleared.status).toBe(204);

    const second = await createTestUser({ email: "device-other@example.com" });
    const secondToken = await signIn(second.user.email, second.clientHash, "other-device");

    const cross = await get("/api/devices/identifier/owner-device", secondToken);
    expect(cross.status).toBe(404);
  });
});
