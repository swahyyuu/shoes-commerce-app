import type { ClipboardEvent, FormEvent } from "react";
import {
  sanitizeAlphaInput,
  sanitizeDecimalInput,
  sanitizeNumericInput,
} from "@aus/shared/utils/inputGuards";

export { sanitizeAlphaInput, sanitizeDecimalInput, sanitizeNumericInput };

/** Block non-digit characters during keyboard/text insertion while preserving IME composition & multi-char autofill. */
export function guardNumericBeforeInput(e: FormEvent<HTMLInputElement>): void {
  const native = e.nativeEvent as InputEvent;
  if (native.isComposing || !native.data || native.data.length > 1) return;
  if (/[^0-9]/.test(native.data)) {
    e.preventDefault();
  }
}

/** Block non-decimal characters during keyboard/text insertion while preserving IME composition & multi-char autofill. */
export function guardDecimalBeforeInput(
  e: FormEvent<HTMLInputElement>,
  maxDecimals = 2
): void {
  const native = e.nativeEvent as InputEvent;
  if (native.isComposing || !native.data || native.data.length > 1) return;
  const target = e.currentTarget;
  const start = target.selectionStart ?? target.value.length;
  const end = target.selectionEnd ?? target.value.length;
  const nextValue = target.value.slice(0, start) + native.data + target.value.slice(end);
  if (/[^0-9.]/.test(native.data) || sanitizeDecimalInput(nextValue, maxDecimals) !== nextValue) {
    e.preventDefault();
  }
}

/** Block digits and disallowed symbols during keyboard/text insertion while preserving IME composition & multi-char autofill. */
export function guardAlphaBeforeInput(e: FormEvent<HTMLInputElement>): void {
  const native = e.nativeEvent as InputEvent;
  if (native.isComposing || !native.data || native.data.length > 1) return;
  if (/[^\p{L}\p{M}\s'.-]/u.test(native.data)) {
    e.preventDefault();
  }
}

/** Insert sanitized pasted text into controlled inputs (used alongside onChange sanitizers). */
export function handleSanitizedPaste(
  e: ClipboardEvent<HTMLInputElement>,
  sanitize: (raw: string) => string,
  applyValue: (next: string) => void
): void {
  const pasted = e.clipboardData.getData("text");
  if (!pasted) return;
  const cleaned = sanitize(pasted);
  if (cleaned === pasted) return;
  e.preventDefault();
  const target = e.currentTarget;
  const start = target.selectionStart ?? target.value.length;
  const end = target.selectionEnd ?? target.value.length;
  const next = sanitize(target.value.slice(0, start) + cleaned + target.value.slice(end));
  applyValue(next);
}

/** Reusable prop bundle for strict numeric-only inputs (type="text" + inputMode="numeric"). */
export function numericInputProps(onValue: (next: string) => void, maxLength?: number) {
  return {
    type: "text" as const,
    inputMode: "numeric" as const,
    ...(maxLength !== undefined ? { maxLength } : {}),
    onBeforeInput: guardNumericBeforeInput,
    onPaste: (e: ClipboardEvent<HTMLInputElement>) =>
      handleSanitizedPaste(
        e,
        (raw) => {
          const clean = sanitizeNumericInput(raw);
          return maxLength !== undefined ? clean.slice(0, maxLength) : clean;
        },
        onValue
      ),
  };
}

/** Reusable prop bundle for strict decimal inputs (type="text" + inputMode="decimal"). */
export function decimalInputProps(onValue: (next: string) => void, maxDecimals = 2) {
  return {
    type: "text" as const,
    inputMode: "decimal" as const,
    onBeforeInput: (e: FormEvent<HTMLInputElement>) => guardDecimalBeforeInput(e, maxDecimals),
    onPaste: (e: ClipboardEvent<HTMLInputElement>) =>
      handleSanitizedPaste(e, (raw) => sanitizeDecimalInput(raw, maxDecimals), onValue),
  };
}

/** Reusable prop bundle for strict alphabet-only person/location name inputs. */
export function alphaInputProps(onValue: (next: string) => void, maxLength?: number) {
  return {
    type: "text" as const,
    onBeforeInput: guardAlphaBeforeInput,
    onPaste: (e: ClipboardEvent<HTMLInputElement>) =>
      handleSanitizedPaste(
        e,
        (raw) => {
          const clean = sanitizeAlphaInput(raw);
          return maxLength !== undefined ? clean.slice(0, maxLength) : clean;
        },
        onValue
      ),
  };
}
