import pino, { type DestinationStream, type Logger } from "pino";

export const REDACTED_PATHS = [
  "password",
  "*.password",
  "passwordHash",
  "*.passwordHash",
  "pin",
  "*.pin",
  "pinHash",
  "*.pinHash",
  "otp",
  "*.otp",
  "totp",
  "*.totp",
  "totpCode",
  "*.totpCode",
  "totpSecret",
  "*.totpSecret",
  "totp_secret_enc",
  "*.totp_secret_enc",
  "secret",
  "*.secret",
  "token",
  "*.token",
  "authorization",
  "*.authorization",
  "cookie",
  "*.cookie",
  "set-cookie",
  "*.set-cookie",
  "req.headers.authorization",
  "req.headers.cookie",
  "req.headers[\"x-payment-signature\"]",
  "req.headers[\"x-webhook-signature\"]",
  "res.headers[\"set-cookie\"]",
  "DATABASE_URL",
  "*.DATABASE_URL",
  "DATABASE_URL_MIGRATOR",
  "DATABASE_URL_CUSTOMER",
  "DATABASE_URL_OPS",
  "DATABASE_URL_ANALYTICS_RO",
  "DATABASE_URL_WORKER",
  "REDIS_URL",
  "PII_ENCRYPTION_KEY_HEX",
  "PII_HMAC_KEY_HEX",
  "BETTER_AUTH_SECRET_CUSTOMER",
  "BETTER_AUTH_SECRET_STAFF",
  "PAYMENT_WEBHOOK_SECRET",
  "GOOGLE_CLIENT_SECRET",
  "*.GOOGLE_CLIENT_SECRET",
  "password_hash",
  "*.password_hash",
  "codeVerifier",
  "mfaToken",
  "registrationToken",
  "email",
  "*.email",
  "email_enc",
  "*.email_enc",
  "phone",
  "*.phone",
  "phone_enc",
  "*.phone_enc",
  "streetAddress",
  "*.streetAddress",
  "street_address_enc",
  "*.street_address_enc",
] as const;

export interface CreateLoggerOptions {
  service: string;
  level?: string;
  destination?: DestinationStream;
}

export function createLogger(options: CreateLoggerOptions): Logger {
  const pinoOptions = {
    level: options.level ?? process.env.LOG_LEVEL ?? "info",
    base: { service: options.service },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: {
      paths: [...REDACTED_PATHS],
      censor: "[REDACTED]",
    },
  };
  return options.destination ? pino(pinoOptions, options.destination) : pino(pinoOptions);
}
