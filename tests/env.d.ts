/// <reference types="@cloudflare/vitest-plugin/types" />

declare namespace Cloudflare {
  interface Env {
    /** 由 vitest.config.ts 注入，测试启动时应用 migrations。 */
    TEST_MIGRATIONS: import("cloudflare:test").D1Migration[];
    JWT_SECRET: string;
    PASSWORD_PEPPER: string;
    /** P3 附件/文件 Send 的 R2 绑定（wrangler.jsonc）。 */
    ATTACHMENTS: R2Bucket;
  }
}
