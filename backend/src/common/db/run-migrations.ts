import { parseEnv } from "../env.js";
import { createLogger } from "../logger.js";
import { runMigrations } from "./migrate.js";

const logger = createLogger({ service: "db-migrate" });

try {
  const env = parseEnv(process.env);
  const applied = await runMigrations(env);
  logger.info({ event: "MIGRATIONS_APPLIED", count: applied.length, files: applied });
} catch (err) {
  logger.error({
    event: "MIGRATIONS_FAILED",
    error: err instanceof Error ? err.message : String(err),
  });
  process.exit(1);
}
