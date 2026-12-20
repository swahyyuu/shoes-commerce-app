import net from "node:net";
import type { Pool } from "pg";
import type { OtpChannel } from "@aus/shared/contracts/common";
import { generateNonSequentialId } from "../crypto.js";
import type { AppEnv } from "../env.js";
import { AppError } from "../errors.js";

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
}

export interface OtpDeliveryInput {
  channel: OtpChannel;
  recipient: string;
  recipientMasked: string;
  purpose: string;
  code: string;
  expiresAt: Date;
}

export interface INotificationDeliveryAdapter {
  sendEmail(input: EmailMessage): Promise<void>;
  sendOtp(input: OtpDeliveryInput): Promise<void>;
}

function dotStuffCrlf(input: string): string {
  return input
    .replace(/\r?\n/g, "\r\n")
    .split("\r\n")
    .map((line) => (line.startsWith(".") ? `.${line}` : line))
    .join("\r\n");
}

function readSmtpReply(
  socket: net.Socket,
  bufferState: { buf: string },
  expectedCodes: number[]
): Promise<string> {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      socket.off("data", onData);
      socket.off("error", onError);
      socket.off("timeout", onTimeout);
    };
    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };
    const onTimeout = () => {
      cleanup();
      reject(new Error("SMTP command timed out"));
    };
    const tryParse = () => {
      const lines = bufferState.buf.split("\r\n");
      // Keep the incomplete trailing segment in the buffer.
      if (lines.length < 2) return;
      for (let i = 0; i < lines.length - 1; i++) {
        const line = lines[i]!;
        if (/^\d{3} /.test(line)) {
          const reply = lines.slice(0, i + 1).join("\r\n");
          bufferState.buf = lines.slice(i + 1).join("\r\n");
          const code = Number(line.slice(0, 3));
          cleanup();
          if (!expectedCodes.includes(code)) {
            reject(new Error(`Unexpected SMTP status ${code}: ${line}`));
            return;
          }
          resolve(reply);
          return;
        }
      }
    };
    const onData = (chunk: Buffer) => {
      bufferState.buf += chunk.toString("utf8");
      tryParse();
    };
    socket.on("data", onData);
    socket.on("error", onError);
    socket.on("timeout", onTimeout);
    tryParse();
  });
}

function sanitizeHeader(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim();
}

async function sendRawSmtp(
  host: string,
  port: number,
  from: string,
  msg: EmailMessage
): Promise<void> {
  const socket = net.createConnection({ host, port });
  socket.setTimeout(5_000);
  const state = { buf: "" };

  try {
    await new Promise<void>((resolve, reject) => {
      socket.once("connect", resolve);
      socket.once("error", reject);
      socket.once("timeout", () => reject(new Error("SMTP connection timed out")));
    });

    await readSmtpReply(socket, state, [220]);
    socket.write("EHLO aus.local\r\n");
    await readSmtpReply(socket, state, [250]);
    socket.write(`MAIL FROM:<${sanitizeHeader(from)}>\r\n`);
    await readSmtpReply(socket, state, [250]);
    socket.write(`RCPT TO:<${sanitizeHeader(msg.to)}>\r\n`);
    await readSmtpReply(socket, state, [250, 251]);
    socket.write("DATA\r\n");
    await readSmtpReply(socket, state, [354]);

    const payload = [
      `From: ${sanitizeHeader(from)}`,
      `To: ${sanitizeHeader(msg.to)}`,
      `Subject: ${sanitizeHeader(msg.subject)}`,
      `Date: ${new Date().toUTCString()}`,
      "MIME-Version: 1.0",
      "Content-Type: text/plain; charset=utf-8",
      "",
      dotStuffCrlf(msg.text),
      ".",
      "",
    ].join("\r\n");
    socket.write(payload);
    await readSmtpReply(socket, state, [250]);
    socket.write("QUIT\r\n");
    await readSmtpReply(socket, state, [221]).catch(() => undefined);
  } finally {
    socket.destroy();
  }
}

// shortcut: swap to Resend/Postmark + Twilio/Meta WA Cloud API in V2
export class MailpitAndSandboxOtpAdapter implements INotificationDeliveryAdapter {
  constructor(
    private readonly env: Pick<AppEnv, "SMTP_HOST" | "SMTP_PORT" | "SMTP_FROM" | "NODE_ENV">,
    private readonly customerPool: Pool
  ) {}

  async sendEmail(input: EmailMessage): Promise<void> {
    await sendRawSmtp(this.env.SMTP_HOST, this.env.SMTP_PORT, this.env.SMTP_FROM, input);
  }

  async sendOtp(input: OtpDeliveryInput): Promise<void> {
    if (input.channel === "email") {
      await this.sendEmail({
        to: input.recipient,
        subject: `Alpha Universal Sneakers — Verification Code (${input.purpose})`,
        text: [
          `Your Alpha Universal Sneakers verification code is: ${input.code}`,
          `Purpose: ${input.purpose}`,
          `This code expires in 5 minutes (${input.expiresAt.toISOString()}).`,
          "If you did not request this code, you can safely ignore this email.",
        ].join("\n"),
      });
      return;
    }

    if (this.env.NODE_ENV === "production") {
      throw new AppError(
        503,
        "CHANNEL_UNAVAILABLE",
        `${input.channel.toUpperCase()} OTP delivery is not enabled in live production yet. Please choose Email OTP.`
      );
    }

    await this.customerPool.query(
      `INSERT INTO auth_customer.sandbox_otp_inbox (
         id, channel, recipient_masked, purpose, preview_body, expires_at
       ) VALUES ($1,$2,$3,$4,$5,$6)`,
      [
        `sbx_${generateNonSequentialId(16)}`,
        input.channel,
        input.recipientMasked,
        input.purpose,
        `[${input.channel.toUpperCase()} SANDBOX] Code: ${input.code} (${input.purpose})`,
        input.expiresAt.toISOString(),
      ]
    );
  }
}
