import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import {
  get,
  login,
  postForm,
  postJson,
  readTokenPayload,
} from "./helpers/http";
import { bearer, deleteRateLimits, signIn, uniqueEmail } from "./helpers/m3";
import { computeClientHash, createTestUser } from "./helpers/users";

beforeEach(async () => {
  // 测试文件共享 D1 存储，逐用例清空限流计数以保证确定性。
  await deleteRateLimits();
});

async function userRow(uuid: string): Promise<Record<string, unknown> | null> {
  return await env.DB.prepare(
    `SELECT password_hash, password_hint, key, private_key, public_key, security_stamp,
            client_kdf_type, client_kdf_iter, client_kdf_memory, client_kdf_parallelism
       FROM users WHERE uuid = ?`
  )
    .bind(uuid)
    .first<Record<string, unknown>>();
}

describe("POST /api/accounts/verify-password", () => {
  it("正确主密码哈希返回 200 空对象", async () => {
    const email = uniqueEmail("verify-password");
    const { clientHash } = await createTestUser({ email });
    const tokens = await signIn(email, clientHash);

    const res = await postJson(
      "/api/accounts/verify-password",
      { masterPasswordHash: clientHash },
      bearer(tokens.access_token)
    );

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({});
  });

  it("错误哈希返回 400，未认证返回 401", async () => {
    const email = uniqueEmail("verify-password-wrong");
    const { clientHash } = await createTestUser({ email });
    const tokens = await signIn(email, clientHash);

    const wrong = await postJson(
      "/api/accounts/verify-password",
      { masterPasswordHash: "wrong-hash" },
      bearer(tokens.access_token)
    );
    expect(wrong.status).toBe(400);
    await expect(wrong.json()).resolves.toMatchObject({ message: "Invalid password" });

    const unauthenticated = await postJson("/api/accounts/verify-password", {
      masterPasswordHash: clientHash,
    });
    expect(unauthenticated.status).toBe(401);
  });
});

describe("POST /api/accounts/password", () => {
  it("修改密码后旧密码失败、新密码成功，并轮换安全戳与撤销会话", async () => {
    const email = uniqueEmail("password-change");
    const { user, clientHash } = await createTestUser({ email });
    const tokens = await signIn(email, clientHash, `device-${user.uuid}`);
    const newHash = await computeClientHash(email, "new-password", 100_000);
    const before = await userRow(user.uuid);

    const res = await postJson(
      "/api/accounts/password",
      {
        masterPasswordHash: clientHash,
        newMasterPasswordHash: newHash,
        key: "new-encrypted-user-key",
      },
      bearer(tokens.access_token)
    );

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({});

    const after = await userRow(user.uuid);
    expect(after?.password_hash).not.toBe(before?.password_hash);
    expect(after?.key).toBe("new-encrypted-user-key");
    expect(after?.security_stamp).not.toBe(before?.security_stamp);

    // C3：旧 access token 因安全戳变化失效。
    expect((await get("/api/accounts/profile", tokens.access_token)).status).toBe(401);
    // C4：旧 refresh token 因会话撤销返回 invalid_grant。
    const refresh = await postForm("/identity/connect/token", {
      grant_type: "refresh_token",
      refresh_token: tokens.refresh_token,
      client_id: "cli",
    });
    expect(refresh.status).toBe(400);
    await expect(refresh.json()).resolves.toEqual({ error: "invalid_grant" });

    // C2：旧密码失败，新密码成功。
    const oldLogin = await login(email, clientHash, {
      deviceIdentifier: `device-${user.uuid}`,
    });
    expect(oldLogin.status).toBe(400);

    const newLogin = await login(email, newHash, {
      deviceIdentifier: `device-${user.uuid}`,
    });
    expect(newLogin.status).toBe(200);
    const payload = await readTokenPayload(newLogin);
    expect(payload.Key).toBe("new-encrypted-user-key");
  });

  it("接受 newPasswordHash 别名并拒绝错误旧密码/缺失新 key", async () => {
    const email = uniqueEmail("password-alias");
    const { clientHash } = await createTestUser({ email });
    const tokens = await signIn(email, clientHash);
    const auth = bearer(tokens.access_token);
    const newHash = await computeClientHash(email, "another-password", 100_000);

    const wrongOld = await postJson(
      "/api/accounts/password",
      { masterPasswordHash: "nope", newPasswordHash: newHash, key: "k" },
      auth
    );
    expect(wrongOld.status).toBe(400);

    const missingKey = await postJson(
      "/api/accounts/password",
      { masterPasswordHash: clientHash, newPasswordHash: newHash },
      auth
    );
    expect(missingKey.status).toBe(400);

    const ok = await postJson(
      "/api/accounts/password",
      { masterPasswordHash: clientHash, newPasswordHash: newHash, key: "alias-key" },
      auth
    );
    expect(ok.status).toBe(200);
  });
});

describe("POST /api/accounts/kdf", () => {
  it("更新 KDF 参数后 prelogin 返回新值且新密码可登录", async () => {
    const email = uniqueEmail("kdf-change");
    const { clientHash } = await createTestUser({ email });
    const tokens = await signIn(email, clientHash);
    const newHash = await computeClientHash(email, "kdf-password", 100_000);

    const res = await postJson(
      "/api/accounts/kdf",
      {
        masterPasswordHash: clientHash,
        newMasterPasswordHash: newHash,
        kdfType: 0,
        kdfIterations: 123_456,
        kdfMemory: null,
        kdfParallelism: null,
      },
      bearer(tokens.access_token)
    );
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({});

    const prelogin = await postJson("/identity/accounts/prelogin", { email });
    await expect(prelogin.json()).resolves.toMatchObject({
      kdf: 0,
      kdfIterations: 123_456,
    });

    expect((await get("/api/accounts/profile", tokens.access_token)).status).toBe(401);
    const loginRes = await login(email, newHash, {
      deviceIdentifier: `device-${crypto.randomUUID()}`,
    });
    expect(loginRes.status).toBe(200);
  });

  it("支持切换到 Argon2id 参数", async () => {
    const email = uniqueEmail("kdf-argon2");
    const { clientHash } = await createTestUser({ email });
    const tokens = await signIn(email, clientHash);
    const newHash = await computeClientHash(email, "argon-password", 100_000);

    const res = await postJson(
      "/api/accounts/kdf",
      {
        masterPasswordHash: clientHash,
        newMasterPasswordHash: newHash,
        kdfType: 1,
        kdfIterations: 3,
        kdfMemory: 65_536,
        kdfParallelism: 4,
      },
      bearer(tokens.access_token)
    );
    expect(res.status).toBe(200);

    const prelogin = await postJson("/identity/accounts/prelogin", { email });
    await expect(prelogin.json()).resolves.toMatchObject({
      kdf: 1,
      kdfIterations: 3,
      kdfMemory: 65_536,
      kdfParallelism: 4,
    });
  });

  it("KDF 越界返回 400 且不修改数据", async () => {
    const email = uniqueEmail("kdf-range");
    const { user, clientHash } = await createTestUser({ email });
    const tokens = await signIn(email, clientHash);
    const auth = bearer(tokens.access_token);
    const newHash = await computeClientHash(email, "range-password", 100_000);
    const before = await userRow(user.uuid);

    const cases: Array<Record<string, unknown>> = [
      { kdfType: 0, kdfIterations: 50_000 },
      { kdfType: 0, kdfIterations: 2_000_001 },
      { kdfType: 1, kdfIterations: 1, kdfMemory: 65_536, kdfParallelism: 4 },
      { kdfType: 1, kdfIterations: 3, kdfMemory: 4_096, kdfParallelism: 4 },
      { kdfType: 1, kdfIterations: 3, kdfMemory: 65_536, kdfParallelism: 17 },
      { kdfType: 9, kdfIterations: 100_000 },
    ];

    for (const kdf of cases) {
      const res = await postJson(
        "/api/accounts/kdf",
        {
          masterPasswordHash: clientHash,
          newMasterPasswordHash: newHash,
          ...kdf,
        },
        auth
      );
      expect(res.status).toBe(400);
    }

    const after = await userRow(user.uuid);
    expect(after).toEqual(before);
  });
});

describe("POST /api/accounts/keys", () => {
  it("更新 encrypted private/public key 并在 profile 中返回新值", async () => {
    const email = uniqueEmail("keys");
    const { user, clientHash } = await createTestUser({
      email,
      privateKey: null,
      publicKey: null,
    });
    const tokens = await signIn(email, clientHash);

    const res = await postJson(
      "/api/accounts/keys",
      { encryptedPrivateKey: "new-private-key", publicKey: "new-public-key" },
      bearer(tokens.access_token)
    );
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ object: "keys" });

    const profile = await get("/api/accounts/profile", tokens.access_token);
    await expect(profile.json()).resolves.toMatchObject({ privateKey: "new-private-key" });

    const row = await userRow(user.uuid);
    expect(row?.private_key).toBe("new-private-key");
    expect(row?.public_key).toBe("new-public-key");
  });

  it("兼容 accountKeys 新结构，并拒绝空请求", async () => {
    const email = uniqueEmail("keys-account");
    const { clientHash } = await createTestUser({
      email,
      privateKey: null,
      publicKey: null,
    });
    const tokens = await signIn(email, clientHash);
    const auth = bearer(tokens.access_token);

    const res = await postJson(
      "/api/accounts/keys",
      {
        accountKeys: {
          userKeyEncryptedAccountPrivateKey: "account-private",
          accountPublicKey: "account-public",
        },
      },
      auth
    );
    expect(res.status).toBe(200);

    const profile = await get("/api/accounts/profile", tokens.access_token);
    await expect(profile.json()).resolves.toMatchObject({ privateKey: "account-private" });

    const row = await env.DB.prepare("SELECT public_key FROM users WHERE email = ?")
      .bind(email)
      .first<{ public_key: string }>();
    expect(row?.public_key).toBe("account-public");

    const empty = await postJson("/api/accounts/keys", {}, auth);
    expect(empty.status).toBe(400);
  });
});

describe("POST /api/accounts/security-stamp", () => {
  it("轮换安全戳并撤销会话，旧 token 与 refresh 均失效", async () => {
    const email = uniqueEmail("security-stamp");
    const { user, clientHash } = await createTestUser({ email });
    const tokens = await signIn(email, clientHash, `device-${user.uuid}`);
    const before = await userRow(user.uuid);

    const res = await postJson(
      "/api/accounts/security-stamp",
      { masterPasswordHash: clientHash },
      bearer(tokens.access_token)
    );
    expect(res.status).toBe(204);

    const after = await userRow(user.uuid);
    expect(after?.security_stamp).not.toBe(before?.security_stamp);

    expect((await get("/api/accounts/profile", tokens.access_token)).status).toBe(401);
    const devices = await env.DB.prepare("SELECT COUNT(*) AS count FROM devices WHERE user_uuid = ?")
      .bind(user.uuid)
      .first<{ count: number }>();
    expect(devices?.count).toBe(0);

    const refresh = await postForm("/identity/connect/token", {
      grant_type: "refresh_token",
      refresh_token: tokens.refresh_token,
      client_id: "cli",
    });
    expect(refresh.status).toBe(400);
    await expect(refresh.json()).resolves.toEqual({ error: "invalid_grant" });
  });
});

describe("POST /api/accounts/password-hint", () => {
  it("校验密码后保存提示", async () => {
    const email = uniqueEmail("hint");
    const { user, clientHash } = await createTestUser({ email });
    const tokens = await signIn(email, clientHash);

    const res = await postJson(
      "/api/accounts/password-hint",
      { masterPasswordHash: clientHash, hint: "第一只宠物的名字" },
      bearer(tokens.access_token)
    );
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({});

    const row = await userRow(user.uuid);
    expect(row?.password_hint).toBe("第一只宠物的名字");
  });

  it("拒绝错误密码与超长提示，并兼容仅 hint 的旧请求体", async () => {
    const email = uniqueEmail("hint-invalid");
    const { user, clientHash } = await createTestUser({ email });
    const tokens = await signIn(email, clientHash);
    const auth = bearer(tokens.access_token);

    const wrong = await postJson(
      "/api/accounts/password-hint",
      { masterPasswordHash: "wrong", hint: "x" },
      auth
    );
    expect(wrong.status).toBe(400);

    // 兼容 `{hint}`：依赖 Bearer 会话鉴权（认证本身已由主密码获得）。
    const onlyHint = await postJson(
      "/api/accounts/password-hint",
      { hint: "only hint" },
      auth
    );
    expect(onlyHint.status).toBe(200);

    const tooLong = await postJson(
      "/api/accounts/password-hint",
      { masterPasswordHash: clientHash, hint: "x".repeat(51) },
      auth
    );
    expect(tooLong.status).toBe(400);

    const row = await userRow(user.uuid);
    expect(row?.password_hint).toBe("only hint");
  });
});
