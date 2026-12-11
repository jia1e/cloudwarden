import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

const ORIGIN = "https://cloudwarden.test";

function chunkedRequest(path: string, body: string, contentType = "application/json"): Request {
  const bytes = new TextEncoder().encode(body);
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      // 分片发送，且不设置 Content-Length。
      controller.enqueue(bytes);
      controller.close();
    },
  });
  return new Request(`${ORIGIN}${path}`, {
    method: "POST",
    headers: { "Content-Type": contentType },
    body: stream,
  });
}

describe("F-12 chunked bodies are bounded without full buffering", () => {
  it("rejects an oversized chunked body with 413", async () => {
    const request = chunkedRequest(
      "/api/accounts/prelogin",
      JSON.stringify({ email: `${"a".repeat(300 * 1024)}@example.com` })
    );
    expect(request.headers.get("content-length")).toBeNull();

    const res = await SELF.fetch(request);
    expect(res.status).toBe(413);
    const body = (await res.json()) as { message?: string };
    expect(body.message).toBe("Payload too large");
  });

  it("keeps parsing a small chunked body", async () => {
    const request = chunkedRequest(
      "/api/accounts/prelogin",
      JSON.stringify({ email: "chunked@example.com" })
    );
    expect(request.headers.get("content-length")).toBeNull();

    const res = await SELF.fetch(request);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { kdf?: number };
    expect(typeof body.kdf).toBe("number");
  });

  it("applies the smaller /identity limit to chunked bodies", async () => {
    const request = chunkedRequest(
      "/identity/connect/token",
      JSON.stringify({ grant_type: "password", junk: "A".repeat(40 * 1024) })
    );

    const res = await SELF.fetch(request);
    expect(res.status).toBe(413);
  });
});
