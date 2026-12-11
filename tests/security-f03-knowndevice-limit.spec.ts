import { describe, expect, it } from "vitest";
import { request } from "./helpers/http";

const TEST_IP = "203.0.113.250";

function base64Url(value: string): string {
  return btoa(value).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/u, "");
}

async function knownDevice(deviceId: string): Promise<Response> {
  return await request("/api/devices/knowndevice", {
    headers: {
      "X-Request-Email": base64Url("nobody@example.com"),
      "X-Device-Identifier": deviceId,
      "CF-Connecting-IP": TEST_IP,
    },
  });
}

describe("F-03 knowndevice is rate limited", () => {
  it("returns 429 with Retry-After once the per-IP budget is spent", async () => {
    const statuses: number[] = [];
    let limited: Response | null = null;

    // prelogin:ip 默认 60 次 / 300s；第 61 次必须被拦截。
    for (let index = 0; index < 61; index += 1) {
      const res = await knownDevice(`device-${index}`);
      statuses.push(res.status);
      if (res.status === 429) {
        limited = res;
        break;
      }
    }

    expect(statuses.filter((status) => status === 200).length).toBe(60);
    expect(limited).not.toBeNull();
    expect(limited!.headers.get("Retry-After")).toMatch(/^\d+$/u);
    const body = (await limited!.json()) as { message?: string };
    expect(body.message).toBe("Too many requests");
  });

  it("uses CF-Connecting-IP as the rate-limit key", async () => {
    // 换一个 IP 不应继承上一个 IP 的计数。
    const res = await request("/api/devices/knowndevice", {
      headers: {
        "X-Request-Email": base64Url("nobody@example.com"),
        "X-Device-Identifier": "device-fresh",
        "CF-Connecting-IP": "203.0.113.251",
      },
    });
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toBe(false);
  });
});
