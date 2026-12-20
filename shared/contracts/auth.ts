import { z } from "zod";
import { OtpChannelSchema } from "./common.js";

const TRIVIAL_PINS = new Set(["000000", "123456", "654321"]);

export const IndonesianPhoneSchema = z
  .string()
  .trim()
  .regex(/^(\+628|08)\d{8,13}$/, "Expected Indonesian mobile number (+628... or 08...)");

export const CustomerRegisterSchema = z.object({
  fullName: z.string().trim().min(2).max(80),
  email: z.string().trim().toLowerCase().email(),
  phone: IndonesianPhoneSchema,
  otpChannel: OtpChannelSchema,
  acceptedTerms: z.literal(true, {
    errorMap: () => ({ message: "Terms & Conditions must be accepted" }),
  }),
});

export const CustomerPinSchema = z
  .string()
  .regex(/^\d{6}$/, "PIN must be exactly 6 digits")
  .refine((pin) => !TRIVIAL_PINS.has(pin), "PIN is too easy to guess");

export const OtpCodeSchema = z.string().regex(/^\d{6}$/, "OTP must be 6 digits");

export const StaffPasswordSchema = /* @__PURE__ */ (() =>
  z
    .string()
    .min(12)
    .regex(/[a-z]/, "Must include lowercase letter")
    .regex(/[A-Z]/, "Must include uppercase letter")
    .regex(/\d/, "Must include digit")
    .regex(/[^A-Za-z0-9]/, "Must include symbol"))();

export const TotpCodeSchema = /* @__PURE__ */ (() =>
  z.string().regex(/^\d{6}$/, "TOTP must be 6 digits"))();
