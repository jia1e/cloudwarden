import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import {
  corsOrigin,
  isRegistrationDisabled,
  isSignupAllowed,
  isSignupDomainAllowed,
  rateLimitConfig,
} from "../src/lib/config";
import { hashPasswordForStorage, verifyPasswordHash } from "../src/lib/crypto";
import { signAccessToken } from "../src/lib/jwt";
import { insertUser } from "../src/services/users";
import { get, postForm, TEST_ORIGIN } from "./helpers/http";
import { createTestUser, computeClientHash } from "./helpers/users";

const e = env as unknown as Record<string, string | undefined>;
const cfg = (overrides: Record<string, string | undefined> = {}) =>
  ({ ...e, ...overrides }) as never;

describe("P1 configuration", () => {
  it("parses signup switches and domain allowlist", () => {
    expect(isRegistrationDisabled(cfg({ SIGNUPS_ALLOWED: "false" }))).toBe(true);
    expect(isRegistrationDisabled(cfg({ SIGNUPS_ALLOWED: "true" }))).toBe(false);
    expect(isRegistrationDisabled(cfg({ SIGNUPS_ALLOWED: "" }))).toBe(false);

    const base = { ...e, SIGNUPS_ALLOWED: "true" } as Record<string, string | undefined>;
    expect(isSignupAllowed(cfg({ ...base, SIGNUPS_DOMAINS_WHITELIST: "" }), "a@b.com")).toBe(true);
    expect(isSignupAllowed(cfg({ ...base, SIGNUPS_DOMAINS_WHITELIST: "*" }), "a@b.com")).toBe(true);
    expect(isSignupDomainAllowed(cfg({ ...base, SIGNUPS_DOMAINS_WHITELIST: "example.com" }), "a@example.com")).toBe(true);
    expect(isSignupDomainAllowed(cfg({ ...base, SIGNUPS_DOMAINS_WHITELIST: "example.com" }), "a@other.com")).toBe(false);
    expect(isSignupAllowed(cfg({ ...base, SIGNUPS_ALLOWED: "false" }), "a@example.com")).toBe(false);
  });

  it("resolves CORS origins and rate limits", () => {
    expect(corsOrigin(cfg({ CORS_ALLOWED_ORIGINS: "*" }), "https://x")).toBe("*");
    expect(corsOrigin(cfg({ CORS_ALLOWED_ORIGINS: "https://allowed.test" }), "https://allowed.test")).toBe(
      "https://allowed.test"
    );
    expect(corsOrigin(cfg({ CORS_ALLOWED_ORIGINS: "https://allowed.test" }), "https://other.test")).toBe("");
    expect(rateLimitConfig(cfg({ RATE_LIMIT_LOGIN_IP: "7" }), "login:ip").limit).toBe(7);
    expect(rateLimitConfig(cfg({ RATE_LIMIT_LOGIN_IP: "bad" }), "login:ip").limit).toBe(20);
  });
});

describe("P1 secret rotation", () => {
  it("accepts the previous pepper and rehashes with the current one", async () => {
    const email = "p1-rotation@example.com";
    const clientHash = await computeClientHash(email, "password123", 100_000);
    const previousHash = await hashPasswordForStorage(
      clientHash,
      "test-password-pepper-previous"
    );
    await insertUser(env.DB, {
      email,
      name: "Rotation",
      passwordHash: previousHash,
      passwordHint: null,
      key: "old-key",
      privateKey: "old-private",
      publicKey: "old-public",
      kdfType: 0,
      kdfIterations: 100_000,
      kdfMemory: null,
      kdfParallelism: null,
    });

    const res = await postForm("/identity/connect/token", {
      grant_type: "password",
      username: email,
      password: clientHash,
      scope: "api offline_access",
      client_id: "cli",
      deviceType: "24",
      deviceIdentifier: "p1-rotation-device",
      deviceName: "macos",
    });
    expect(res.status).toBe(200);

    const row = await env.DB.prepare("SELECT password_hash FROM users WHERE email = ?")
      .bind(email)
      .first<{ password_hash: string }>();
    expect(await verifyPasswordHash(clientHash, row!.password_hash, e.PASSWORD_PEPPER!)).toBe(true);
  });

  it("accepts an access token signed with the previous JWT secret", async () => {
    const { user } = await createTestUser({ email: "p1-jwt-rotation@example.com" });
    const now = Math.floor(Date.now() / 1000);
    const token = await signAccessToken(
      {
        sub: user.uuid,
        iat: now,
        nbf: now,
        exp: now + 600,
        sstamp: user.security_stamp,
      },
      e.JWT_SECRET_PREVIOUS!,
      `${TEST_ORIGIN}|login`
    );
    const res = await get("/api/accounts/profile", token);
    expect(res.status).toBe(200);
  });
});
