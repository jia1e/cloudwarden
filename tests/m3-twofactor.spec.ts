import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { base32Decode } from "../src/lib/totp";
import { get, login, postJson, putJson, request } from "./helpers/http";
import {
  activateTotp,
  bearer,
  deleteRateLimits,
  currentTotp,
  getAuthenticator,
  loginWithHeaders,
  setTotpLastUsed,
  signIn,
  uniqueEmail,
  wrongTotp,
} from "./helpers/m3";
import {
  signUserVerificationToken,
  verifyUserVerificationToken,
} from "../src/services/twofactor";
import { createTestUser } from "./helpers/users";

beforeEach(async () => {
  // 测试文件共享 D1 存储，逐用例清空限流计数以保证确定性。
  await deleteRateLimits();
});

interface TwoFactorListBody {
  data: Array<{ type: number; enabled: boolean; object: string }>;
  object: string;
  continuationToken: null;
}

async function providerRow(userUuid: string): Promise<Record<string, unknown> | null> {
  return await env.DB.prepare(
    "SELECT atype, enabled, data, last_used FROM twofactor WHERE user_uuid = ? AND atype = 0"
  )
    .bind(userUuid)
    .first<Record<string, unknown>>();
}

async function totpUser(label: string): Promise<{
  email: string;
  userUuid: string;
  clientHash: string;
  accessToken: string;
}> {
  const email = uniqueEmail(label);
  const { user, clientHash } = await createTestUser({ email });
  const tokens = await signIn(email, clientHash, `device-${user.uuid}`);
  return { email, userUuid: user.uuid, clientHash, accessToken: tokens.access_token };
}

describe("TOTP 激活", () => {
  it("get-authenticator 需要认证与正确密码，返回 20 字节 Base32 secret 与验证 token", async () => {
    const { userUuid, clientHash, accessToken } = await totpUser("totp-get");

    const unauthenticated = await postJson("/api/two-factor/get-authenticator", {
      masterPasswordHash: clientHash,
    });
    expect(unauthenticated.status).toBe(401);

    const wrongPassword = await postJson(
      "/api/two-factor/get-authenticator",
      { masterPasswordHash: "wrong" },
      bearer(accessToken)
    );
    expect(wrongPassword.status).toBe(400);

    const body = await getAuthenticator(accessToken, clientHash);
    expect(body.authenticator.enabled).toBe(false);
    expect(base32Decode(body.authenticator.key).length).toBe(20);
    expect(typeof body.userVerificationToken).toBe("string");
    expect(body.userVerificationToken.length).toBeGreaterThan(20);

    // 该 token 不是 Bearer access token，必须无法通过 authMiddleware。
    const asBearer = await get("/api/accounts/profile", body.userVerificationToken);
    expect(asBearer.status).toBe(401);

    // 不应落库。
    const count = await env.DB.prepare(
      "SELECT COUNT(*) AS count FROM twofactor WHERE user_uuid = ?"
    )
      .bind(userUuid)
      .first<{ count: number }>();
    expect(count?.count).toBe(0);
  });

  it("激活 TOTP 后 GET /two-factor 显示 enabled，并生成恢复码", async () => {
    const { userUuid, clientHash, accessToken } = await totpUser("totp-enable");
    const { secret } = await activateTotp(accessToken, clientHash);

    const list = await get("/api/two-factor", accessToken);
    expect(list.status).toBe(200);
    const body = (await list.json()) as TwoFactorListBody;
    expect(body.object).toBe("list");
    expect(body.continuationToken).toBeNull();
    expect(body.data).toEqual([{ type: 0, enabled: true, object: "twoFactorProvider" }]);

    const row = await providerRow(userUuid);
    expect(row?.enabled).toBe(1);
    expect(row?.data).toBe(secret);
    expect(Number(row?.last_used)).toBeGreaterThan(0);

    const profile = await get("/api/accounts/profile", accessToken);
    await expect(profile.json()).resolves.toMatchObject({ twoFactorEnabled: true });

    const recover = await env.DB.prepare("SELECT totp_recover FROM users WHERE uuid = ?")
      .bind(userUuid)
      .first<{ totp_recover: string | null }>();
    expect(recover?.totp_recover).toBeTruthy();
    expect(base32Decode(recover?.totp_recover ?? "").length).toBe(20);
  });

  it("拒绝被篡改的 userVerificationToken、非法 key 与错误 TOTP", async () => {
    const { userUuid, clientHash, accessToken } = await totpUser("totp-invalid");
    const auth = bearer(accessToken);
    const setup = await getAuthenticator(accessToken, clientHash);
    const secret = setup.authenticator.key;
    const code = await currentTotp(secret);
    const tokenParts = setup.userVerificationToken.split(".");
    const signature = tokenParts[2] ?? "";
    const tamperedSignature = `${signature.startsWith("A") ? "B" : "A"}${signature.slice(1)}`;
    const tampered = `${tokenParts[0]}.${tokenParts[1]}.${tamperedSignature}`;

    const tamperedRes = await postJson(
      "/api/two-factor/authenticator",
      { key: secret, token: code, userVerificationToken: tampered },
      auth
    );
    expect(tamperedRes.status).toBe(400);

    const shortSecret = "GEZDGNBVGY3TQOJQ"; // 10 字节
    const badKey = await postJson(
      "/api/two-factor/authenticator",
      { key: shortSecret, token: code, userVerificationToken: setup.userVerificationToken },
      auth
    );
    expect(badKey.status).toBe(400);

    const wrongCode = await postJson(
      "/api/two-factor/authenticator",
      {
        key: secret,
        token: await wrongTotp(secret),
        userVerificationToken: setup.userVerificationToken,
      },
      auth
    );
    expect(wrongCode.status).toBe(400);
    await expect(wrongCode.json()).resolves.toMatchObject({ message: "Invalid TOTP code" });

    const count = await env.DB.prepare(
      "SELECT COUNT(*) AS count FROM twofactor WHERE user_uuid = ?"
    )
      .bind(userUuid)
      .first<{ count: number }>();
    expect(count?.count).toBe(0);
  });
});

describe("userVerificationToken", () => {
  it("绑定 user/key/enabled，5 分钟后过期，篡改无效", async () => {
    const secret = "test-uvt-secret";
    const userId = "user-uvt";
    const key = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
    const now = 1_700_000_000_000;

    const token = await signUserVerificationToken(secret, userId, key, false, now);
    expect(await verifyUserVerificationToken(secret, token, userId, key, false, now)).toBe(true);
    expect(
      await verifyUserVerificationToken(secret, token, userId, key, false, now + 299_000)
    ).toBe(true);
    expect(
      await verifyUserVerificationToken(secret, token, userId, key, false, now + 301_000)
    ).toBe(false);

    // 绑定字段不符。
    expect(await verifyUserVerificationToken(secret, token, "other-user", key, false, now)).toBe(
      false
    );
    expect(await verifyUserVerificationToken(secret, token, userId, "other-key", false, now)).toBe(
      false
    );
    expect(await verifyUserVerificationToken(secret, token, userId, key, true, now)).toBe(false);
    expect(await verifyUserVerificationToken("other-secret", token, userId, key, false, now)).toBe(
      false
    );
  });
});

describe("登录 2FA 挑战与校验", () => {
  it("未带 2FA 时返回挑战响应且不签发 token", async () => {
    const email = uniqueEmail("totp-challenge");
    const { user, clientHash } = await createTestUser({ email });
    const tokens = await signIn(email, clientHash, `device-${user.uuid}`);
    await activateTotp(tokens.access_token, clientHash);

    const res = await loginWithHeaders(email, clientHash, {
      deviceIdentifier: `device-${user.uuid}`,
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.TwoFactorProviders).toEqual([0, 8]);
    expect(body.TwoFactorProviders2).toEqual({ "0": null, "8": null });
    expect(body.error).toBe("Two factor required.");
    expect(body.access_token).toBeUndefined();
    expect(body.refresh_token).toBeUndefined();
  });

  it("错误验证码失败，正确验证码签发 token，重放失败", async () => {
    const email = uniqueEmail("totp-login");
    const { user, clientHash } = await createTestUser({ email });
    const deviceId = `device-${user.uuid}`;
    const tokens = await signIn(email, clientHash, deviceId);
    const { secret } = await activateTotp(tokens.access_token, clientHash);
    await setTotpLastUsed(user.uuid, 0);

    const wrong = await loginWithHeaders(email, clientHash, {
      deviceIdentifier: deviceId,
      twoFactorProvider: 0,
      twoFactorToken: await wrongTotp(secret),
    });
    expect(wrong.status).toBe(400);
    const wrongBody = (await wrong.json()) as Record<string, unknown>;
    expect(wrongBody.error).toBe("Invalid TOTP code");
    expect(wrongBody.access_token).toBeUndefined();

    const code = await currentTotp(secret);
    const ok = await loginWithHeaders(email, clientHash, {
      deviceIdentifier: deviceId,
      twoFactorProvider: 0,
      twoFactorToken: code,
    });
    expect(ok.status).toBe(200);
    const payload = (await ok.json()) as { access_token?: string };
    expect(typeof payload.access_token).toBe("string");

    const row = await providerRow(user.uuid);
    expect(Number(row?.last_used)).toBeGreaterThan(0);

    // C13：同一时间步重放必须失败。
    const replay = await loginWithHeaders(email, clientHash, {
      deviceIdentifier: deviceId,
      twoFactorProvider: 0,
      twoFactorToken: code,
    });
    expect(replay.status).toBe(400);
    const replayBody = (await replay.json()) as Record<string, unknown>;
    expect(replayBody.error).toBe("Invalid TOTP code");
    expect(replayBody.access_token).toBeUndefined();
  });

  it("登录时 TOTP 尝试超过 10 次/5 分钟返回 429 与 Retry-After", async () => {
    const email = uniqueEmail("totp-login-rate");
    const { user, clientHash } = await createTestUser({ email });
    const deviceId = `device-${user.uuid}`;
    const tokens = await signIn(email, clientHash, deviceId);
    const { secret } = await activateTotp(tokens.access_token, clientHash);
    await deleteRateLimits();
    await setTotpLastUsed(user.uuid, 0);
    const wrong = await wrongTotp(secret);

    for (let i = 0; i < 10; i += 1) {
      const attempt = await loginWithHeaders(email, clientHash, {
        deviceIdentifier: deviceId,
        twoFactorProvider: 0,
        twoFactorToken: wrong,
      });
      expect(attempt.status).toBe(400);
      // 仅清理登录桶，保留 2fa:user 计数以验证用户维度限流。
      await env.DB.prepare("DELETE FROM rate_limits WHERE key LIKE 'login:%'").run();
    }

    const blocked = await loginWithHeaders(email, clientHash, {
      deviceIdentifier: deviceId,
      twoFactorProvider: 0,
      twoFactorToken: wrong,
    });
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("Retry-After")).toMatch(/^\d+$/u);
    await expect(blocked.json()).resolves.toMatchObject({ message: "Too many requests" });
  });
});

describe("恢复码", () => {
  it("get-recover 校验密码并返回恢复码，recover 清除 2FA 后签发 token", async () => {
    const email = uniqueEmail("totp-recover");
    const { user, clientHash } = await createTestUser({ email });
    const tokens = await signIn(email, clientHash, `device-${user.uuid}`);
    await activateTotp(tokens.access_token, clientHash);

    const wrongPassword = await postJson(
      "/api/two-factor/get-recover",
      { masterPasswordHash: "wrong" },
      bearer(tokens.access_token)
    );
    expect(wrongPassword.status).toBe(400);

    const recoverRes = await postJson(
      "/api/two-factor/get-recover",
      { masterPasswordHash: clientHash },
      bearer(tokens.access_token)
    );
    expect(recoverRes.status).toBe(200);
    const recoverBody = (await recoverRes.json()) as { code: string; object: string };
    expect(recoverBody.object).toBe("twoFactorRecover");
    expect(base32Decode(recoverBody.code).length).toBe(20);

    const invalid = await postJson("/api/two-factor/recover", {
      email,
      recoveryCode: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    });
    expect(invalid.status).toBe(400);
    await expect(invalid.json()).resolves.toMatchObject({ message: "Invalid recovery code" });

    const recoverLogin = await postJson("/api/two-factor/recover", {
      email,
      recoveryCode: recoverBody.code,
      deviceIdentifier: `recovery-device-${user.uuid}`,
      deviceName: "recovery-cli",
      deviceType: 24,
    });
    expect(recoverLogin.status).toBe(200);
    const loginPayload = (await recoverLogin.json()) as {
      access_token: string;
      refresh_token: string;
      Key?: string;
      UserDecryptionOptions?: Record<string, unknown>;
    };
    expect(typeof loginPayload.access_token).toBe("string");
    expect(typeof loginPayload.refresh_token).toBe("string");
    expect(loginPayload.UserDecryptionOptions).toMatchObject({ HasMasterPassword: true });

    // 2FA 已清除。
    const list = await get("/api/two-factor", loginPayload.access_token);
    await expect(list.json()).resolves.toMatchObject({ data: [] });

    const userRow = await env.DB.prepare("SELECT totp_recover FROM users WHERE uuid = ?")
      .bind(user.uuid)
      .first<{ totp_recover: string | null }>();
    expect(userRow?.totp_recover).toBeNull();

    // 同一恢复码不可重放。
    const replay = await postJson("/api/two-factor/recover", {
      email,
      recoveryCode: recoverBody.code,
    });
    expect(replay.status).toBe(400);

    // 之后密码登录不再挑战。
    const plainLogin = await loginWithHeaders(email, clientHash, {
      deviceIdentifier: `device-${user.uuid}`,
    });
    expect(plainLogin.status).toBe(200);
  });

  it("缺少设备信息时新建设备，设备标识以 recovery- 开头", async () => {
    const email = uniqueEmail("totp-recover-device");
    const { user, clientHash } = await createTestUser({ email });
    const tokens = await signIn(email, clientHash, `device-${user.uuid}`);
    await activateTotp(tokens.access_token, clientHash);

    const recoverRes = await postJson(
      "/api/two-factor/get-recover",
      { masterPasswordHash: clientHash },
      bearer(tokens.access_token)
    );
    const { code } = (await recoverRes.json()) as { code: string };

    const recoverLogin = await postJson("/api/two-factor/recover", {
      email,
      recoveryCode: code,
    });
    expect(recoverLogin.status).toBe(200);

    const device = await env.DB.prepare(
      "SELECT uuid, name FROM devices WHERE user_uuid = ? AND uuid LIKE 'recovery-%'"
    )
      .bind(user.uuid)
      .first<{ uuid: string; name: string }>();
    expect(device?.uuid).toMatch(/^recovery-/u);
    expect(device?.name).toBeDefined();
  });
});

describe("关闭 2FA", () => {
  it("使用主密码关闭后登录不再挑战，并清理恢复码与 remember 标记", async () => {
    const email = uniqueEmail("totp-disable");
    const { user, clientHash } = await createTestUser({ email });
    const deviceId = `device-${user.uuid}`;
    const tokens = await signIn(email, clientHash, deviceId);
    await activateTotp(tokens.access_token, clientHash);

    await env.DB.prepare("UPDATE devices SET twofactor_remember = ? WHERE user_uuid = ?")
      .bind("remember-token", user.uuid)
      .run();

    const res = await postJson(
      "/api/two-factor/disable",
      { masterPasswordHash: clientHash },
      bearer(tokens.access_token)
    );
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({});

    expect(await providerRow(user.uuid)).toBeNull();
    const userRow = await env.DB.prepare("SELECT totp_recover FROM users WHERE uuid = ?")
      .bind(user.uuid)
      .first<{ totp_recover: string | null }>();
    expect(userRow?.totp_recover).toBeNull();
    const device = await env.DB.prepare("SELECT twofactor_remember FROM devices WHERE uuid = ?")
      .bind(deviceId)
      .first<{ twofactor_remember: string | null }>();
    expect(device?.twofactor_remember).toBeNull();

    const plainLogin = await loginWithHeaders(email, clientHash, { deviceIdentifier: deviceId });
    expect(plainLogin.status).toBe(200);
  });

  it("支持使用 OTP 关闭 2FA", async () => {
    const email = uniqueEmail("totp-disable-otp");
    const { user, clientHash } = await createTestUser({ email });
    const tokens = await signIn(email, clientHash, `device-${user.uuid}`);
    const { secret } = await activateTotp(tokens.access_token, clientHash);

    const res = await postJson(
      "/api/two-factor/disable",
      { otp: await currentTotp(secret) },
      bearer(tokens.access_token)
    );
    expect(res.status).toBe(200);
    expect(await providerRow(user.uuid)).toBeNull();
  });

  it("OTP 尝试超过 10 次/5 分钟返回 429 与 Retry-After", async () => {
    const email = uniqueEmail("totp-disable-rate");
    const { user, clientHash } = await createTestUser({ email });
    const tokens = await signIn(email, clientHash, `device-${user.uuid}`);
    const { secret } = await activateTotp(tokens.access_token, clientHash);
    await deleteRateLimits();
    const auth = bearer(tokens.access_token);
    const wrong = await wrongTotp(secret);

    for (let i = 0; i < 10; i += 1) {
      const attempt = await postJson("/api/two-factor/disable", { otp: wrong }, auth);
      expect(attempt.status).toBe(400);
    }

    const blocked = await postJson("/api/two-factor/disable", { otp: wrong }, auth);
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("Retry-After")).toMatch(/^\d+$/u);

    // 限流不应删除 provider。
    expect(await providerRow(user.uuid)).not.toBeNull();
  });
});

describe("2FA 日志安全", () => {
  it("完整 2FA 流程不把 secret/验证码/恢复码/哈希写入日志", async () => {
    const logs: string[] = [];
    const capture = (...args: unknown[]) => {
      logs.push(args.map((arg) => String(arg)).join(" "));
    };
    const spies = [
      vi.spyOn(console, "log").mockImplementation(capture),
      vi.spyOn(console, "warn").mockImplementation(capture),
      vi.spyOn(console, "error").mockImplementation(capture),
    ];

    try {
      const email = uniqueEmail("totp-logs");
      const { clientHash } = await createTestUser({ email });
      const tokens = await signIn(email, clientHash);
      const setup = await getAuthenticator(tokens.access_token, clientHash);
      const secret = setup.authenticator.key;
      const code = await currentTotp(secret);
      await postJson(
        "/api/two-factor/authenticator",
        { key: secret, token: code, userVerificationToken: setup.userVerificationToken },
        bearer(tokens.access_token)
      );
      const recoverRes = await postJson(
        "/api/two-factor/get-recover",
        { masterPasswordHash: clientHash },
        bearer(tokens.access_token)
      );
      const { code: recoveryCode } = (await recoverRes.json()) as { code: string };
      await postJson("/api/two-factor/recover", { email, recoveryCode });
      await login(email, clientHash, { twoFactorProvider: 0, twoFactorToken: code });

      const joined = logs.join("\n");
      expect(joined).not.toContain(secret);
      expect(joined).not.toContain(code);
      expect(joined).not.toContain(recoveryCode);
      expect(joined).not.toContain(clientHash);
    } finally {
      for (const spy of spies) {
        spy.mockRestore();
      }
    }
  });
});

describe("2FA 认证边界", () => {
  it("受保护 2FA 端点拒绝未认证请求", async () => {
    for (const [method, path] of [
      ["GET", "/api/two-factor"],
      ["POST", "/api/two-factor/get-authenticator"],
      ["POST", "/api/two-factor/authenticator"],
      ["POST", "/api/two-factor/disable"],
      ["POST", "/api/two-factor/get-recover"],
    ] as const) {
      const res = await request(path, {
        method,
        headers: { "Content-Type": "application/json" },
        body: method === "GET" ? undefined : "{}",
      });
      expect(res.status).toBe(401);
    }
  });

  it("PUT 别名与 POST 行为一致", async () => {
    const { clientHash, accessToken } = await totpUser("totp-put");
    const setup = await getAuthenticator(accessToken, clientHash);
    const secret = setup.authenticator.key;
    const code = await currentTotp(secret);

    const res = await putJson(
      "/api/two-factor/authenticator",
      { key: secret, token: code, userVerificationToken: setup.userVerificationToken },
      accessToken
    );
    expect(res.status).toBe(200);

    const disable = await putJson(
      "/api/two-factor/disable",
      { masterPasswordHash: clientHash },
      accessToken
    );
    expect(disable.status).toBe(200);
  });
});
