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
        },
      },
    }),
  ],
  test: {
    setupFiles: ["./tests/setup.ts"],
    coverage: {
      provider: "v8",
      reporter: ["text", "json-summary"],
      include: ["src/**/*.ts"],
      exclude: ["src/index.ts"],
    },
  },
});
