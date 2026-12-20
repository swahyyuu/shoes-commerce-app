import type { FastifyRequest } from "fastify";
import { TypedConfirmationHeaderSchema } from "@aus/shared/contracts/governance";
import { AppError } from "../common/index.js";

export function extractTypedConfirmationToken(req: FastifyRequest): unknown {
  const body = req.body;
  if (body && typeof body === "object" && "typedConfirmationToken" in body) {
    return (body as Record<string, unknown>).typedConfirmationToken;
  }
  const headerVal = req.headers["x-typed-confirmation-token"];
  if (typeof headerVal === "string") return headerVal;
  return undefined;
}

/**
 * Enforce Policy A server-side 2-step typed double-confirmation BEFORE any DB write or audit row.
 * Missing or mismatched tokens throw HTTP 422 Unprocessable Entity.
 */
export function assertTypedConfirmation(providedToken: unknown, expectedToken: string): void {
  const parsed = TypedConfirmationHeaderSchema.safeParse({
    typedConfirmationToken: providedToken,
  });
  if (!parsed.success || parsed.data.typedConfirmationToken !== expectedToken) {
    throw new AppError(
      422,
      "TYPED_CONFIRMATION_MISMATCH",
      `Typed confirmation token mismatch. Expected exact "${expectedToken}" (case-sensitive).`,
      { expectedToken }
    );
  }
}
