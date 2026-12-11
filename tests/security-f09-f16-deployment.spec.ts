import { describe, expect, it } from "vitest";
import wranglerConfig from "../wrangler.jsonc?raw";
import notFoundHtml from "../web/public/404.html?raw";
import robots from "../web/public/robots.txt?raw";

describe("F-09 unknown paths must return a real 404", () => {
  it("uses 404-page handling instead of a catch-all SPA fallback", () => {
    // 控制台是 HashRouter（/#/...），路径级兜底只会把未知路径伪装成 200。
    expect(wranglerConfig).toMatch(/"not_found_handling":\s*"404-page"/u);
    expect(wranglerConfig).not.toMatch(/"not_found_handling":\s*"single-page-application"/u);
  });

  it("ships a 404 document and a robots file", () => {
    expect(notFoundHtml).toContain("<title>404");
    expect(notFoundHtml).toContain('href="/"');
    expect(robots).toMatch(/^User-agent: \*$/m);
    expect(robots).toMatch(/^Disallow: \/$/m);
  });
});

describe("F-16 /alive is served by the Worker", () => {
  it("lists /alive in run_worker_first", () => {
    const block = wranglerConfig.slice(
      wranglerConfig.indexOf('"run_worker_first"'),
      wranglerConfig.indexOf("]", wranglerConfig.indexOf('"run_worker_first"'))
    );
    expect(block).toContain('"/alive"');
  });
});
