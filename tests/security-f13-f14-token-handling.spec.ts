import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { signAccessToken } from "../src/lib/jwt";
import { login, readTokenPayload, request, TEST_ORIGIN } from "./helpers/http";
import { createTestUser } from "./helpers/users";

function uniqueEmail(prefix: string): string {
  return `${prefix}-${crypto.randomUUID()}@example.com`;
}

async function freshToken(): Promise<{ token: string; email: string; sstamp: string }> {
  const email = uniqueEmail("f13f14");
  const account = await createTestUser({ email });
  const tokens = await readTokenPayload(
    await login(account.user.email, account.clientHash, {
      deviceIdentifier: `device-${crypto.randomUUID()}`,
    })
  );
  return {
    token: tokens.access_token,
    email,
    sstamp: account.user.security_stamp,
  };
}

describe("F-14 Authorization scheme is case-insensitive", () => {
  it.each(["bearer", "BEARER", "bEaReR"])(
    "accepts the %s scheme",
    async (scheme) => {
      const { token, email } = await freshToken();
      const res = await request("/api/accounts/profile", {
        headers: { Authorization: `${scheme} ${token}` },
      });
      expect(res.status).toBe(200);
      const profile = (await res.json()) as { email?: string };
      expect(profile.email).toBe(email);
    }
  );

  it("accepts extra whitespace between scheme and token", async () => {
    const { token } = await freshToken();
    const res = await request("/api/accounts/profile", {
      headers: { Authorization: `Bearer   ${token}` },
    });
    expect(res.status).toBe(200);
  });

  it("still rejects a non-bearer scheme", async () => {
    const { token } = await freshToken();
    const res = await request("/api/accounts/profile", {
      headers: { Authorization: `Basic ${token}` },
    });
    expect(res.status).toBe(401);
  });
});

describe("F-13 security_stamp comparison", () => {
  it("rejects a token whose sstamp differs even at the same length", async () => {
    const { email, sstamp } = await freshToken();
    const now = Math.floor(Date.now() / 1000);
    const user = await env.DB.prepare("SELECT uuid FROM users WHERE email = ?")
      .bind(email)
      .first<{ uuid: string }>();
    expect(user).not.toBeNull();

    const wrongStamp = sstamp.replace(/[0-9a-f]/gu, (char) => (char === "0" ? "1" : "0"));
    const token = await signAccessToken(
      { sub: user!.uuid, iat: now, nbf: now, exp: now + 3600, sstamp: wrongStamp },
      env.JWT_SECRET,
      `${TEST_ORIGIN}|login`
    );

    const res = await request("/api/accounts/profile", {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(401);
  });

  it("accepts the matching sstamp", async () => {
    const { email, sstamp } = await freshToken();
    const now = Math.floor(Date.now() / 1000);
    const user = await env.DB.prepare("SELECT uuid FROM users WHERE email = ?")
      .bind(email)
      .first<{ uuid: string }>();

    const token = await signAccessToken(
      { sub: user!.uuid, iat: now, nbf: now, exp: now + 3600, sstamp },
      env.JWT_SECRET,
      `${TEST_ORIGIN}|login`
    );

    const res = await request("/api/accounts/profile", {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);
  });
});
