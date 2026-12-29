import { z } from "zod";

/** Strict ASCII digits only (0-9). */
export const NUMERIC_ONLY_REGEX = /^\d+$/;

/** Digits with optional single decimal fraction. */
export const DECIMAL_ONLY_REGEX = /^\d+(?:\.\d+)?$/;

/** Unicode/ASCII letters, spaces, apostrophe, hyphen, and period (no digits/symbols). */
export const ALPHA_NAME_REGEX = /^[\p{L}\p{M}\s'.-]+$/u;

/** Strip everything except ASCII digits 0-9. */
export function sanitizeNumericInput(raw: string): string {
  return raw.replace(/[^0-9]/g, "");
}

/** Allow ASCII digits and at most one decimal point, capped at `maxDecimals`. */
export function sanitizeDecimalInput(raw: string, maxDecimals = 2): string {
  const cleaned = raw.replace(/[^0-9.]/g, "");
  const dotIdx = cleaned.indexOf(".");
  if (dotIdx === -1) return cleaned;
  const intPart = cleaned.slice(0, dotIdx);
  const fracPart = cleaned.slice(dotIdx + 1).replace(/\./g, "");
  if (maxDecimals <= 0) return intPart;
  return `${intPart}.${fracPart.slice(0, maxDecimals)}`;
}

/** Allow Unicode/ASCII letters, spaces, apostrophe ('), hyphen (-), and period (.) — blocks digits & symbols. */
export function sanitizeAlphaInput(raw: string): string {
  return raw.replace(/[^\p{L}\p{M}\s'.-]/gu, "");
}

export function numericOnlyStringSchema(label: string) {
  return z
    .string()
    .trim()
    .min(1, `${label} is required`)
    .regex(NUMERIC_ONLY_REGEX, `${label} must contain numbers only`);
}

export function positiveIntStringSchema(label: string) {
  return z
    .string()
    .trim()
    .regex(NUMERIC_ONLY_REGEX, `${label} must contain numbers only`)
    .refine((v) => Number(v) > 0, `${label} must be greater than 0`);
}

export function alphaOnlyNameSchema(label: string, min = 2, max = 120) {
  return z
    .string()
    .trim()
    .min(min, `${label} must be at least ${min} characters`)
    .max(max, `${label} must be at most ${max} characters`)
    .regex(ALPHA_NAME_REGEX, `${label} may only contain letters, spaces, apostrophes, hyphens, and periods`);
}

export function validateStrictIntOrDecimalField(
  raw: unknown,
  label: string,
  options?: { allowDecimal?: boolean; min?: number; max?: number; nullable?: boolean }
): string | null {
  if (raw === null || raw === undefined || raw === "") {
    return options?.nullable ? null : `${label} is required`;
  }
  const str = String(raw).trim();
  const re = options?.allowDecimal ? DECIMAL_ONLY_REGEX : NUMERIC_ONLY_REGEX;
  if (!re.test(str)) {
    return `${label} must contain numbers only`;
  }
  const num = Number(str);
  if (!Number.isFinite(num)) return `${label} must be a valid number`;
  if (options?.min !== undefined && num < options.min) return `${label} must be at least ${options.min}`;
  if (options?.max !== undefined && num > options.max) return `${label} must be at most ${options.max}`;
  return null;
}

/**
 * Helper for numeric API fields that may arrive as JSON strings from bypassed clients:
 * rejects alphabetic/symbol strings with a clear 422 message rather than coercing to NaN.
 */
export function strictNumberSchema(
  label: string,
  options?: { allowDecimal?: boolean; min?: number; max?: number; int?: boolean }
) {
  const re = options?.allowDecimal ? DECIMAL_ONLY_REGEX : NUMERIC_ONLY_REGEX;
  return z
    .union([z.number(), z.string()])
    .transform((val, ctx) => {
      if (typeof val === "string") {
        const trimmed = val.trim();
        if (!trimmed || !re.test(trimmed)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `${label} must contain numbers only`,
          });
          return z.NEVER;
        }
        return Number(trimmed);
      }
      if (!Number.isFinite(val)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `${label} must contain numbers only`,
        });
        return z.NEVER;
      }
      return val;
    })
    .superRefine((num, ctx) => {
      if ((options?.int ?? !options?.allowDecimal) && !Number.isInteger(num)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `${label} must be a whole number`,
        });
      }
      if (options?.min !== undefined && num < options.min) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `${label} must be at least ${options.min}`,
        });
      }
      if (options?.max !== undefined && num > options.max) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `${label} must be at most ${options.max}`,
        });
      }
    });
}
