import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

const migrations = await readD1Migrations("migrations");

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {
        bindings: {
          TEST_MIGRATIONS: migrations,
          // 测试专用固定 secrets；生产通过 wrangler secret 注入。
          JWT_SECRET: "test-jwt-secret-not-for-production",
          PASSWORD_PEPPER: "test-password-pepper-not-for-production",
          JWT_SECRET_PREVIOUS: "test-jwt-secret-previous",
          PASSWORD_PEPPER_PREVIOUS: "test-password-pepper-previous",
          // P3 测试用较小的文件上限，便于覆盖超限/配额分支。
          ATTACHMENT_MAX_BYTES: "5242880",
          ATTACHMENT_USER_QUOTA_BYTES: "1572864",
          SEND_MAX_BYTES: "5242880",
          SEND_USER_QUOTA_BYTES: "1572864",
          // 自动化测试不调用真实 Resend；send-verification-email 直接返回 token。
          MAIL_ENABLED: "false",
          SIGNUPS_VERIFY: "false",
        },
      },
    }),
  ],
  test: {
    setupFiles: ["./tests/setup.ts"],
    exclude: ["**/node_modules/**", "web/**", "dist/**"],
    coverage: {
      provider: "v8",
      reporter: ["text", "json-summary"],
      include: ["src/**/*.ts"],
      exclude: ["src/index.ts"],
    },
  },
});
