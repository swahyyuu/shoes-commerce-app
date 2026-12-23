import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";
import type { OutgoingHttpHeaders } from "node:http";
import type { FastifyInstance } from "fastify";
import type { Redis } from "ioredis";
import { computeTotpAtStep, decodeBase32, TOTP_PERIOD_SECONDS } from "../../src/admin-dev/totp.js";
import { parseEnv, type AppEnv } from "../../src/common/env.js";

export const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../.."
);
export const ENV_FILE = path.join(REPO_ROOT, ".env");
export const MAILPIT_API = "http://127.0.0.1:8025/api/v1";

export { decodeBase32 };

export function loadTestEnv(overrides?: Record<string, string | undefined>): AppEnv {
  if (!process.env.DATABASE_URL_MIGRATOR && fs.existsSync(ENV_FILE)) {
    process.loadEnvFile(ENV_FILE);
  }
  return parseEnv(overrides ? { ...process.env, ...overrides } : process.env);
}

export function generateTotp(
  secretBase32: string,
  stepOffset = 0,
  nowMs = Date.now()
): string {
  const step = Math.floor(nowMs / (TOTP_PERIOD_SECONDS * 1000)) + stepOffset;
  return computeTotpAtStep(secretBase32, step);
}

export function extractSetCookieRaw(
  setCookieHeader: string | string[] | undefined,
  cookiePrefix: string
): string {
  const arr = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  return arr.find((c) => c.trim().startsWith(cookiePrefix)) ?? "";
}

export function extractCookiePair(
  setCookieHeader: string | string[] | undefined,
  cookiePrefix: string
): string {
  const found = extractSetCookieRaw(setCookieHeader, cookiePrefix);
  return found ? (found.split(";")[0]?.trim() ?? "") : "";
}

/** Shared helper for v1.2.0 Wave 3 2-step customer login (Email + Password -> 6-digit PIN). */
export async function loginCustomerTwoStep(
  app: FastifyInstance,
  input: { email: string; password: string; pin: string; userAgent?: string }
): Promise<{
  statusCode: number;
  cookie: string;
  mfaCookie: string;
  headers: OutgoingHttpHeaders;
  body: Record<string, unknown>;
}> {
  const headers: Record<string, string> = {};
  if (input.userAgent) headers["user-agent"] = input.userAgent;

  const step1 = await app.inject({
    method: "POST",
    url: "/api/store/auth/login/password",
    headers,
    payload: { email: input.email, password: input.password },
  });
  if (step1.statusCode !== 200) {
    return {
      statusCode: step1.statusCode,
      cookie: "",
      mfaCookie: "",
      headers: step1.headers,
      body: step1.json() as Record<string, unknown>,
    };
  }
  const mfaCookie = extractCookiePair(step1.headers["set-cookie"], "aus_cust_mfa=");
  const step2 = await app.inject({
    method: "POST",
    url: "/api/store/auth/login/pin",
    headers: { ...headers, cookie: mfaCookie },
    payload: { pin: input.pin },
  });
  return {
    statusCode: step2.statusCode,
    cookie: extractCookiePair(step2.headers["set-cookie"], "aus_cust.session_token="),
    mfaCookie,
    headers: step2.headers,
    body: step2.json() as Record<string, unknown>,
  };
}

export async function resetRedisKeys(redis: Redis, prefixes: readonly string[]): Promise<void> {
  const all: string[] = [];
  for (const prefix of prefixes) {
    all.push(...(await redis.keys(`${prefix}*`)));
  }
  if (all.length > 0) await redis.del(...all);
}

export async function resetRedisAuthKeys(redis: Redis): Promise<void> {
  await resetRedisKeys(redis, ["rl:", "totp:"]);
}

export async function clearRateLimits(redis: Redis): Promise<void> {
  await resetRedisKeys(redis, ["rl:"]);
}

interface MailpitMessageSummary {
  ID: string;
  Subject: string;
  To: Array<{ Address: string }>;
}

async function pollMailpitMessage(
  recipientEmail: string,
  opts: {
    attempts?: number;
    intervalMs?: number;
    subjectSubstring?: string;
    matchText?: (detail: { Text: string; Subject: string }) => string | null;
    errorLabel: string;
  }
): Promise<{ subject: string; matched: string }> {
  const target = recipientEmail.toLowerCase();
  const attempts = opts.attempts ?? 20;
  const intervalMs = opts.intervalMs ?? 150;

  for (let attempt = 0; attempt < attempts; attempt++) {
    const res = await fetch(`${MAILPIT_API}/messages?limit=50`);
    const list = (await res.json()) as { messages: MailpitMessageSummary[] };
    const match = list.messages.find(
      (m) =>
        (!opts.subjectSubstring || m.Subject.includes(opts.subjectSubstring)) &&
        m.To.some((t) => t.Address.toLowerCase() === target)
    );
    if (match) {
      if (!opts.matchText) {
        return { subject: match.Subject, matched: match.Subject };
      }
      const detailRes = await fetch(`${MAILPIT_API}/message/${match.ID}`);
      const detail = (await detailRes.json()) as { Text: string; Subject: string };
      const value = opts.matchText(detail);
      if (value) {
        return { subject: detail.Subject, matched: value };
      }
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`No Mailpit ${opts.errorLabel} found for ${recipientEmail}`);
}

export async function fetchLatestMailpitOtp(
  recipientEmail: string,
  opts?: { attempts?: number; intervalMs?: number }
): Promise<string> {
  const { matched } = await pollMailpitMessage(recipientEmail, {
    ...opts,
    matchText: (detail) => detail.Text.match(/\b(\d{6})\b/)?.[1] ?? null,
    errorLabel: "OTP email",
  });
  return matched;
}

export async function fetchLatestMailpitOtpWithSubject(
  recipientEmail: string,
  opts?: { attempts?: number; intervalMs?: number }
): Promise<{ code: string; subject: string }> {
  const { subject, matched } = await pollMailpitMessage(recipientEmail, {
    attempts: opts?.attempts ?? 15,
    intervalMs: opts?.intervalMs ?? 150,
    matchText: (detail) => detail.Text.match(/\b(\d{6})\b/)?.[1] ?? null,
    errorLabel: "OTP email",
  });
  return { code: matched, subject };
}

export async function fetchLatestMailpitVerifyToken(
  recipientEmail: string,
  opts?: { attempts?: number; intervalMs?: number }
): Promise<string> {
  const { matched } = await pollMailpitMessage(recipientEmail, {
    attempts: opts?.attempts ?? 25,
    intervalMs: opts?.intervalMs ?? 120,
    matchText: (detail) => detail.Text.match(/[?&]token=([A-Za-z0-9_-]{16,64})/)?.[1] ?? null,
    errorLabel: "verification email",
  });
  return matched;
}

export async function waitForMailpitSubject(
  recipientEmail: string,
  subjectSubstring: string,
  opts?: { attempts?: number; intervalMs?: number }
): Promise<string> {
  const { subject } = await pollMailpitMessage(recipientEmail, {
    ...opts,
    subjectSubstring,
    errorLabel: `email matching "${subjectSubstring}"`,
  });
  return subject;
}

export function extractPdfText(pdfBuffer: Buffer): string {
  const raw = pdfBuffer.toString("latin1");
  const chunks: string[] = [];
  // Use each object's /Length byte count so binary streams ending in 0x0d are never truncated by \r?\n.
  const streamStartRegex = /\bstream(?:\r\n|\n)/g;
  let match: RegExpExecArray | null;
  while ((match = streamStartRegex.exec(raw)) !== null) {
    const start = match.index + match[0].length;
    const dictStart = raw.lastIndexOf("<<", match.index);
    const dictEnd = raw.lastIndexOf(">>", match.index);
    const dict = dictStart >= 0 && dictEnd > dictStart ? raw.slice(dictStart, dictEnd) : "";
    const lenMatch = dict.match(/\/Length\s+(\d+)\b/);
    let streamBytes: Buffer;
    if (lenMatch) {
      const length = Number(lenMatch[1]);
      streamBytes = pdfBuffer.subarray(start, start + length);
      streamStartRegex.lastIndex = start + length;
    } else {
      const endIdx = raw.indexOf("\nendstream", start);
      if (endIdx < 0) continue;
      streamBytes = pdfBuffer.subarray(start, endIdx);
      streamStartRegex.lastIndex = endIdx + "\nendstream".length;
    }
    try {
      chunks.push(inflateSync(streamBytes).toString("latin1"));
    } catch {
      chunks.push(streamBytes.toString("latin1"));
    }
  }
  return chunks.join("\n");
}

/** Decode PDF TJ hex text arrays (ignoring kerning adjustments) to verify human-readable content. */
export function decodePdfReadableText(pdfBuffer: Buffer): string {
  const content = extractPdfText(pdfBuffer);
  const lines: string[] = [];
  const tjRegex = /\[([\s\S]*?)\]\s*TJ/g;
  let m: RegExpExecArray | null;
  while ((m = tjRegex.exec(content)) !== null) {
    let line = "";
    const hexToken = /<([0-9A-Fa-f]+)>/g;
    let h: RegExpExecArray | null;
    while ((h = hexToken.exec(m[1]!)) !== null) {
      const hex = h[1]!;
      for (let i = 0; i < hex.length; i += 2) {
        const byte = parseInt(hex.slice(i, i + 2), 16);
        if (byte >= 32 && byte <= 126) line += String.fromCharCode(byte);
      }
    }
    if (line.trim()) lines.push(line);
  }
  return lines.join("\n");
}
