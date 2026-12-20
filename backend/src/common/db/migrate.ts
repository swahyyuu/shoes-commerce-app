import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "pg";
import type { AppEnv } from "../env.js";

const DEFAULT_MIGRATIONS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../migrations"
);

function urlPassword(connUrl: string, label: string): string {
  const pw = decodeURIComponent(new URL(connUrl).password);
  if (!pw) throw new Error(`Missing password in ${label}`);
  return pw;
}

/** Run sorted idempotent SQL migrations strictly as aus_migrator_role. */
export async function runMigrations(
  env: AppEnv,
  migrationsDir: string = DEFAULT_MIGRATIONS_DIR
): Promise<string[]> {
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => /^\d+_.+\.sql$/.test(f))
    .sort((a, b) => a.localeCompare(b));

  const client = new Client({ connectionString: env.DATABASE_URL_MIGRATOR });
  await client.connect();

  const rolePasswords = {
    customer: urlPassword(env.DATABASE_URL_CUSTOMER, "DATABASE_URL_CUSTOMER"),
    ops: urlPassword(env.DATABASE_URL_OPS, "DATABASE_URL_OPS"),
    analytics_ro: urlPassword(env.DATABASE_URL_ANALYTICS_RO, "DATABASE_URL_ANALYTICS_RO"),
    worker: urlPassword(env.DATABASE_URL_WORKER, "DATABASE_URL_WORKER"),
  };

  try {
    for (const file of files) {
      const sql = fs.readFileSync(path.join(migrationsDir, file), "utf8");
      await client.query("BEGIN");
      try {
        // Bind app role passwords as transaction-local settings so zero passwords live in SQL.
        await client.query("SELECT set_config('aus.pw_customer', $1, true)", [
          rolePasswords.customer,
        ]);
        await client.query("SELECT set_config('aus.pw_ops', $1, true)", [rolePasswords.ops]);
        await client.query("SELECT set_config('aus.pw_analytics_ro', $1, true)", [
          rolePasswords.analytics_ro,
        ]);
        await client.query("SELECT set_config('aus.pw_worker', $1, true)", [rolePasswords.worker]);
        await client.query(sql);
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK");
        throw new Error(`Migration ${file} failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return files;
  } finally {
    await client.end();
  }
}
