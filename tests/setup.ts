import { applyD1Migrations, env } from "cloudflare:test";
import { beforeEach } from "vitest";

// Applies migrations/ to the isolated per-test-file D1 database. This keeps
// integration tests honest: they run against the same schema as production.
await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);

// 每个用例前清空限流计数：测试共享同一个 per-file D1，避免正常登录被生产阈值误伤。
// 限流专项测试仍可在单个用例内制造超限。
beforeEach(async () => {
  await env.DB.prepare("DELETE FROM rate_limits").run();
});
