import type { FixtureStepId } from "../domain/fixture-closure.js";

export interface FixtureObservationFields {
  readonly symbol?: string;
  readonly publicId?: string;
  readonly amountRaw?: string;
  readonly quantity?: string;
}

export function projectFixtureObservationFields(input: {
  readonly stepId: FixtureStepId;
  readonly prepareFacts: unknown;
  readonly transactionDetails: unknown;
}): FixtureObservationFields {
  const facts = requireRecord(input.prepareFacts, "prepare facts");
  const symbol = firstText(facts, "symbol", "parentSymbol", "governanceToken", "votingToken");
  const publicId = firstText(facts, "daoId", "proposalId", "listingId", "votingItemId");
  const amountRaw = firstRaw(facts, "amount", "maximumPayment", "maxPrice", "maxPayment", "paymentAmount");
  const quantity = firstRaw(facts, "quantity");
  return {
    ...(symbol === undefined ? {} : { symbol }),
    ...(publicId === undefined ? {} : { publicId }),
    ...(amountRaw === undefined ? {} : { amountRaw }),
    ...(quantity === undefined ? {} : { quantity })
  };
}

function requireRecord(value: unknown, label: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`Fixture ${label} is invalid`);
  }
  return value as Record<string, unknown>;
}

function firstText(source: Record<string, unknown>, ...keys: readonly string[]): string | undefined {
  for (const key of keys) {
    if (typeof source[key] === "string" && source[key] !== "") return source[key] as string;
  }
  return undefined;
}

function firstRaw(source: Record<string, unknown>, ...keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = source[key];
    if (typeof value === "string" && /^(0|[1-9][0-9]*)$/u.test(value)) return value;
  }
  return undefined;
}
