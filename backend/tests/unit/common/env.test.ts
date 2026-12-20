import { describe, expect, it } from "vitest";
import { parseEnv } from "../../../src/common/env.js";

function validEnv(): Record<string, string> {
  return {
    NODE_ENV: "test",
    APP_ENV: "local",
    DATABASE_URL_MIGRATOR: "postgres://aus_migrator_role:dummy-mig-pass@127.0.0.1:5432/aus_local", // gitleaks:allow
    DATABASE_URL_CUSTOMER: "postgres://aus_customer_db_role:dummy-cust-pass@127.0.0.1:5432/aus_local", // gitleaks:allow
    DATABASE_URL_OPS: "postgres://aus_ops_db_role:dummy-ops-pass@127.0.0.1:5432/aus_local", // gitleaks:allow
    DATABASE_URL_ANALYTICS_RO: "postgres://aus_analytics_ro_role:dummy-ro-pass@127.0.0.1:5432/aus_local", // gitleaks:allow
    DATABASE_URL_WORKER: "postgres://aus_worker_db_role:dummy-wrk-pass@127.0.0.1:5432/aus_local", // gitleaks:allow
    REDIS_URL: "redis://:dummy-redis-pass@127.0.0.1:6379", // gitleaks:allow
    BETTER_AUTH_SECRET_CUSTOMER: "customer-dummy-secret-at-least-32-chars-0001", // gitleaks:allow
    BETTER_AUTH_SECRET_STAFF: "staff-dummy-secret-at-least-32-characters-0002", // gitleaks:allow
    PAYMENT_WEBHOOK_SECRET: "payment-webhook-dummy-secret-at-least-32-chars-0003", // gitleaks:allow
    PII_ENCRYPTION_KEY_HEX: "a".repeat(64), // gitleaks:allow
    PII_HMAC_KEY_HEX: "b".repeat(64), // gitleaks:allow
    CORS_ORIGIN_SHOP: "http://shop.localhost",
    CORS_ORIGIN_OPS: "http://ops.localhost",
    SMTP_HOST: "127.0.0.1",
    SMTP_PORT: "1025",
    SMTP_FROM: "noreply@aus.localhost",
    UPLOAD_DIR: "./tmp/uploads",
  };
}

describe("env validation (fail-fast Zod)", () => {
  it("parses a complete valid environment and coerces SMTP_PORT", () => {
    const env = parseEnv(validEnv());
    expect(env.SMTP_PORT).toBe(1025);
    expect(env.APP_ENV).toBe("local");
    expect(env.CORS_ORIGIN_SHOP).toBe("http://shop.localhost");
  });

  it("throws when a required variable is missing without echoing other secret values", () => {
    const raw = validEnv();
    delete raw.BETTER_AUTH_SECRET_CUSTOMER;
    let message = "";
    try {
      parseEnv(raw);
    } catch (err) {
      message = err instanceof Error ? err.message : String(err);
    }
    expect(message).toContain("BETTER_AUTH_SECRET_CUSTOMER");
    expect(message).not.toContain(raw.BETTER_AUTH_SECRET_STAFF);
    expect(message).not.toContain("dummy-redis-pass");
  });

  it("rejects short secrets and <replace> placeholder values", () => {
    const shortSecret = validEnv();
    shortSecret.BETTER_AUTH_SECRET_CUSTOMER = "too-short"; // gitleaks:allow
    expect(() => parseEnv(shortSecret)).toThrow(/BETTER_AUTH_SECRET_CUSTOMER/);

    const placeholder = validEnv();
    placeholder.BETTER_AUTH_SECRET_STAFF = "<replace-with-32-plus-byte-random-string>"; // gitleaks:allow
    expect(() => parseEnv(placeholder)).toThrow(/BETTER_AUTH_SECRET_STAFF/);
  });

  it("rejects identical customer and staff Better Auth secrets", () => {
    const raw = validEnv();
    raw.BETTER_AUTH_SECRET_STAFF = raw.BETTER_AUTH_SECRET_CUSTOMER!;
    expect(() => parseEnv(raw)).toThrow(/BETTER_AUTH_SECRET_STAFF/);
  });

  it("rejects malformed or identical PII encryption and HMAC keys", () => {
    const badHex = validEnv();
    badHex.PII_ENCRYPTION_KEY_HEX = "not-hex"; // gitleaks:allow
    expect(() => parseEnv(badHex)).toThrow(/PII_ENCRYPTION_KEY_HEX/);

    const shortHex = validEnv();
    shortHex.PII_HMAC_KEY_HEX = "ab".repeat(16); // gitleaks:allow
    expect(() => parseEnv(shortHex)).toThrow(/PII_HMAC_KEY_HEX/);

    const sameKeys = validEnv();
    sameKeys.PII_HMAC_KEY_HEX = sameKeys.PII_ENCRYPTION_KEY_HEX!;
    expect(() => parseEnv(sameKeys)).toThrow(/PII_HMAC_KEY_HEX/);
  });

  it("rejects unauthenticated REDIS_URL and wildcard CORS origins", () => {
    const noAuthRedis = validEnv();
    noAuthRedis.REDIS_URL = "redis://127.0.0.1:6379";
    expect(() => parseEnv(noAuthRedis)).toThrow(/REDIS_URL/);

    const wildcardCors = validEnv();
    wildcardCors.CORS_ORIGIN_SHOP = "*";
    expect(() => parseEnv(wildcardCors)).toThrow(/CORS_ORIGIN_SHOP/);
  });

  it("requires PAYMENT_WEBHOOK_SECRET to be strong, non-placeholder, and distinct from auth secrets", () => {
    const missing = validEnv();
    delete missing.PAYMENT_WEBHOOK_SECRET;
    expect(() => parseEnv(missing)).toThrow(/PAYMENT_WEBHOOK_SECRET/);

    const short = validEnv();
    short.PAYMENT_WEBHOOK_SECRET = "too-short-secret"; // gitleaks:allow
    expect(() => parseEnv(short)).toThrow(/PAYMENT_WEBHOOK_SECRET/);

    const placeholder = validEnv();
    placeholder.PAYMENT_WEBHOOK_SECRET = "<replace-with-32-plus-byte-random-string>"; // gitleaks:allow
    expect(() => parseEnv(placeholder)).toThrow(/PAYMENT_WEBHOOK_SECRET/);

    const sameAsCustomer = validEnv();
    sameAsCustomer.PAYMENT_WEBHOOK_SECRET = sameAsCustomer.BETTER_AUTH_SECRET_CUSTOMER!;
    expect(() => parseEnv(sameAsCustomer)).toThrow(/PAYMENT_WEBHOOK_SECRET/);
  });
});
