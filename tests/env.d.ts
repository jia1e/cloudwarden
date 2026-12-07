/// <reference types="@cloudflare/vitest-plugin/types" />

declare namespace Cloudflare {
  interface Env {
    /** Injected by vitest.config.ts so every test file starts from the real schema. */
    TEST_MIGRATIONS: import("cloudflare:test").D1Migration[];
  }
}
