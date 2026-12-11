import { env } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppEnv } from "../src/env";
import { app } from "../src/app";
import { signAccessToken } from "../src/lib/jwt";
import { login, readTokenPayload } from "./helpers/http";
import { createTestUser, type TestUser } from "./helpers/users";

const ORIGIN = "https://cloudwarden.test";

/** 已配置邮件（Resend）的绑定视图；D1/R2 等绑定沿用测试环境。 */
const MAIL_ENV = {
  ...env,
  MAIL_ENABLED: "true",
  RESEND_API_KEY: "re_test",
  MAIL_FROM: "Cloudwarden <noreply@example.com>",
} as unknown as AppEnv["Bindings"];

interface CapturedMail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

function uniqueEmail(prefix: string): string {
  return `${prefix}-${crypto.randomUUID()}@example.com`;
}

function stubResend(): { fetchMock: ReturnType<typeof vi.fn>; sent: CapturedMail[] } {
  const sent: CapturedMail[] = [];
  const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)) as CapturedMail);
    return new Response(JSON.stringify({ id: "email_123" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
  return { fetchMock, sent };
}

function extractAction(text: string, route: string): { userId: string; token: string } {
  const match = new RegExp(`(https?://[^\\s]+#/${route}\\?[^\\s]+)`).exec(text);
  if (!match) {
    throw new Error(`mail text does not contain ${route} link: ${text}`);
  }
  // 控制台是 HashRouter：#/route?userId=...&token=...，查询串在 fragment 内。
  const params = new URLSearchParams(match[1]!.split("?")[1] ?? "");
  const userId = params.get("userId");
  const token = params.get("token");
  if (!userId || !token) {
    throw new Error("mail link is missing userId/token");
  }
  return { userId, token };
}

async function accountWithToken(email: string): Promise<{ account: TestUser; token: string }> {
  const account = await createTestUser({ email });
  const tokens = await readTokenPayload(
    await login(account.user.email, account.clientHash, {
      deviceIdentifier: `device-${crypto.randomUUID()}`,
    })
  );
  return { account, token: tokens.access_token };
}

async function call(
  path: string,
  token: string | undefined,
  body: Record<string, unknown>,
  bindings: AppEnv["Bindings"] = MAIL_ENV
): Promise<Response> {
  return await app.request(
    `${ORIGIN}${path}`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    },
    bindings
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("F-17 verify-email flow", () => {
  it("sends a link, verifies the address once and is idempotent", async () => {
    const { fetchMock, sent } = stubResend();
    vi.stubGlobal("fetch", fetchMock);

    const { account, token } = await accountWithToken(uniqueEmail("f17-verify"));
    const before = await env.DB.prepare("SELECT verified_at FROM users WHERE uuid = ?")
      .bind(account.user.uuid)
      .first<{ verified_at: string | null }>();
    expect(before?.verified_at).toBeNull();

    const sentRes = await call("/api/accounts/verify-email", token, {});
    expect(sentRes.status).toBe(204);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe(account.user.email);

    const { userId, token: actionToken } = extractAction(sent[0]!.text, "verify-email");
    expect(userId).toBe(account.user.uuid);

    const confirm = await call("/api/accounts/verify-email-token", undefined, {
      userId,
      token: actionToken,
    });
    expect(confirm.status).toBe(204);

    const after = await env.DB.prepare("SELECT verified_at FROM users WHERE uuid = ?")
      .bind(account.user.uuid)
      .first<{ verified_at: string | null }>();
    expect(after?.verified_at).not.toBeNull();

    // 已验证账号再次请求：204 且不再发信。
    const again = await call("/api/accounts/verify-email", token, {});
    expect(again.status).toBe(204);
    expect(sent).toHaveLength(1);

    // 重复消费：幂等 204。
    const replay = await call("/api/accounts/verify-email-token", undefined, {
      userId,
      token: actionToken,
    });
    expect(replay.status).toBe(204);
  });

  it("rejects a token minted for another purpose", async () => {
    vi.stubGlobal("fetch", stubResend().fetchMock);
    const { account } = await accountWithToken(uniqueEmail("f17-crosspurpose"));
    const { token: accessToken } = await accountWithToken(uniqueEmail("f17-crosspurpose-2"));

    const res = await call("/api/accounts/verify-email-token", undefined, {
      userId: account.user.uuid,
      token: accessToken,
    });
    expect(res.status).toBe(400);
  });

  it("reports a clear error when mail is not configured", async () => {
    const { token } = await accountWithToken(uniqueEmail("f17-nomail"));
    const res = await call("/api/accounts/verify-email", token, {}, env as unknown as AppEnv["Bindings"]);
    expect(res.status).toBe(400);
    const body = (await res.json()) as { message?: string };
    expect(body.message).toContain("Email is not configured");
  });
});

describe("F-17 delete-recover flow", () => {
  it("sends a recovery link that deletes the account once", async () => {
    const { fetchMock, sent } = stubResend();
    vi.stubGlobal("fetch", fetchMock);

    const { account } = await accountWithToken(uniqueEmail("f17-delete"));

    const sentRes = await call("/api/accounts/delete-recover", undefined, {
      email: account.user.email,
    });
    expect(sentRes.status).toBe(204);
    expect(sent).toHaveLength(1);

    const { userId, token } = extractAction(sent[0]!.text, "recover-delete");
    expect(userId).toBe(account.user.uuid);

    const deleted = await call("/api/accounts/delete-recover-token", undefined, {
      userId,
      token,
    });
    expect(deleted.status).toBe(204);

    const row = await env.DB.prepare("SELECT uuid FROM users WHERE uuid = ?")
      .bind(account.user.uuid)
      .first();
    expect(row).toBeNull();

    const sessions = await env.DB.prepare(
      "SELECT COUNT(*) AS count FROM sessions WHERE user_uuid = ?"
    )
      .bind(account.user.uuid)
      .first<{ count: number }>();
    expect(sessions?.count).toBe(0);

    // 账号已不存在，重放失败。
    const replay = await call("/api/accounts/delete-recover-token", undefined, {
      userId,
      token,
    });
    expect(replay.status).toBe(400);
  });

  it("does not reveal whether an email is registered and does not send mail", async () => {
    const { fetchMock, sent } = stubResend();
    vi.stubGlobal("fetch", fetchMock);

    const res = await call("/api/accounts/delete-recover", undefined, {
      email: uniqueEmail("f17-unknown"),
    });
    expect(res.status).toBe(204);
    expect(sent).toHaveLength(0);
  });

  it("cannot delete a different user with a valid token", async () => {
    const { fetchMock, sent } = stubResend();
    vi.stubGlobal("fetch", fetchMock);

    const victim = await accountWithToken(uniqueEmail("f17-victim"));
    await accountWithToken(uniqueEmail("f17-other"));

    await call("/api/accounts/delete-recover", undefined, {
      email: victim.account.user.email,
    });
    const { token } = extractAction(sent[0]!.text, "recover-delete");
    const other = await env.DB.prepare(
      "SELECT uuid FROM users WHERE email LIKE 'f17-other-%' ORDER BY created_at DESC LIMIT 1"
    ).first<{ uuid: string }>();

    const res = await call("/api/accounts/delete-recover-token", undefined, {
      userId: other!.uuid,
      token,
    });
    expect(res.status).toBe(400);

    const victimRow = await env.DB.prepare("SELECT uuid FROM users WHERE uuid = ?")
      .bind(victim.account.user.uuid)
      .first();
    expect(victimRow).not.toBeNull();
  });

  it("returns 204 even when mail delivery fails (no existence oracle)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ statusCode: 500, message: "provider down" }), {
            status: 500,
            headers: { "Content-Type": "application/json" },
          })
      )
    );

    const { account } = await accountWithToken(uniqueEmail("f17-maildown"));
    const res = await call("/api/accounts/delete-recover", undefined, {
      email: account.user.email,
    });
    expect(res.status).toBe(204);
  });

  it("rejects an expired recovery token", async () => {
    const { account } = await accountWithToken(uniqueEmail("f17-expired"));
    const now = Math.floor(Date.now() / 1000);
    const expired = await signAccessToken(
      {
        sub: account.user.uuid,
        iat: now - 3600,
        nbf: now - 3600,
        exp: now - 60,
        purpose: "delete-recover",
        email: account.user.email,
      },
      env.JWT_SECRET,
      `${ORIGIN}|delete-recover`
    );

    const res = await call("/api/accounts/delete-recover-token", undefined, {
      userId: account.user.uuid,
      token: expired,
    });
    expect(res.status).toBe(400);
  });

  it("rejects delete-recover-token when the token is already deleted", async () => {
    const res = await call("/api/accounts/delete-recover-token", undefined, {
      userId: crypto.randomUUID(),
      token: "not-a-jwt",
    });
    expect(res.status).toBe(400);
  });
});
