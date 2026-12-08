import { beforeEach, describe, expect, it } from "vitest";
import { postJson } from "./helpers/http";
import { deleteRateLimits, loginWithHeaders, uniqueEmail } from "./helpers/m3";
import { computeClientHash } from "./helpers/users";
import { registerViaFinish } from "./helpers/register";

beforeEach(async () => {
  // 测试文件共享 D1 存储，逐用例清空限流计数以保证确定性。
  await deleteRateLimits();
});

function ipHeaders(ip: string): Record<string, string> {
  return { "CF-Connecting-IP": ip };
}

async function registerBody(email: string): Promise<Record<string, unknown>> {
  return {
    email,
    name: "Rate Limit",
    masterPasswordHash: await computeClientHash(email, "password123", 100_000),
    masterPasswordHint: null,
    key: "encrypted-user-key",
    privateKey: "encrypted-private-key",
    publicKey: "public-key",
    kdfType: 0,
    kdfIterations: 100_000,
    kdfMemory: null,
    kdfParallelism: null,
  };
}

describe("登录限流", () => {
  it("同一邮箱超过 10 次/5 分钟后返回 429 与 Retry-After", async () => {
    const email = uniqueEmail("rate-login-email");
    const headers = ipHeaders("198.51.100.10");
    let last: Response | null = null;

    for (let i = 0; i < 10; i += 1) {
      // 大小写交替验证邮箱键已规范化。
      const attempt = i % 2 === 0 ? email : email.toUpperCase();
      last = await loginWithHeaders(attempt, "wrong-password", {}, headers);
      expect(last.status).toBe(400);
    }

    const blocked = await loginWithHeaders(email, "wrong-password", {}, headers);
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("Content-Type")).toContain("application/json");
    const retryAfter = blocked.headers.get("Retry-After");
    expect(retryAfter).toMatch(/^\d+$/u);
    expect(Number(retryAfter)).toBeGreaterThan(0);
    expect(Number(retryAfter)).toBeLessThanOrEqual(300);
    await expect(blocked.json()).resolves.toMatchObject({ message: "Too many requests" });
    expect(last?.status).toBe(400);
  });

  it("邮箱键隔离：耗尽一个邮箱后同 IP 的另一个邮箱仍可尝试", async () => {
    const headers = ipHeaders("198.51.100.11");
    const first = uniqueEmail("rate-login-first");
    const second = uniqueEmail("rate-login-second");

    for (let i = 0; i < 10; i += 1) {
      expect((await loginWithHeaders(first, "wrong", {}, headers)).status).toBe(400);
    }
    expect((await loginWithHeaders(first, "wrong", {}, headers)).status).toBe(429);

    const other = await loginWithHeaders(second, "wrong", {}, headers);
    expect(other.status).toBe(400);
  });

  it("IP 键隔离：超过 20 次/5 分钟后同一 IP 被阻断，其他 IP 不受影响", async () => {
    const headers = ipHeaders("198.51.100.12");
    const emails: string[] = [];
    for (let i = 0; i < 20; i += 1) {
      const email = uniqueEmail(`rate-ip-${i}`);
      emails.push(email);
      expect((await loginWithHeaders(email, "wrong", {}, headers)).status).toBe(400);
    }

    const blockedEmail = uniqueEmail("rate-ip-blocked");
    const blocked = await loginWithHeaders(blockedEmail, "wrong", {}, headers);
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("Retry-After")).toMatch(/^\d+$/u);

    const otherIp = await loginWithHeaders(
      blockedEmail,
      "wrong",
      {},
      ipHeaders("198.51.100.13")
    );
    expect(otherIp.status).toBe(400);
  });
});

describe("prelogin 限流", () => {
  it("同一 IP 超过 60 次/5 分钟后返回 429，其他 IP 可用", async () => {
    const headers = ipHeaders("198.51.100.20");
    for (let i = 0; i < 60; i += 1) {
      const res = await postJson(
        "/identity/accounts/prelogin",
        { email: `prelogin-${i}@example.com` },
        headers
      );
      expect(res.status).toBe(200);
    }

    const blocked = await postJson(
      "/identity/accounts/prelogin",
      { email: "prelogin-blocked@example.com" },
      headers
    );
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("Retry-After")).toMatch(/^\d+$/u);

    const otherIp = await postJson(
      "/identity/accounts/prelogin",
      { email: "prelogin-other@example.com" },
      ipHeaders("198.51.100.21")
    );
    expect(otherIp.status).toBe(200);
  });
});

describe("注册限流", () => {
  it("同一 IP 超过 5 次/小时后返回 429 与 Retry-After", async () => {
    const headers = ipHeaders("198.51.100.30");

    for (let i = 0; i < 5; i += 1) {
      const email = uniqueEmail(`rate-register-${i}`);
      const res = await registerViaFinish(await registerBody(email), {
        headers,
        sendHeaders: ipHeaders(`198.51.100.30-send-${i}`),
      });
      expect(res.status).toBe(200);
    }

    const blocked = await registerViaFinish(
      await registerBody(uniqueEmail("rate-register-blocked")),
      { headers, sendHeaders: ipHeaders("198.51.100.30-send-blocked") }
    );
    expect(blocked.status).toBe(429);
    const retryAfter = blocked.headers.get("Retry-After");
    expect(retryAfter).toMatch(/^\d+$/u);
    expect(Number(retryAfter)).toBeGreaterThan(0);
    expect(Number(retryAfter)).toBeLessThanOrEqual(3600);
    await expect(blocked.json()).resolves.toMatchObject({ message: "Too many requests" });

    const otherIp = await registerViaFinish(
      await registerBody(uniqueEmail("rate-register-other")),
      { headers: ipHeaders("198.51.100.31"), sendHeaders: ipHeaders("198.51.100.31-send") }
    );
    expect(otherIp.status).toBe(200);
  });
});
