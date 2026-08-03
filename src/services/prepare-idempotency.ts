import { GatewayHttpError } from "../schemas/errors.js";

const visibleIdempotencyKeyPattern = /^[\x21-\x7e]{8,128}$/u;

export function normalizePrepareIdempotencyKey(value: string): string {
  const normalized = value?.trim();
  if (normalized === undefined || !visibleIdempotencyKeyPattern.test(normalized)) {
    throw new GatewayHttpError("idempotencyKey must contain 8-128 visible ASCII characters", {
      code: "VALIDATION_ERROR",
      statusCode: 400,
      retriable: false
    });
  }
  return normalized;
}
