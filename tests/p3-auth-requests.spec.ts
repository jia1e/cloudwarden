import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { get, login, postJson, putJson, readTokenPayload } from "./helpers/http";
import { createTestUser, type TestUser } from "./helpers/users";
import { authHeader, readJson, signInAs } from "./helpers/vault";

const DEVICE_TYPE = "24";

async function createDeviceAccount(emailPrefix: string): Promise<{
  email: string;
  account: TestUser;
}> {
  const email = `${emailPrefix}-${crypto.randomUUID()}@example.com`;
  const account = await createTestUser({ email });
  return { email, account };
}

/** 登录一次即可在 devices 表登记设备（auth request 仅允许已登记设备发起）。 */
async function registerDevice(
  email: string,
  clientHash: string,
  deviceId: string
): Promise<void> {
  const res = await login(email, clientHash, {
    deviceIdentifier: deviceId,
    deviceName: "p3-auth-request-device",
    deviceType: 24,
  });
  expect(res.status).toBe(200);
}

describe("P3 auth requests", () => {
  it("creates, lists, approves, polls and logs in once with an auth request", async () => {
    const account = await createDeviceAccount("p3-ar-happy");
    const approverDevice = `approver-${crypto.randomUUID()}`;
    const newDevice = `new-device-${crypto.randomUUID()}`;
    const approverToken = await signInAs(account.account, approverDevice);
    await registerDevice(account.email, account.account.clientHash, newDevice);

    const accessCode = `code-${crypto.randomUUID()}`;
    const created = await postJson(
      "/api/auth-requests",
      {
        email: account.email,
        deviceIdentifier: newDevice,
        publicKey: "encrypted-public-key",
        accessCode,
      },
      { "Device-Type": DEVICE_TYPE }
    );
    expect(created.status).toBe(200);
    const request = await readJson(created);
    expect(request).toMatchObject({
      publicKey: "encrypted-public-key",
      requestDeviceIdentifier: newDevice,
      requestDeviceTypeValue: 24,
      requestDeviceType: "macOS CLI",
      requestIpAddress: "local",
      key: null,
      masterPasswordHash: null,
      requestApproved: false,
      responseDate: null,
      origin: "https://cloudwarden.test",
      object: "auth-request",
    });
    expect(request.creationDate).toMatch(/\.\d{6}Z$/u);
    const requestId = request.id as string;

    // 列表与详情：只有所属用户可见。
    const pending = await readJson(await get("/api/auth-requests/pending", approverToken));
    expect(pending.object).toBe("list");
    expect(pending.continuationToken).toBeNull();
    expect((pending.data as Array<Record<string, unknown>>).map((item) => item.id)).toEqual([
      requestId,
    ]);
    const listed = await readJson(await get("/api/auth-requests", approverToken));
    expect((listed.data as Array<Record<string, unknown>>)[0]!.id).toBe(requestId);

    const detail = await get(`/api/auth-requests/${requestId}`, approverToken);
    expect(detail.status).toBe(200);
    expect((await readJson(detail)).id).toBe(requestId);

    const other = await createDeviceAccount("p3-ar-other");
    const otherToken = await signInAs(other.account, `other-${crypto.randomUUID()}`);
    const crossUser = await get(`/api/auth-requests/${requestId}`, otherToken);
    expect(crossUser.status).toBe(400);
    expect((await readJson(crossUser)).message).toBe("AuthRequest doesn't exist");

    // 批准必须提供正确的主密码哈希，并且批准设备必须是当前登录设备。
    const wrongDevice = await putJson(
      `/api/auth-requests/${requestId}`,
      {
        deviceIdentifier: `not-${approverDevice}`,
        key: "encrypted-user-key",
        masterPasswordHash: account.account.clientHash,
        requestApproved: true,
      },
      approverToken
    );
    expect(wrongDevice.status).toBe(400);

    const wrongPassword = await putJson(
      `/api/auth-requests/${requestId}`,
      {
        deviceIdentifier: approverDevice,
        key: "encrypted-user-key",
        masterPasswordHash: "not-the-password-hash",
        requestApproved: true,
      },
      approverToken
    );
    expect(wrongPassword.status).toBe(400);
    expect((await readJson(wrongPassword)).message).toBe("Invalid password");

    const approved = await putJson(
      `/api/auth-requests/${requestId}`,
      {
        deviceIdentifier: approverDevice,
        key: "encrypted-user-key",
        masterPasswordHash: account.account.clientHash,
        requestApproved: true,
      },
      approverToken
    );
    expect(approved.status).toBe(200);
    const approvedBody = await readJson(approved);
    expect(approvedBody).toMatchObject({
      requestApproved: true,
      key: "encrypted-user-key",
      masterPasswordHash: account.account.clientHash,
      object: "auth-request",
    });
    expect(approvedBody.responseDate).toMatch(/\.\d{6}Z$/u);

    // 已批准后重复批准应失败。
    const duplicate = await putJson(
      `/api/auth-requests/${requestId}`,
      {
        deviceIdentifier: approverDevice,
        key: "another-key",
        masterPasswordHash: account.account.clientHash,
        requestApproved: true,
      },
      approverToken
    );
    expect(duplicate.status).toBe(400);

    // 匿名轮询：access code / Device-Type 必须匹配。
    const wrongCode = await get(
      `/api/auth-requests/${requestId}/response?code=wrong-code`,
      undefined,
      { "Device-Type": DEVICE_TYPE }
    );
    expect(wrongCode.status).toBe(400);
    const wrongType = await get(
      `/api/auth-requests/${requestId}/response?code=${encodeURIComponent(accessCode)}`,
      undefined,
      { "Device-Type": "25" }
    );
    expect(wrongType.status).toBe(400);
    const polled = await get(
      `/api/auth-requests/${requestId}/response?code=${encodeURIComponent(accessCode)}`,
      undefined,
      { "Device-Type": DEVICE_TYPE }
    );
    expect(polled.status).toBe(200);
    expect(await readJson(polled)).toMatchObject({
      id: requestId,
      requestApproved: true,
      key: "encrypted-user-key",
      object: "auth-request",
    });

    // 用 accessCode 换 token，成功一次后 authentication_date 落库。
    const authLogin = await login(account.email, accessCode, {
      deviceIdentifier: newDevice,
      deviceName: "p3-auth-request-device",
      deviceType: 24,
      authRequest: requestId,
    });
    expect(authLogin.status).toBe(200);
    await expect(readTokenPayload(authLogin)).resolves.toMatchObject({
      access_token: expect.any(String),
      refresh_token: expect.any(String),
    });

    const secondLogin = await login(account.email, accessCode, {
      deviceIdentifier: newDevice,
      deviceName: "p3-auth-request-device",
      deviceType: 24,
      authRequest: requestId,
    });
    expect(secondLogin.status).toBe(400);

    // 待处理列表不再包含已批准请求。
    const pendingAfter = await readJson(await get("/api/auth-requests/pending", approverToken));
    expect(pendingAfter.data).toEqual([]);
  });

  it("rejects requests on denial, invalid access code, expired request and cross-user device", async () => {
    const account = await createDeviceAccount("p3-ar-deny");
    const approverDevice = `approver-${crypto.randomUUID()}`;
    const newDevice = `new-device-${crypto.randomUUID()}`;
    const token = await signInAs(account.account, approverDevice);
    await registerDevice(account.email, account.account.clientHash, newDevice);

    const create = async (accessCode: string) => {
      const res = await postJson(
        "/api/auth-requests",
        {
          email: account.email,
          deviceIdentifier: newDevice,
          publicKey: "public-key",
          accessCode,
        },
        { "Device-Type": DEVICE_TYPE }
      );
      expect(res.status).toBe(200);
      return (await readJson(res)) as Record<string, unknown>;
    };

    const denied = await create("deny-code");
    const deniedRes = await putJson(
      `/api/auth-requests/${denied.id}`,
      {
        deviceIdentifier: approverDevice,
        key: "unused-key",
        requestApproved: false,
      },
      token
    );
    expect(deniedRes.status).toBe(200);
    expect(await readJson(deniedRes)).toMatchObject({
      requestApproved: false,
      responseDate: expect.any(String),
    });
    expect((await get(`/api/auth-requests/${denied.id}`, token)).status).toBe(400);
    const deniedResponse = await get(
      `/api/auth-requests/${denied.id}/response?code=deny-code`,
      undefined,
      { "Device-Type": DEVICE_TYPE }
    );
    expect(deniedResponse.status).toBe(400);

    // 未知用户 / 跨用户设备 / 设备类型不匹配使用同一错误，避免枚举。
    const crossUser = await postJson(
      "/api/auth-requests",
      {
        email: "nobody-p3-ar@example.com",
        deviceIdentifier: newDevice,
        publicKey: "public-key",
        accessCode: "code",
      },
      { "Device-Type": DEVICE_TYPE }
    );
    expect(crossUser.status).toBe(400);
    expect((await readJson(crossUser)).message).toBe("AuthRequest doesn't exist");

    const other = await createDeviceAccount("p3-ar-foreign-device");
    const foreignDevice = `foreign-${crypto.randomUUID()}`;
    await registerDevice(other.email, other.account.clientHash, foreignDevice);
    const foreign = await postJson(
      "/api/auth-requests",
      {
        email: account.email,
        deviceIdentifier: foreignDevice,
        publicKey: "public-key",
        accessCode: "code",
      },
      { "Device-Type": DEVICE_TYPE }
    );
    expect(foreign.status).toBe(400);

    const wrongType = await postJson(
      "/api/auth-requests",
      {
        email: account.email,
        deviceIdentifier: newDevice,
        publicKey: "public-key",
        accessCode: "code",
      },
      { "Device-Type": "25" }
    );
    expect(wrongType.status).toBe(400);

    const missing = await postJson(
      "/api/auth-requests",
      { email: account.email, deviceIdentifier: newDevice, accessCode: "code" },
      { "Device-Type": DEVICE_TYPE }
    );
    expect(missing.status).toBe(400);

    // 过期：15 分钟后不可再批准/轮询；5 分钟后不能用于登录。
    const expired = await create("expired-code");
    await env.DB.prepare("UPDATE auth_requests SET created_at = ? WHERE uuid = ?")
      .bind(new Date(Date.now() - 20 * 60_000).toISOString(), expired.id)
      .run();
    expect((await get(`/api/auth-requests/${expired.id}`, token)).status).toBe(400);
    const expiredApprove = await putJson(
      `/api/auth-requests/${expired.id}`,
      {
        deviceIdentifier: approverDevice,
        key: "key",
        masterPasswordHash: account.account.clientHash,
        requestApproved: true,
      },
      token
    );
    expect(expiredApprove.status).toBe(400);
    const expiredResponse = await get(
      `/api/auth-requests/${expired.id}/response?code=expired-code`,
      undefined,
      { "Device-Type": DEVICE_TYPE }
    );
    expect(expiredResponse.status).toBe(400);

    const stale = await create("stale-code");
    await env.DB.prepare("UPDATE auth_requests SET created_at = ? WHERE uuid = ?")
      .bind(new Date(Date.now() - 6 * 60_000).toISOString(), stale.id)
      .run();
    const staleResponse = await get(
      `/api/auth-requests/${stale.id}/response?code=stale-code`,
      undefined,
      { "Device-Type": DEVICE_TYPE }
    );
    expect(staleResponse.status).toBe(200);
    const staleApprove = await putJson(
      `/api/auth-requests/${stale.id}`,
      {
        deviceIdentifier: approverDevice,
        key: "key",
        masterPasswordHash: account.account.clientHash,
        requestApproved: true,
      },
      token
    );
    expect(staleApprove.status).toBe(200);
    const staleLogin = await login(account.email, "stale-code", {
      deviceIdentifier: newDevice,
      deviceName: "p3-auth-request-device",
      deviceType: 24,
      authRequest: String(stale.id),
    });
    expect(staleLogin.status).toBe(400);
  });

  it("requires authentication for list, detail and approval endpoints", async () => {
    expect((await get("/api/auth-requests/pending")).status).toBe(401);
    expect((await get("/api/auth-requests")).status).toBe(401);
    expect((await get(`/api/auth-requests/${crypto.randomUUID()}`)).status).toBe(401);
  });
});
