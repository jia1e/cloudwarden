import { describe, expect, it } from "vitest";
import headersFile from "../web/public/_headers?raw";
import indexHtml from "../web/index.html?raw";
import themeInit from "../web/public/theme-init.js?raw";
import viewportGuard from "../web/public/viewport-guard.js?raw";

/** 取 `_headers` 中指定响应头的值。 */
function headerValue(name: string): string | undefined {
  const pattern = new RegExp(`^\\s*${name}:\\s*(.+)$`, "im");
  return headersFile.match(pattern)?.[1];
}

describe("F-02 console security headers", () => {
  it("declares a strict CSP covering frame-ancestors and scripts", () => {
    const csp = headerValue("Content-Security-Policy");
    expect(csp).toBeDefined();
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("base-uri 'none'");
    expect(csp).toContain("object-src 'none'");
    // 严格 CSP 的关键：脚本不得使用 'unsafe-inline'。
    expect(csp).not.toMatch(/script-src [^;]*'unsafe-inline'/);
  });

  it("declares clickjacking and transport protections", () => {
    expect(headerValue("X-Frame-Options")).toBe("DENY");
    expect(headerValue("Strict-Transport-Security")).toMatch(
      /^max-age=\d+; includeSubDomains$/
    );
    expect(headerValue("X-Content-Type-Options")).toBe("nosniff");
    expect(headerValue("Referrer-Policy")).toBe("no-referrer");
  });

  it("applies the rules to every path", () => {
    expect(headersFile).toMatch(/^\/\*$/m);
  });

  it("keeps index.html free of inline scripts", () => {
    const inlineScripts = indexHtml.match(/<script\b(?![^>]*\bsrc=)[^>]*>/gi) ?? [];
    expect(inlineScripts).toEqual([]);
  });

  it("externalizes the theme and viewport bootstrap scripts", () => {
    expect(indexHtml).toContain('src="/theme-init.js"');
    expect(indexHtml).toContain('src="/viewport-guard.js"');
    expect(themeInit).toContain("cloudwarden.theme");
    expect(viewportGuard).toContain("gesturestart");
  });
});
