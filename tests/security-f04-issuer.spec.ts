import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { signAccessToken } from "../src/lib/jwt";
import { login, readTokenPayload, request, TEST_ORIGIN } from "./helpers/http";
import { createTestUser } from "./helpers/users";

function uniqueEmail(prefix: string): string {
  return `${prefix}-${crypto.randomUUID()}@example.com`;
}

function claimsFor(user: { uuid: string; security_stamp: string }, now: number): {
  sub: string;
  iat: number;
  nbf: number;
  exp: number;
  sstamp: string;
} {
  return {
    sub: user.uuid,
    iat: now,
    nbf: now,
    exp: now + 3600,
    sstamp: user.security_stamp,
  };
}

describe("F-04 access tokens must carry the login issuer", () => {
  it("rejects a validly-signed token issued for another purpose", async () => {
    const account = await createTestUser({ email: uniqueEmail("f04-issuer") });
    const now = Math.floor(Date.now() / 1000);

    // 同一 JWT_SECRET 下，send/register 等 issuer 的令牌不应通过 Bearer 鉴权。
    const forged = await signAccessToken(
      claimsFor(account.user, now),
      env.JWT_SECRET,
      `${TEST_ORIGIN}|send`
    );

    const res = await request("/api/accounts/profile", {
      headers: { Authorization: `Bearer ${forged}` },
    });
    expect(res.status).toBe(401);
  });

  it("still accepts a token from the login issuer", async () => {
    const account = await createTestUser({ email: uniqueEmail("f04-login") });
    const tokens = await readTokenPayload(
      await login(account.user.email, account.clientHash, {
        deviceIdentifier: `device-${crypto.randomUUID()}`,
      })
    );

    const res = await request("/api/accounts/profile", {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    expect(res.status).toBe(200);
    const profile = (await res.json()) as { email?: string };
    expect(profile.email).toBe(account.user.email);
  });

  it("rejects a token whose issuer is missing", async () => {
    const account = await createTestUser({ email: uniqueEmail("f04-noiss") });
    const now = Math.floor(Date.now() / 1000);
    const claims = claimsFor(account.user, now);

    // 直接构造无 iss 的 payload（签名正确），旧实现会接受。
    const header = btoa(JSON.stringify({ alg: "HS256", typ: "JWT" }))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/u, "");
    const payload = btoa(JSON.stringify(claims)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/u, "");
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(env.JWT_SECRET),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    const signature = new Uint8Array(
      await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${header}.${payload}`))
    );
    const encodedSignature = btoa(String.fromCharCode(...signature))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/u, "");
    const token = `${header}.${payload}.${encodedSignature}`;

    const res = await request("/api/accounts/profile", {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(401);
  });
});
