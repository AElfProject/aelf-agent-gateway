import type {
  FixtureChainId,
  FixtureExposureInput,
  FixturePlanStep,
  FixtureStepId,
  ReviewedFixturePlan
} from "../domain/fixture-closure.js";

export interface FixtureObservationFields {
  readonly symbol?: string;
  readonly publicId?: string;
  readonly amountRaw?: string;
  readonly quantity?: string;
}

export interface FixtureConfirmedPublicReadback extends FixtureObservationFields {
  readonly stepId: FixtureStepId;
  readonly chainId: FixtureChainId;
  readonly transactionId: string;
  readonly publicNodeConfirmed: true;
  readonly observedStateDigest: string;
  readonly confirmedExposure: FixtureExposureInput;
}

export interface FixtureConfirmedPublicReadbackContext {
  readonly plan: ReviewedFixturePlan;
  readonly step: FixturePlanStep;
  readonly prepareId: string;
  readonly transactionId: string;
  readonly transactionDetails: Readonly<Record<string, unknown>>;
  readonly checkedAt: string;
  readonly signal: AbortSignal;
}

export interface FixtureConfirmedPublicReadbackReader {
  read(context: FixtureConfirmedPublicReadbackContext): Promise<FixtureConfirmedPublicReadback>;
}

interface FixtureTransactionEventRule {
  readonly names: readonly string[];
  readonly symbolKeys?: readonly string[];
  readonly publicIdKeys?: readonly string[];
  readonly amountKeys?: readonly string[];
  readonly quantityKeys?: readonly string[];
}

const eventRules: Readonly<Partial<Record<FixtureStepId, FixtureTransactionEventRule>>> = Object.freeze({
  "FT-SEED-PAYMENT-APPROVE": eventRule(["Approved", "AllowanceChanged"], ["symbol", "tokenSymbol"]),
  "FT-SEED-PURCHASE": eventRule(["SeedCreated", "TokenCreated"], ["symbol", "seedSymbol", "tokenSymbol"]),
  "FT-SEED-APPROVE": eventRule(["Approved", "AllowanceChanged"], ["symbol", "tokenSymbol"]),
  "FT-CREATE": eventRule(["TokenCreated"], ["symbol", "tokenSymbol"]),
  "FT-ISSUE": eventRule(["Issued", "TokenIssued"], ["symbol", "tokenSymbol"]),
  "DAO-CREATE": eventRule(["DAOCreated", "OrganizationCreated"], undefined, ["daoId", "organizationId"]),
  "DAO-PROPOSAL": eventRule(["ProposalCreated"], undefined, ["proposalId"]),
  "DAO-VOTE": eventRule(["Voted", "VoteRecorded"], undefined, ["voteId", "votingItemId"]),
  "NFT-SEED-PAYMENT-APPROVE": eventRule(["Approved", "AllowanceChanged"], ["symbol", "tokenSymbol"]),
  "NFT-SEED-PURCHASE": eventRule(["SeedCreated", "TokenCreated"], ["symbol", "seedSymbol", "tokenSymbol"]),
  "NFT-COLLECTION-APPROVE": eventRule(["Approved", "AllowanceChanged"], ["symbol", "tokenSymbol"]),
  "NFT-COLLECTION-CREATE": eventRule(["CollectionCreated", "TokenCreated"], ["symbol", "collectionSymbol"]),
  "NFT-ITEM-CREATE": eventRule(["ItemCreated", "NFTCreated", "TokenCreated"], ["symbol", "itemSymbol"]),
  "NFT-LIST-APPROVE": eventRule(["Approved", "AllowanceChanged"], ["symbol", "tokenSymbol"]),
  "NFT-LIST": eventRule(["Listed", "NFTListed"], ["symbol", "itemSymbol"], ["listingId"]),
  "NFT-BUY-APPROVE": eventRule(["Approved", "AllowanceChanged"], ["symbol", "tokenSymbol"]),
  "NFT-BUY": eventRule(["Bought", "NFTBought", "Transferred"], ["symbol", "itemSymbol"], ["listingId"]),
  "NFT-RETURN": eventRule(["Transferred", "NFTTransferred"], ["symbol", "itemSymbol"])
});

export function projectFixtureObservationFields(input: {
  readonly stepId: FixtureStepId;
  readonly publicReadback: unknown;
  readonly transactionDetails: unknown;
}): FixtureObservationFields {
  const readback = requireRecord(input.publicReadback, "public readback");
  const rule = eventRules[input.stepId];
  const event = rule === undefined
    ? undefined
    : transactionLogs(input.transactionDetails).find((candidate) =>
      rule.names.includes(eventName(candidate))
    );
  const symbol = event === undefined
    ? firstText(readback, "symbol")
    : firstText(event, ...(rule?.symbolKeys ?? [])) ?? firstText(readback, "symbol");
  const publicId = event === undefined
    ? firstText(readback, "publicId")
    : firstText(event, ...(rule?.publicIdKeys ?? [])) ?? firstText(readback, "publicId");
  const amountRaw = event === undefined
    ? firstRaw(readback, "amountRaw")
    : firstRaw(event, ...(rule?.amountKeys ?? [])) ?? firstRaw(readback, "amountRaw");
  const quantity = event === undefined
    ? firstRaw(readback, "quantity")
    : firstRaw(event, ...(rule?.quantityKeys ?? [])) ?? firstRaw(readback, "quantity");
  return Object.freeze({
    ...(symbol === undefined ? {} : { symbol }),
    ...(publicId === undefined ? {} : { publicId }),
    ...(amountRaw === undefined ? {} : { amountRaw }),
    ...(quantity === undefined ? {} : { quantity })
  });
}

function eventRule(
  names: readonly string[],
  symbolKeys?: readonly string[],
  publicIdKeys?: readonly string[],
  amountKeys?: readonly string[],
  quantityKeys?: readonly string[]
): FixtureTransactionEventRule {
  return Object.freeze({
    names: Object.freeze([...names]),
    ...(symbolKeys === undefined ? {} : { symbolKeys: Object.freeze([...symbolKeys]) }),
    ...(publicIdKeys === undefined ? {} : { publicIdKeys: Object.freeze([...publicIdKeys]) }),
    ...(amountKeys === undefined ? {} : { amountKeys: Object.freeze([...amountKeys]) }),
    ...(quantityKeys === undefined ? {} : { quantityKeys: Object.freeze([...quantityKeys]) })
  });
}

function transactionLogs(value: unknown): readonly Record<string, unknown>[] {
  const details = requireRecord(value, "transaction details");
  for (const key of ["logs", "Logs"] as const) {
    const logs = details[key];
    if (Array.isArray(logs)) {
      return logs.map((entry) => requireRecord(entry, "transaction log"));
    }
  }
  for (const key of ["result", "Result", "data", "Data"] as const) {
    const nested = details[key];
    if (nested !== undefined) return transactionLogs(nested);
  }
  return [];
}

function eventName(event: Record<string, unknown>): string {
  return firstText(event, "name", "Name", "eventName", "EventName") ?? "";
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
