import { env } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppEnv } from "../src/env";
import { app } from "../src/app";
import { login, readTokenPayload } from "./helpers/http";
import { createTestUser } from "./helpers/users";

const ORIGIN = "https://cloudwarden.test";

/** 邮件已配置的绑定视图；仅覆盖字符串变量，D1/R2 等绑定沿用测试环境。 */
const MAIL_ENV = {
  ...env,
  MAIL_ENABLED: "true",
  RESEND_API_KEY: "re_test",
  MAIL_FROM: "Cloudwarden <noreply@example.com>",
} as unknown as AppEnv["Bindings"];

function uniqueEmail(prefix: string): string {
  return `${prefix}-${crypto.randomUUID()}@example.com`;
}

async function inviteRequest(token: string, email: string): Promise<Response> {
  return await app.request(
    `${ORIGIN}/api/emergency-access/invite`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ email, type: 0, waitTimeDays: 7 }),
    },
    MAIL_ENV
  );
}

function okFetch(): ReturnType<typeof vi.fn> {
  return vi.fn(
    async () =>
      new Response(JSON.stringify({ id: "email_123" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
  );
}

async function tokenFor(email: string): Promise<string> {
  const account = await createTestUser({ email });
  const tokens = await readTokenPayload(
    await login(account.user.email, account.clientHash, {
      deviceIdentifier: `device-${crypto.randomUUID()}`,
    })
  );
  return tokens.access_token;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("F-07 emergency invite must not reveal registered emails", () => {
  it("accepts invites for unregistered addresses and does not echo emails", async () => {
    vi.stubGlobal("fetch", okFetch());
    const grantorEmail = uniqueEmail("f07-grantor");
    const token = await tokenFor(grantorEmail);

    const unknownEmail = uniqueEmail("f07-unknown");
    const knownEmail = uniqueEmail("f07-known");
    await tokenFor(knownEmail);

    // 未注册邮箱：不再 400，避免"存在/不存在"差分。
    const unknownInvite = await inviteRequest(token, unknownEmail);
    expect(unknownInvite.status).toBe(200);

    // 已注册邮箱：同样 200。
    const knownInvite = await inviteRequest(token, knownEmail);
    expect(knownInvite.status).toBe(200);

    // 重复邀请的报错不得回显邮箱，也不得出现"does not exist"。
    const duplicate = await inviteRequest(token, knownEmail);
    const duplicateText = await duplicate.text();
    expect(duplicate.status).toBe(400);
    expect(duplicateText).not.toContain(knownEmail);
    expect(duplicateText.toLowerCase()).not.toContain("does not exist");

    // 两份邀请都应出现在 trusted 列表（未注册的以 email 占位）。
    const list = await app.request(
      `${ORIGIN}/api/emergency-access/trusted`,
      { headers: { Authorization: `Bearer ${token}` } },
      MAIL_ENV
    );
    expect(list.status).toBe(200);
    const body = (await list.json()) as { data: Array<Record<string, unknown>> };
    const emails = body.data.map((item) => item.email);
    expect(emails).toContain(unknownEmail);
    expect(emails).toContain(knownEmail);
  });

  it("redacts upstream provider errors when the invite mail fails", async () => {
    const providerMessage = "Invalid `to` field. Please use our testing email address.";
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ statusCode: 403, message: providerMessage }), {
            status: 403,
            headers: { "Content-Type": "application/json" },
          })
      )
    );
    const token = await tokenFor(uniqueEmail("f07-mailfail"));

    const res = await inviteRequest(token, uniqueEmail("f07-mailfail-target"));
    expect(res.status).toBe(503);
    const text = await res.text();
    expect(text).not.toContain(providerMessage);
    expect(text.toLowerCase()).not.toContain("invalid `to` field");
  });
});
