import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { PaymentChannel } from "@aus/shared/contracts/common";

export const PAYMENT_CHANNEL_LABELS: Record<PaymentChannel, string> = {
  gopay: "GoPay",
  ovo: "OVO",
  dana: "DANA",
  va_bca: "BCA Virtual Account",
  va_bni: "BNI Virtual Account",
  va_bri: "BRI Virtual Account",
  va_mandiri: "Mandiri Virtual Account",
  va_permata: "Permata Virtual Account",
  qris: "QRIS",
  alfamart: "Alfamart",
  indomaret: "Indomaret",
  card: "Credit / Debit Card",
};

const CHANNEL_PREFIX: Record<PaymentChannel, string> = {
  gopay: "GP",
  ovo: "OVO",
  dana: "DANA",
  va_bca: "VA-BCA",
  va_bni: "VA-BNI",
  va_bri: "VA-BRI",
  va_mandiri: "VA-MDR",
  va_permata: "VA-PRM",
  qris: "QRIS",
  alfamart: "ALFA",
  indomaret: "IDM",
  card: "CARD",
};

const CHANNEL_INSTRUCTIONS: Record<PaymentChannel, string[]> = {
  gopay: [
    "Open Gojek app (Sandbox Mode) and confirm the payment reference.",
    "Complete payment within 30 minutes before the reserved stock expires.",
  ],
  ovo: [
    "Open OVO app (Sandbox Mode) and approve the push notification.",
    "Complete payment within 30 minutes before the reserved stock expires.",
  ],
  dana: [
    "Open DANA app (Sandbox Mode) and enter the payment reference.",
    "Complete payment within 30 minutes before the reserved stock expires.",
  ],
  va_bca: [
    "Open BCA mobile / m-BCA -> m-Transfer -> BCA Virtual Account.",
    "Enter the VA reference code and confirm the exact integer IDR total.",
  ],
  va_bni: [
    "Open BNI Mobile Banking -> Transfer -> Virtual Account Billing.",
    "Enter the VA reference code and confirm the exact integer IDR total.",
  ],
  va_bri: [
    "Open BRImo -> BRIVA and enter the VA reference code.",
    "Confirm the exact integer IDR total within 30 minutes.",
  ],
  va_mandiri: [
    "Open Livin' by Mandiri -> Bayar -> Multipayment.",
    "Enter the VA reference code and confirm the exact integer IDR total.",
  ],
  va_permata: [
    "Open PermataMobile X -> Pembayaran -> Virtual Account.",
    "Enter the VA reference code and confirm the exact integer IDR total.",
  ],
  qris: [
    "Scan the dynamic Sandbox QRIS code with any supported Indonesian e-wallet.",
    "Verify the merchant name Alpha Universal Sneakers and exact IDR total.",
  ],
  alfamart: [
    "Visit any Alfamart counter and provide the OTC payment code to the cashier.",
    "Keep the printed receipt until order status updates to Paid.",
  ],
  indomaret: [
    "Visit any Indomaret counter and provide the OTC payment code to the cashier.",
    "Keep the printed receipt until order status updates to Paid.",
  ],
  card: [
    "Use the tokenized payment link from your order details (no card numbers stored).",
    "Complete authorization within 30 minutes before the reserved stock expires.",
  ],
};

export interface CreatePaymentInstructionInput {
  orderToken: string;
  lookupCode: string;
  channel: PaymentChannel;
  amountIdr: number;
  expiresAt: Date;
}

export interface PaymentInstruction {
  channel: PaymentChannel;
  label: string;
  referenceCode: string;
  amountIdr: number;
  expiresAt: string;
  sandboxMode: boolean;
  instructions: string[];
}

export interface IPaymentGatewayAdapter {
  createPaymentInstruction(input: CreatePaymentInstructionInput): Promise<PaymentInstruction>;
  signWebhookPayload(rawBody: string): string;
  verifyWebhookSignature(rawBody: string, signatureHeader: string | undefined): boolean;
}

function randomDigits(length: number): string {
  const bytes = randomBytes(length * 2);
  let out = "";
  for (const b of bytes) {
    if (b < 250 && out.length < length) {
      out += String(b % 10);
    }
  }
  return out.length === length ? out : randomBytes(length).toString("hex").slice(0, length);
}

// shortcut: swap to Midtrans Snap/Core or Xendit live keys in V2
export class SandboxIdrPaymentAdapter implements IPaymentGatewayAdapter {
  private readonly webhookSecret: string;

  constructor(webhookSecret: string) {
    if (
      typeof webhookSecret !== "string" ||
      webhookSecret.length < 32 ||
      /<replace/i.test(webhookSecret)
    ) {
      throw new Error("PAYMENT_WEBHOOK_SECRET must be at least 32 characters and non-placeholder");
    }
    this.webhookSecret = webhookSecret;
  }

  async createPaymentInstruction(
    input: CreatePaymentInstructionInput
  ): Promise<PaymentInstruction> {
    const prefix = CHANNEL_PREFIX[input.channel];
    const suffix = randomDigits(input.channel.startsWith("va_") ? 12 : 10);
    return {
      channel: input.channel,
      label: PAYMENT_CHANNEL_LABELS[input.channel],
      referenceCode: `${prefix}-${suffix}`,
      amountIdr: input.amountIdr,
      expiresAt: input.expiresAt.toISOString(),
      sandboxMode: true,
      instructions: [...CHANNEL_INSTRUCTIONS[input.channel]],
    };
  }

  signWebhookPayload(rawBody: string): string {
    return createHmac("sha256", this.webhookSecret).update(rawBody, "utf8").digest("hex");
  }

  verifyWebhookSignature(rawBody: string, signatureHeader: string | undefined): boolean {
    if (!signatureHeader || typeof signatureHeader !== "string") return false;
    const normalized = signatureHeader.trim().replace(/^sha256=/i, "");
    if (!/^[0-9a-f]{64}$/i.test(normalized)) return false;

    const expectedHex = this.signWebhookPayload(rawBody);
    const actual = Buffer.from(normalized.toLowerCase(), "hex");
    const expected = Buffer.from(expectedHex, "hex");
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  }
}
