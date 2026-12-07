import { describe, expect, it } from "vitest";
import { get } from "./helpers/http";

describe("P3 notifications fallback", () => {
  it("returns a clear 501 instead of pretending a WebSocket is available", async () => {
    const res = await get("/notifications/hub");
    expect(res.status).toBe(501);
    await expect(res.json()).resolves.toMatchObject({
      message: "Notifications are not enabled on this server",
      object: "error",
    });
  });
});
