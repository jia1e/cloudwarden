import { applyD1Migrations, env } from "cloudflare:test";

// Applies migrations/ to the isolated per-test-file D1 database. This keeps
// integration tests honest: they run against the same schema as production.
await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
