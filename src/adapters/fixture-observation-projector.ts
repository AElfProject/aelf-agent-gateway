import type {
  FixtureChainId,
  FixtureExposureInput,
  FixtureStepId
} from "../domain/fixture-closure.js";
import { fixtureDigest } from "../domain/fixture-closure.js";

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
  readonly transaction: {
    readonly chainId: FixtureChainId;
    readonly transactionId: string;
    readonly details: Readonly<Record<string, unknown>>;
  };
  readonly coordinates: {
    readonly stepId: FixtureStepId;
    readonly walletAddress: string;
  };
  readonly checkedAt: string;
  readonly signal: AbortSignal;
}

export interface FixtureConfirmedPublicReadbackReader {
  read(context: FixtureConfirmedPublicReadbackContext): Promise<FixtureConfirmedPublicReadback>;
}

export interface FixtureConfirmedPublicStateSource {
  read(input: {
    readonly stepId: FixtureStepId;
    readonly chainId: FixtureChainId;
    readonly transactionId: string;
    readonly walletAddress: string;
    readonly checkedAt: string;
    readonly signal: AbortSignal;
    readonly transactionEvent: Readonly<Record<string, unknown>>;
    readonly symbol?: string;
    readonly publicId?: string;
    readonly amountRaw?: string;
    readonly quantity?: string;
  }): Promise<{
    readonly chainId: FixtureChainId;
    readonly transactionId: string;
    readonly publicNodeConfirmed: true;
    readonly publicState: Readonly<Record<string, unknown>>;
  }>;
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

export function createFixtureConfirmedPublicReadbackReader(
  source: FixtureConfirmedPublicStateSource
): FixtureConfirmedPublicReadbackReader {
  return Object.freeze({
    async read(context: FixtureConfirmedPublicReadbackContext) {
      const event = requireTransactionEvent(
        context.coordinates.stepId,
        context.transaction.details
      );
      const eventFields = projectFixtureObservationFields({
        stepId: context.coordinates.stepId,
        publicReadback: {},
        transactionDetails: { logs: [event] }
      });
      const readback = await source.read({
        stepId: context.coordinates.stepId,
        chainId: context.transaction.chainId,
        transactionId: context.transaction.transactionId,
        walletAddress: context.coordinates.walletAddress,
        checkedAt: context.checkedAt,
        signal: context.signal,
        transactionEvent: event,
        ...eventFields
      });
      if (
        readback.chainId !== context.transaction.chainId ||
        readback.transactionId !== context.transaction.transactionId ||
        readback.publicNodeConfirmed !== true
      ) {
        throw new Error("Fixture confirmed public state identity is invalid");
      }
      const publicState = requireRecord(readback.publicState, "public state");
      const publicStateFields = projectFixtureObservationFields({
        stepId: context.coordinates.stepId,
        publicReadback: publicState,
        transactionDetails: { logs: [] }
      });
      assertSharedObservationIdentity(eventFields, publicStateFields);
      const fields = projectFixtureObservationFields({
        stepId: context.coordinates.stepId,
        publicReadback: publicState,
        transactionDetails: context.transaction.details
      });
      return Object.freeze({
        stepId: context.coordinates.stepId,
        chainId: context.transaction.chainId,
        transactionId: context.transaction.transactionId,
        publicNodeConfirmed: true as const,
        observedStateDigest: fixtureDigest(publicState),
        confirmedExposure: projectConfirmedExposure(context.coordinates.stepId, publicState),
        ...fields
      });
    }
  });
}

function assertSharedObservationIdentity(
  eventFields: FixtureObservationFields,
  publicStateFields: FixtureObservationFields
): void {
  for (const field of ["symbol", "publicId"] as const) {
    const eventValue = eventFields[field];
    const stateValue = publicStateFields[field];
    if (eventValue !== undefined && stateValue !== undefined && eventValue !== stateValue) {
      throw new Error("Fixture confirmed event and public state identity drifted");
    }
  }
}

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

function requireTransactionEvent(
  stepId: FixtureStepId,
  transactionDetails: unknown
): Record<string, unknown> {
  const rule = eventRules[stepId];
  const event = rule === undefined
    ? undefined
    : transactionLogs(transactionDetails).find((candidate) => rule.names.includes(eventName(candidate)));
  if (event === undefined) throw new Error("Fixture confirmed transaction event is unavailable");
  return event;
}

function projectConfirmedExposure(
  stepId: FixtureStepId,
  publicState: Record<string, unknown>
): FixtureExposureInput {
  const approvalStep = stepId.endsWith("APPROVE");
  return Object.freeze({
    valueRaw: requiredRaw(firstRaw(publicState, "valueRaw", "paymentRaw") ?? "0", "value"),
    newAllowanceRaw: requiredRaw(
      firstRaw(publicState, "newAllowanceRaw", ...(approvalStep ? ["allowanceRaw"] : [])) ?? "0",
      "allowance"
    ),
    feeReserveRaw: requiredRaw(
      firstRaw(publicState, "feeReserveRaw", "feeChargedRaw", "feeRaw") ?? "0",
      "fee reserve"
    )
  });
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

function requiredRaw(value: string, label: string): string {
  if (!/^(0|[1-9][0-9]*)$/u.test(value) || BigInt(value) > 9_223_372_036_854_775_807n) {
    throw new Error(`Fixture confirmed ${label} is invalid`);
  }
  return value;
}
