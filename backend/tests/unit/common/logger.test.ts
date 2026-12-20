import { Writable } from "node:stream";
import { describe, expect, it } from "vitest";
import { createLogger } from "../../../src/common/logger.js";

describe("Pino redacted logger", () => {
  it("redacts credentials, headers, keys, and raw customer PII while keeping safe fields", () => {
    const chunks: string[] = [];
    const destination = new Writable({
      write(chunk, _encoding, callback) {
        chunks.push(chunk.toString("utf8"));
        callback();
      },
    });

    const logger = createLogger({ service: "test-svc", level: "info", destination });
    logger.info(
      {
        event: "CHECKOUT_SUBMITTED",
        orderLookupCode: "AUS-8K4P2M",
        password: "super-secret-password", // gitleaks:allow
        pin: "482917",
        otp: "908172",
        totpCode: "123456",
        totpSecret: "BASE32DUMMYSECRET", // gitleaks:allow
        token: "tok_sensitive_value", // gitleaks:allow
        secret: "shhh_secret", // gitleaks:allow
        DATABASE_URL: "postgres://user:pass@127.0.0.1:5432/aus_local", // gitleaks:allow
        PII_ENCRYPTION_KEY_HEX: "f".repeat(64), // gitleaks:allow
        email: "budi@aus.local",
        phone: "+6281234564821",
        streetAddress: "Jl. Sudirman No. 1",
        req: {
          headers: {
            authorization: "Bearer secret-jwt", // gitleaks:allow
            cookie: "aus_session=secret-cookie", // gitleaks:allow
          },
        },
      },
      "order submitted"
    );

    const raw = chunks.join("");
    const parsed = JSON.parse(raw) as Record<string, unknown> & {
      req: { headers: Record<string, string> };
    };

    expect(parsed.event).toBe("CHECKOUT_SUBMITTED");
    expect(parsed.orderLookupCode).toBe("AUS-8K4P2M");
    expect(parsed.service).toBe("test-svc");

    for (const key of [
      "password",
      "pin",
      "otp",
      "totpCode",
      "totpSecret",
      "token",
      "secret",
      "DATABASE_URL",
      "PII_ENCRYPTION_KEY_HEX",
      "email",
      "phone",
      "streetAddress",
    ]) {
      expect(parsed[key]).toBe("[REDACTED]");
    }
    expect(parsed.req.headers.authorization).toBe("[REDACTED]");
    expect(parsed.req.headers.cookie).toBe("[REDACTED]");

    for (const leaked of [
      "super-secret-password",
      "482917",
      "908172",
      "123456",
      "BASE32DUMMYSECRET",
      "tok_sensitive_value",
      "shhh_secret",
      "budi@aus.local",
      "+6281234564821",
      "Jl. Sudirman No. 1",
      "Bearer secret-jwt",
      "aus_session=secret-cookie",
    ]) {
      expect(raw).not.toContain(leaked);
    }
  });
});
