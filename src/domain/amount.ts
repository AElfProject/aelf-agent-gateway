export type AelfAmountErrorCode =
  | "AMOUNT_DECIMALS_INVALID"
  | "AMOUNT_MALFORMED"
  | "AMOUNT_NEGATIVE"
  | "AMOUNT_TOO_PRECISE";

export class AelfAmountError extends Error {
  readonly code: AelfAmountErrorCode;

  constructor(code: AelfAmountErrorCode, message: string) {
    super(message);
    this.name = "AelfAmountError";
    this.code = code;
  }
}

export function toRawAmount(humanAmount: string, decimals: number): string {
  assertValidDecimals(decimals);
  const normalized = humanAmount.trim();

  if (normalized.startsWith("-")) {
    throw new AelfAmountError("AMOUNT_NEGATIVE", "Amount must not be negative");
  }

  const match = /^(?<whole>0|[1-9][0-9]*)(?:[.](?<fraction>[0-9]+))?$/u.exec(normalized);
  if (match?.groups === undefined) {
    throw new AelfAmountError("AMOUNT_MALFORMED", "Amount must be a decimal string");
  }

  const fraction = match.groups.fraction ?? "";
  if (fraction.length > decimals) {
    throw new AelfAmountError("AMOUNT_TOO_PRECISE", `Amount supports at most ${decimals} decimal places`);
  }

  const whole = match.groups.whole;
  if (whole === undefined) {
    throw new AelfAmountError("AMOUNT_MALFORMED", "Amount must include whole units");
  }

  const rawDigits = `${whole}${fraction.padEnd(decimals, "0")}`;
  return BigInt(rawDigits).toString();
}

export function fromRawAmount(rawAmount: string, decimals: number): string {
  assertValidDecimals(decimals);
  const normalized = rawAmount.trim();

  if (normalized.startsWith("-")) {
    throw new AelfAmountError("AMOUNT_NEGATIVE", "Raw amount must not be negative");
  }

  if (!/^(0|[1-9][0-9]*)$/u.test(normalized)) {
    throw new AelfAmountError("AMOUNT_MALFORMED", "Raw amount must be an integer string");
  }

  const canonicalRaw = BigInt(normalized).toString();
  if (decimals === 0) {
    return canonicalRaw;
  }

  const padded = canonicalRaw.padStart(decimals + 1, "0");
  const whole = padded.slice(0, -decimals);
  const fraction = padded.slice(-decimals).replace(/0+$/u, "");

  return fraction.length > 0 ? `${whole}.${fraction}` : whole;
}

function assertValidDecimals(decimals: number): void {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 255) {
    throw new AelfAmountError("AMOUNT_DECIMALS_INVALID", "Decimals must be an integer between 0 and 255");
  }
}
