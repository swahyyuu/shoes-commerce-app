import { z } from "zod";
import { ALPHA_NAME_REGEX } from "../utils/inputGuards.js";
import { OtpChannelSchema } from "./common.js";

const TRIVIAL_PINS = new Set(["000000", "123456", "654321"]);

export const IndonesianPhoneSchema = z
  .string()
  .trim()
  .regex(/^(\+628|08)\d{8,13}$/, "Expected Indonesian mobile number (+628... or 08...)");

export const CustomerPasswordSchema = z
  .string()
  .min(8, "Password must be at least 8 characters")
  .max(128, "Password must be at most 128 characters")
  .regex(/[a-z]/, "Password must include a lowercase letter")
  .regex(/[A-Z]/, "Password must include an uppercase letter")
  .regex(/\d/, "Password must include a number");

export const CustomerRegisterSchema = z.object({
  fullName: z
    .string()
    .trim()
    .min(2)
    .max(80)
    .regex(ALPHA_NAME_REGEX, "Full name may only contain letters, spaces, apostrophes, hyphens, and periods"),
  email: z.string().trim().toLowerCase().email(),
  phone: IndonesianPhoneSchema.optional(),
  password: CustomerPasswordSchema.optional(),
  otpChannel: OtpChannelSchema.default("email"),
  acceptedTerms: z.literal(true, {
    errorMap: () => ({ message: "Terms & Conditions must be accepted" }),
  }),
});

export const CustomerRegisterRequestOtpSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email address"),
});

export const CustomerRegisterVerifyOtpSchema = z.object({
  challengeId: z.string().min(8).max(64),
  code: z.string().regex(/^\d{6}$/, "Verification code must be 6 digits"),
});

export const CustomerRegisterCompleteSchema = z
  .object({
    registrationToken: z.string().min(20).max(128),
    fullName: z
      .string()
      .trim()
      .min(2, "Full name must be at least 2 characters")
      .max(80)
      .regex(ALPHA_NAME_REGEX, "Full name may only contain letters, spaces, apostrophes, hyphens, and periods"),
    password: CustomerPasswordSchema,
    confirmPassword: z.string().min(1, "Please confirm your password"),
    acceptedTerms: z.literal(true, {
      errorMap: () => ({ message: "Terms & Conditions and Privacy Policy must be accepted" }),
    }),
  })
  .refine((d) => d.password === d.confirmPassword, {
    path: ["confirmPassword"],
    message: "Passwords do not match",
  });

export const CustomerPasswordLoginSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email address"),
  password: z.string().min(1, "Password is required").max(128),
});

export const CustomerPinSetupConfirmSchema = z
  .object({
    pin: z
      .string()
      .regex(/^\d{6}$/, "PIN must be exactly 6 digits")
      .refine((pin) => !TRIVIAL_PINS.has(pin), "PIN is too easy to guess"),
    confirmPin: z.string().regex(/^\d{6}$/, "Confirm PIN must be exactly 6 digits"),
  })
  .refine((d) => d.pin === d.confirmPin, {
    path: ["confirmPin"],
    message: "PINs do not match",
  });

export const CustomerPinSchema = z
  .string()
  .regex(/^\d{6}$/, "PIN must be exactly 6 digits")
  .refine((pin) => !TRIVIAL_PINS.has(pin), "PIN is too easy to guess");

export const OtpCodeSchema = z.string().regex(/^\d{6}$/, "OTP must be 6 digits");

export const CustomerProfileUpdateSchema = z.object({
  fullName: z
    .string()
    .trim()
    .min(2, "Full name must be at least 2 characters")
    .max(80)
    .regex(ALPHA_NAME_REGEX, "Full name may only contain letters, spaces, apostrophes, hyphens, and periods")
    .optional(),
  phone: IndonesianPhoneSchema.optional(),
  themePreference: z.enum(["light", "dark", "system"]).optional(),
});

export const CustomerEmailChangeRequestOtpSchema = z.object({
  newEmail: z.string().trim().toLowerCase().email("Enter a valid email address"),
});

export const CustomerEmailChangeVerifyOtpSchema = z.object({
  challengeId: z.string().min(8).max(64),
  code: z.string().regex(/^\d{6}$/, "Verification code must be 6 digits"),
});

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
