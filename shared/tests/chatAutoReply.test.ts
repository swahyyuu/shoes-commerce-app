import { describe, expect, it } from "vitest";
import {
  ALLOWED_CHAT_AUTO_REPLY_TOKENS,
  CHAT_AUTO_REPLY_MAX_LENGTH,
  computeChatStockStatus,
  renderChatAutoReplyTemplate,
  validateChatAutoReplyTemplate,
} from "../utils/chatAutoReply.js";

describe("shared/utils/chatAutoReply", () => {
  it("accepts strictly allowlisted tokens within 500 chars", () => {
    expect(ALLOWED_CHAT_AUTO_REPLY_TOKENS).toEqual([
      "customer_name",
      "product_name",
      "colorway",
      "stock_status",
    ]);
    const valid = validateChatAutoReplyTemplate(
      "  Hi {{customer_name}}, thanks for asking about {{product_name}} ({{colorway}}). Status: {{stock_status}}.  ",
      true
    );
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.normalized.startsWith("Hi ")).toBe(true);
      expect(valid.normalized.endsWith(".")).toBe(true);
    }
  });

  it("rejects empty enabled templates and bodies exceeding 500 chars", () => {
    const emptyEnabled = validateChatAutoReplyTemplate("   ", true);
    expect(emptyEnabled.ok).toBe(false);

    const emptyDisabled = validateChatAutoReplyTemplate("   ", false);
    expect(emptyDisabled.ok).toBe(true);

    const tooLong = validateChatAutoReplyTemplate("a".repeat(CHAT_AUTO_REPLY_MAX_LENGTH + 1), true);
    expect(tooLong.ok).toBe(false);
  });

  it("rejects unknown or malformed tokens cleanly", () => {
    const unknown = validateChatAutoReplyTemplate(
      "Hello {{customer_name}}, key={{secret}} and {{order_id}}!",
      true
    );
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) {
      expect(unknown.invalidTokens).toEqual(["{{secret}}", "{{order_id}}"]);
      expect(unknown.error).toContain("{{secret}}");
      expect(unknown.error).toContain("{{order_id}}");
    }

    const unclosed = validateChatAutoReplyTemplate("Hi {{customer_name", true);
    expect(unclosed.ok).toBe(false);
    expect(unclosed.ok ? "" : unclosed.error).toMatch(/malformed|unclosed/i);

    const strayClose = validateChatAutoReplyTemplate("Hi customer_name}}", true);
    expect(strayClose.ok).toBe(false);
  });

  it("renders plain text in a single pass with safe fallbacks and preserves HTML literally", () => {
    const rendered = renderChatAutoReplyTemplate(
      "Hi {{customer_name}}, {{product_name}} ({{colorway}}) is {{stock_status}}.",
      {
        customerName: "{{product_name}} <script>alert(1)</script>",
        productName: "Air Force 1 Low",
        colorway: "",
        stockStatus: "In Stock",
      }
    );
    expect(rendered).toBe(
      "Hi {{product_name}} <script>alert(1)</script>, Air Force 1 Low (selected style) is In Stock."
    );
  });

  it("computes stock_status across active variants", () => {
    expect(computeChatStockStatus([])).toBe("Out of Stock");
    expect(
      computeChatStockStatus([
        { stockAvailable: 0, lowStockThreshold: 3, isActive: true },
        { stockAvailable: 10, lowStockThreshold: 3, isActive: false },
      ])
    ).toBe("Out of Stock");
    expect(
      computeChatStockStatus([
        { stockAvailable: 2, lowStockThreshold: 3, isActive: true },
        { stockAvailable: 0, lowStockThreshold: 3, isActive: true },
      ])
    ).toBe("Low Stock");
    expect(
      computeChatStockStatus([
        { stockAvailable: 2, lowStockThreshold: 3, isActive: true },
        { stockAvailable: 8, lowStockThreshold: 3, isActive: true },
      ])
    ).toBe("In Stock");
  });
});
