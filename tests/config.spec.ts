import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

describe("GET /api/config", () => {
  it("derives environment URLs from the request origin", async () => {
    const res = await SELF.fetch("https://vault.example.com/api/config", {
      headers: { Origin: "https://web.example.com" },
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");

    await expect(res.json()).resolves.toMatchObject({
      object: "config",
      settings: { disableUserRegistration: false },
      cloudwarden: { emailChangeEnabled: false },
      environment: {
        vault: "https://vault.example.com",
        api: "https://vault.example.com/api",
        identity: "https://vault.example.com/identity",
        notifications: "https://vault.example.com/notifications",
      },
    });
  });

  it("answers CORS preflight requests", async () => {
    const res = await SELF.fetch("https://vault.example.com/identity/accounts/prelogin", {
      method: "OPTIONS",
      headers: {
        Origin: "https://web.example.com",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "authorization,content-type",
      },
    });

    expect(res.status).toBe(204);
  });
});
