import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

describe("health endpoints", () => {
  it("reports service status on /alive", async () => {
    const res = await SELF.fetch("https://cloudwarden.test/alive");

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ status: "ok" });
  });

  it("returns a JSON 404 for unknown routes", async () => {
    const res = await SELF.fetch("https://cloudwarden.test/does-not-exist");

    expect(res.status).toBe(404);
    await expect(res.json()).resolves.toEqual({
      error: {
        code: 404,
        reason: "Not Found",
        description: "The requested resource could not be found.",
      },
    });
  });
});
