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
      Id: user.uuid,
      Name: "Test User",
      Email: user.email,
      EmailVerified: false,
      Premium: true,
      TwoFactorEnabled: false,
      Key: "encrypted-user-key",
      PrivateKey: "encrypted-private-key",
      SecurityStamp: user.security_stamp,
      Organizations: [],
      Object: "profile",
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
    await expect(update.json()).resolves.toMatchObject({ Name: "Renamed" });

    const after = await get("/api/accounts/revision-date", token);
    const afterValue = (await after.json()) as number;
    expect(afterValue).toBeGreaterThanOrEqual(beforeValue);

    const fetched = await get("/api/accounts/profile", token);
    await expect(fetched.json()).resolves.toMatchObject({ Name: "Renamed" });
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
    await expect(known.json()).resolves.toEqual({ object: "device", known: true });

    const unknown = await request("/api/devices/knowndevice", {
      headers: {
        "X-Request-Email": utf8ToBase64Url(user.email),
        "X-Device-Identifier": "never-seen",
      },
    });
    await expect(unknown.json()).resolves.toEqual({ object: "device", known: false });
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
      Id: deviceId,
      Name: "macos",
      Type: 24,
      Object: "device",
    });

    const detail = await get(`/api/devices/identifier/${deviceId}`, token);
    expect(detail.status).toBe(200);
    await expect(detail.json()).resolves.toMatchObject({ Id: deviceId });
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
