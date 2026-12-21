import { Pool, type PoolConfig } from "pg";
import type { AppEnv } from "../env.js";

export type DbRole = "migrator" | "customer" | "ops" | "analytics_ro" | "worker";

const ROLE_URL_KEY: Record<DbRole, keyof Pick<
  AppEnv,
  | "DATABASE_URL_MIGRATOR"
  | "DATABASE_URL_CUSTOMER"
  | "DATABASE_URL_OPS"
  | "DATABASE_URL_ANALYTICS_RO"
  | "DATABASE_URL_WORKER"
>> = {
  migrator: "DATABASE_URL_MIGRATOR",
  customer: "DATABASE_URL_CUSTOMER",
  ops: "DATABASE_URL_OPS",
  analytics_ro: "DATABASE_URL_ANALYTICS_RO",
  worker: "DATABASE_URL_WORKER",
};

export function createRolePool(
  role: DbRole,
  env: AppEnv,
  overrides: Partial<PoolConfig> = {}
): Pool {
  const connectionString = env[ROLE_URL_KEY[role]];
  const isAnalytics = role === "analytics_ro";
  return new Pool({
    connectionString,
    max: isAnalytics ? 5 : 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    ...(isAnalytics ? { statement_timeout: 5_000 } : {}),
    ...overrides,
  });
}
