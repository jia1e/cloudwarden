import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { request } from "./helpers/http";

describe("M4 hardening", () => {
  it("sets security headers and disables caching on API responses", async () => {
    const res = await request("/api/config");

    expect(res.status).toBe(200);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("rejects identity payloads larger than 32 KiB", async () => {
    const body = "x".repeat(40 * 1024);
    const res = await SELF.fetch("https://cloudwarden.test/identity/connect/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });

    expect(res.status).toBe(413);
    await expect(res.json()).resolves.toMatchObject({ message: "Payload too large" });
  });

  it("rejects other payloads larger than 256 KiB", async () => {
    const body = `{"x":"${"y".repeat(300 * 1024)}"}`;
    const res = await SELF.fetch("https://cloudwarden.test/accounts/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    });

    expect(res.status).toBe(413);
    await expect(res.json()).resolves.toMatchObject({ message: "Payload too large" });
  });
});
