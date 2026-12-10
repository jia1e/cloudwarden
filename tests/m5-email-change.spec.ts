import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { sha256Hex } from "../src/lib/crypto";
import { createTestUser, computeClientHash } from "./helpers/users";
import { bearer, loginWithHeaders, signIn, uniqueEmail } from "./helpers/m3";
import { get, postJson, request } from "./helpers/http";
import { normalizeEmail } from "../src/services/users";

describe("邮箱修改", () => {
  it("邮件未配置时拒绝发送验证码", async () => {
    const email = uniqueEmail("email-token-disabled");
    const { clientHash } = await createTestUser({ email });
    const tokens = await signIn(email, clientHash);

    const res = await postJson(
      "/api/accounts/email-token",
      { masterPasswordHash: clientHash, newEmail: uniqueEmail("new-email") },
      bearer(tokens.access_token)
    );
    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({
      message: "Email is not configured on this server",
    });
  });

  it("校验验证码后原子更新邮箱、密码哈希与账户 key，并撤销会话", async () => {
    const email = uniqueEmail("email-change");
    const newEmail = uniqueEmail("email-change-new");
    const { user, clientHash, plainPassword } = await createTestUser({ email });
    const tokens = await signIn(email, clientHash);

    const code = "123456";
    const tokenHash = await sha256Hex(`${env.PASSWORD_PEPPER}:${user.uuid}:${code}`);
    await env.DB.prepare(
      `UPDATE users
          SET email_new = ?, email_new_token = ?, email_new_expires_at = ?,
              email_new_attempts = 0
        WHERE uuid = ?`
    )
      .bind(
        normalizeEmail(newEmail),
        tokenHash,
        new Date(Date.now() + 30 * 60 * 1000).toISOString(),
        user.uuid
      )
      .run();

    const newMasterPasswordHash = await computeClientHash(newEmail, plainPassword, 100_000);
    const res = await postJson(
      "/api/accounts/email",
      {
        masterPasswordHash: clientHash,
        newEmail,
        newMasterPasswordHash,
        key: "reencrypted-user-key",
        token: code,
      },
      bearer(tokens.access_token)
    );
    expect(res.status).toBe(204);

    const row = await env.DB.prepare(
      `SELECT email, key, email_new, email_new_token, verified_at
         FROM users WHERE uuid = ?`
    )
      .bind(user.uuid)
      .first<Record<string, unknown>>();
    expect(row?.email).toBe(normalizeEmail(newEmail));
    expect(row?.key).toBe("reencrypted-user-key");
    expect(row?.email_new).toBeNull();
    expect(row?.email_new_token).toBeNull();
    expect(row?.verified_at).not.toBeNull();

    // 旧 access token 因 security-stamp 轮换立即失效。
    expect((await get("/api/accounts/profile", tokens.access_token)).status).toBe(401);

    // 新邮箱 + 新 masterPasswordHash 可以登录。
    const next = await signIn(newEmail, newMasterPasswordHash);
    expect(next.access_token).toBeTruthy();

    // 旧邮箱不能再登录。
    const oldLogin = await loginWithHeaders(email, clientHash);
    expect(oldLogin.status).toBe(400);
  });

  it("错误验证码会计入尝试次数", async () => {
    const email = uniqueEmail("email-change-wrong");
    const newEmail = uniqueEmail("email-change-wrong-new");
    const { user, clientHash } = await createTestUser({ email });
    const tokens = await signIn(email, clientHash);
    const tokenHash = await sha256Hex(`${env.PASSWORD_PEPPER}:${user.uuid}:654321`);
    await env.DB.prepare(
      `UPDATE users
          SET email_new = ?, email_new_token = ?, email_new_expires_at = ?,
              email_new_attempts = 0
        WHERE uuid = ?`
    )
      .bind(
        normalizeEmail(newEmail),
        tokenHash,
        new Date(Date.now() + 30 * 60 * 1000).toISOString(),
        user.uuid
      )
      .run();

    const res = await postJson(
      "/api/accounts/email",
      {
        masterPasswordHash: clientHash,
        newEmail,
        newMasterPasswordHash: await computeClientHash(newEmail, "password123", 100_000),
        key: "reencrypted-user-key",
        token: "123456",
      },
      bearer(tokens.access_token)
    );
    expect(res.status).toBe(400);
    const row = await env.DB.prepare("SELECT email_new_attempts FROM users WHERE uuid = ?")
      .bind(user.uuid)
      .first<{ email_new_attempts: number }>();
    expect(row?.email_new_attempts).toBe(1);
  });
});

describe("删除账户", () => {
  it("DELETE /api/accounts 需要主密码并删除用户", async () => {
    const email = uniqueEmail("delete-account");
    const { user, clientHash } = await createTestUser({ email });
    const tokens = await signIn(email, clientHash);

    const del = await request("/api/accounts", {
      method: "DELETE",
      headers: { "Content-Type": "application/json", ...bearer(tokens.access_token) },
      body: JSON.stringify({ masterPasswordHash: clientHash }),
    });
    expect([200, 204]).toContain(del.status);

    const row = await env.DB.prepare("SELECT uuid FROM users WHERE uuid = ?").bind(user.uuid).first();
    expect(row).toBeNull();
  });
});
