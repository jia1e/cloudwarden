import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { base32Decode, base32Encode, generateTotp, verifyTotp } from "../src/lib/totp";
import { consumeRateLimit, rateLimitKey } from "../src/services/rate-limit";

beforeEach(async () => {
  // 测试文件共享 D1 存储，逐用例清空限流计数以保证确定性。
  await env.DB.prepare("DELETE FROM rate_limits").run();
});

// RFC 6238 SHA-1 测试向量的种子：ASCII "12345678901234567890"。
const RFC_SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

describe("lib/totp Base32", () => {
  it("编解码 RFC 4648 向量", () => {
    const hello = new TextEncoder().encode("Hello");
    expect(base32Encode(hello)).toBe("JBSWY3DP");
    expect(new TextDecoder().decode(base32Decode("JBSWY3DP"))).toBe("Hello");
    expect(base32Decode(RFC_SECRET).length).toBe(20);
    expect(base32Encode(base32Decode(RFC_SECRET))).toBe(RFC_SECRET);
  });

  it("接受大小写、空格与填充", () => {
    expect(new TextDecoder().decode(base32Decode("jbsw y3dp"))).toBe("Hello");
    expect(new TextDecoder().decode(base32Decode("JBSWY3DP===="))).toBe("Hello");
  });

  it("拒绝非法字符", () => {
    expect(() => base32Decode("!!!!")).toThrow();
    expect(() => base32Decode("JBSWY3D1")).toThrow();
  });
});

describe("lib/totp RFC 6238 向量（SHA-1、6 位、30 秒）", () => {
  const vectors: Array<[number, string]> = [
    [59, "287082"],
    [1_111_111_109, "081804"],
    [1_111_111_111, "050471"],
    [1_234_567_890, "005924"],
    [2_000_000_000, "279037"],
    [20_000_000_000, "353130"],
  ];

  it.each(vectors)("时间 %i 秒 → %s", async (seconds, expected) => {
    await expect(generateTotp(RFC_SECRET, seconds * 1000)).resolves.toBe(expected);
  });

  it("兼容以秒为单位的时间戳注入", async () => {
    await expect(generateTotp(RFC_SECRET, 59)).resolves.toBe("287082");
  });

  it("支持其他位数与步长", async () => {
    const code = await generateTotp(RFC_SECRET, 59_000, 30, 8);
    expect(code).toHaveLength(8);
    expect(code.endsWith("287082")).toBe(true);
  });
});

describe("lib/totp verifyTotp", () => {
  const now = 1_111_111_111_000; // 固定时间，避免系统时钟影响断言

  it("接受当前、前一步与后一步的验证码", async () => {
    for (const offset of [-1, 0, 1]) {
      const code = await generateTotp(RFC_SECRET, now + offset * 30_000);
      const result = await verifyTotp(RFC_SECRET, code, 0, now);
      expect(result.valid).toBe(true);
      expect(result.step).toBe(Math.floor(now / 30_000) + offset);
    }
  });

  it("拒绝窗口之外的验证码", async () => {
    const stale = await generateTotp(RFC_SECRET, now - 2 * 30_000);
    const future = await generateTotp(RFC_SECRET, now + 2 * 30_000);
    await expect(verifyTotp(RFC_SECRET, stale, 0, now)).resolves.toEqual({ valid: false, step: 0 });
    await expect(verifyTotp(RFC_SECRET, future, 0, now)).resolves.toEqual({ valid: false, step: 0 });
  });

  it("要求时间步严格大于 lastUsed（防重放）", async () => {
    const code = await generateTotp(RFC_SECRET, now);
    const first = await verifyTotp(RFC_SECRET, code, 0, now);
    expect(first.valid).toBe(true);

    const replay = await verifyTotp(RFC_SECRET, code, first.step, now);
    expect(replay.valid).toBe(false);
    expect(replay.step).toBe(first.step);
  });

  it("拒绝格式非法的验证码", async () => {
    await expect(verifyTotp(RFC_SECRET, "abcdef", 0, now)).resolves.toEqual({
      valid: false,
      step: 0,
    });
    await expect(verifyTotp(RFC_SECRET, "12345", 0, now)).resolves.toEqual({
      valid: false,
      step: 0,
    });
  });
});

describe("services/rate-limit 固定窗口", () => {
  const NOW = 1_700_000_000_000;
  const key = "login:ip:203.0.113.9";

  it("达到阈值后阻断并返回窗口剩余秒数", async () => {
    for (let i = 0; i < 3; i += 1) {
      const decision = await consumeRateLimit(env.DB, key, 3, 300, NOW);
      expect(decision.allowed).toBe(true);
    }

    const blocked = await consumeRateLimit(env.DB, key, 3, 300, NOW);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
    expect(blocked.retryAfterSeconds).toBeLessThanOrEqual(300);
  });

  it("不同键互不影响", async () => {
    await consumeRateLimit(env.DB, key, 1, 300, NOW);
    expect((await consumeRateLimit(env.DB, key, 1, 300, NOW)).allowed).toBe(false);
    expect((await consumeRateLimit(env.DB, "login:ip:203.0.113.10", 1, 300, NOW)).allowed).toBe(
      true
    );
  });

  it("窗口结束后重新计数", async () => {
    await consumeRateLimit(env.DB, key, 1, 300, NOW);
    expect((await consumeRateLimit(env.DB, key, 1, 300, NOW)).allowed).toBe(false);

    const nextWindow = NOW + 300_000;
    expect((await consumeRateLimit(env.DB, key, 1, 300, nextWindow)).allowed).toBe(true);
  });

  it("D1 异常时失败开放，且日志不包含键或敏感值", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const broken = {
        prepare(): never {
          throw new Error("D1 unavailable");
        },
      } as unknown as D1Database;

      const decision = await consumeRateLimit(broken, key, 1, 300, NOW);
      expect(decision.allowed).toBe(true);
      expect(warn).toHaveBeenCalledTimes(1);

      const logged = warn.mock.calls.map((call) => String(call[0])).join("\n");
      expect(logged).not.toContain("203.0.113.9");
      expect(logged).not.toContain(key);
    } finally {
      warn.mockRestore();
    }
  });

  it("构造与文档一致的限流键", () => {
    expect(rateLimitKey("login:ip", "1.2.3.4")).toBe("login:ip:1.2.3.4");
    expect(rateLimitKey("login:email", "a@b.com")).toBe("login:email:a@b.com");
    expect(rateLimitKey("prelogin:ip", "local")).toBe("prelogin:ip:local");
    expect(rateLimitKey("2fa:user", "uuid-1")).toBe("2fa:user:uuid-1");
  });
});
