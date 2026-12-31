export const CHAT_AUTO_REPLY_MAX_LENGTH = 500;

export const ALLOWED_CHAT_AUTO_REPLY_TOKENS = [
  "customer_name",
  "product_name",
  "colorway",
  "stock_status",
] as const;

export type ChatAutoReplyToken = (typeof ALLOWED_CHAT_AUTO_REPLY_TOKENS)[number];

const ALLOWED_TOKEN_SET: ReadonlySet<string> = new Set(ALLOWED_CHAT_AUTO_REPLY_TOKENS);

export const DEFAULT_CHAT_AUTO_REPLY_BODY =
  "Hi {{customer_name}}, thanks for asking about {{product_name}} ({{colorway}}). Current status: {{stock_status}}. Our team will reply shortly.";

export interface ChatAutoReplyVars {
  customerName?: string | null;
  productName?: string | null;
  colorway?: string | null;
  stockStatus?: string | null;
}

export type ChatAutoReplyValidationResult =
  | { ok: true; normalized: string }
  | { ok: false; error: string; invalidTokens?: string[] };

const TOKEN_PATTERN = /\{\{([^{}]*)\}\}/g;

export function validateChatAutoReplyTemplate(
  rawBody: string,
  enabled: boolean
): ChatAutoReplyValidationResult {
  const normalized = rawBody.trim();
  if (enabled && normalized.length === 0) {
    return { ok: false, error: "Auto-Reply message is required when enabled." };
  }
  if (normalized.length > CHAT_AUTO_REPLY_MAX_LENGTH) {
    return {
      ok: false,
      error: `Auto-Reply message must be ${CHAT_AUTO_REPLY_MAX_LENGTH} characters or fewer.`,
    };
  }
  if (normalized.length === 0) {
    return { ok: true, normalized };
  }

  const invalidTokens: string[] = [];
  const seen = new Set<string>();
  for (const match of normalized.matchAll(TOKEN_PATTERN)) {
    const rawToken = match[0];
    const tokenName = (match[1] ?? "").trim();
    if (!ALLOWED_TOKEN_SET.has(tokenName) && !seen.has(rawToken)) {
      seen.add(rawToken);
      invalidTokens.push(rawToken);
    }
  }

  const remainder = normalized.replace(TOKEN_PATTERN, "");
  if (remainder.includes("{{") || remainder.includes("}}")) {
    return {
      ok: false,
      error:
        invalidTokens.length > 0
          ? `Malformed or unclosed token syntax, plus disallowed token(s): ${invalidTokens.join(", ")}.`
          : "Malformed or unclosed {{...}} token syntax. Use only {{customer_name}}, {{product_name}}, {{colorway}}, or {{stock_status}}.",
      ...(invalidTokens.length > 0 ? { invalidTokens } : {}),
    };
  }

  if (invalidTokens.length > 0) {
    return {
      ok: false,
      error: `Disallowed token(s): ${invalidTokens.join(", ")}. Allowed tokens: ${ALLOWED_CHAT_AUTO_REPLY_TOKENS.map((t) => `{{${t}}}`).join(", ")}.`,
      invalidTokens,
    };
  }

  return { ok: true, normalized };
}

export function renderChatAutoReplyTemplate(
  template: string,
  vars: ChatAutoReplyVars
): string {
  const lookup: Record<ChatAutoReplyToken, string> = {
    customer_name: vars.customerName?.trim() || "there",
    product_name: vars.productName?.trim() || "this sneaker",
    colorway: vars.colorway?.trim() || "selected style",
    stock_status: vars.stockStatus?.trim() || "In Stock",
  };
  return template.replace(TOKEN_PATTERN, (raw, name: string) => {
    const key = name.trim();
    if (ALLOWED_TOKEN_SET.has(key)) {
      return lookup[key as ChatAutoReplyToken];
    }
    return raw;
  });
}

export function computeChatStockStatus(
  variants: ReadonlyArray<{
    stockAvailable: number;
    lowStockThreshold: number;
    isActive?: boolean;
  }>
): "In Stock" | "Low Stock" | "Out of Stock" {
  const active = variants.filter((v) => v.isActive !== false);
  const total = active.reduce((sum, v) => sum + Math.max(0, v.stockAvailable), 0);
  if (total === 0) return "Out of Stock";
  const hasComfortableStock = active.some((v) => v.stockAvailable > v.lowStockThreshold);
  return hasComfortableStock ? "In Stock" : "Low Stock";
}
