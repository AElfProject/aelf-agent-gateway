import { createRequire } from "node:module";
import type {
  FixtureChainId,
  FixtureExposureInput,
  FixtureStepId
} from "../domain/fixture-closure.js";
import { fixtureDigest } from "../domain/fixture-closure.js";
import {
  assertAelfTransactionResultEvidence,
  decodeAelfEventFragments,
  requireAelfProtobufIdentity,
  requireAelfProtobufMessage,
  requireAelfProtobufNestedIdentity,
  requireAelfProtobufString,
  requireAelfProtobufVarint,
  optionalAelfProtobufVarint
} from "../domain/transaction-effect.js";

const aelfAddressCodec = (createRequire(import.meta.url)("aelf-sdk") as {
  utils: { encodeAddressRep(value: string): string };
}).utils;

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
    readonly feeRaw: string;
  }): Promise<{
    readonly chainId: FixtureChainId;
    readonly transactionId: string;
    readonly publicNodeConfirmed: true;
    readonly publicState: Readonly<Record<string, unknown>>;
  }>;
}

interface FixtureTransactionEventRule {
  readonly names: readonly string[];
  readonly productionNames?: readonly string[];
  readonly symbolKeys?: readonly string[];
  readonly publicIdKeys?: readonly string[];
  readonly amountKeys?: readonly string[];
  readonly quantityKeys?: readonly string[];
}

interface AelfEventSchema {
  readonly symbolField?: number;
  readonly publicIdField?: number;
  readonly publicIdNestedField?: number;
  readonly amountField?: number;
  readonly quantityField?: number;
  readonly ownerField?: number;
  readonly fromField?: number;
  readonly toField?: number;
  readonly priceField?: number;
  readonly durationField?: number;
  readonly purchaseSymbolField?: number;
  readonly purchaseAmountField?: number;
}

const eventRules: Readonly<Partial<Record<FixtureStepId, FixtureTransactionEventRule>>> = Object.freeze({
  "FT-SEED-PAYMENT-APPROVE": eventRule(["Approved", "AllowanceChanged"], ["symbol", "tokenSymbol"], undefined, ["amountRaw", "amount"]),
  "FT-SEED-PURCHASE": eventRule(["SeedCreated", "TokenCreated"], ["symbol", "seedSymbol", "tokenSymbol"]),
  "FT-SEED-APPROVE": eventRule(["Approved", "AllowanceChanged"], ["symbol", "tokenSymbol"], undefined, ["amountRaw", "amount"]),
  "FT-CREATE": eventRule(["TokenCreated", "ManagerTokenCreated"], ["symbol", "tokenSymbol"]),
  "FT-ISSUE": eventRule(["Issued", "TokenIssued"], ["symbol", "tokenSymbol"], undefined, ["amountRaw", "amount"]),
  "DAO-CREATE": eventRule(["DAOCreated", "OrganizationCreated"], undefined, ["daoId", "organizationId"]),
  "DAO-PROPOSAL": eventRule(["ProposalCreated"], undefined, ["proposalId"]),
  "DAO-VOTE": eventRule(["Voted", "VoteRecorded"], undefined, ["votingItemId", "voteId"], ["amountRaw", "amount"]),
  "NFT-SEED-PAYMENT-APPROVE": eventRule(["Approved", "AllowanceChanged"], ["symbol", "tokenSymbol"], undefined, ["amountRaw", "amount"]),
  "NFT-SEED-PURCHASE": eventRule(["SeedCreated", "TokenCreated"], ["symbol", "seedSymbol", "tokenSymbol"]),
  "NFT-COLLECTION-APPROVE": eventRule(["Approved", "AllowanceChanged"], ["symbol", "tokenSymbol"], undefined, ["amountRaw", "amount"]),
  "NFT-COLLECTION-CREATE": eventRule(
    ["ManagerTokenCreated", "CollectionCreated", "TokenCreated"],
    ["symbol", "collectionSymbol"], undefined, ["amountRaw", "amount"], undefined,
    ["ManagerTokenCreated"]
  ),
  "NFT-ITEM-CREATE": eventRule(
    ["TokenCreated", "ItemCreated", "NFTCreated"],
    ["symbol", "itemSymbol"], undefined, undefined, ["quantity"],
    ["TokenCreated"]
  ),
  "NFT-LIST-APPROVE": eventRule(["Approved", "AllowanceChanged"], ["symbol", "tokenSymbol"], undefined, ["amountRaw", "amount"]),
  "NFT-LIST": eventRule(
    ["FixedPriceNFTListed", "Listed", "NFTListed"],
    ["symbol", "itemSymbol"], undefined, undefined, ["quantity"],
    ["FixedPriceNFTListed"]
  ),
  "NFT-BUY-APPROVE": eventRule(["Approved", "AllowanceChanged"], ["symbol", "tokenSymbol"], undefined, ["amountRaw", "amount"]),
  "NFT-BUY": eventRule(
    ["Sold", "Bought", "NFTBought", "Transferred"],
    ["symbol", "itemSymbol"], undefined, undefined, ["quantity"],
    ["Sold"]
  ),
  "NFT-RETURN": eventRule(["Transferred", "NFTTransferred"], ["symbol", "itemSymbol"], undefined, undefined, ["quantity"])
});

export function createFixtureConfirmedPublicReadbackReader(
  source: FixtureConfirmedPublicStateSource
): FixtureConfirmedPublicReadbackReader {
  return Object.freeze({
    async read(context: FixtureConfirmedPublicReadbackContext) {
      const logs = strictTransactionLogs(
        context.transaction.transactionId,
        context.transaction.details
      );
      const event = requireTransactionEvent(
        context.coordinates.stepId,
        logs
      );
      const feeRaw = projectTransactionFee(logs, event);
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
        feeRaw,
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
  const rawEvent = rule === undefined
    ? undefined
    : findTransactionEvent(transactionLogs(input.transactionDetails), rule);
  const event = rawEvent === undefined || rule === undefined
    ? undefined
    : normalizeTransactionEvent(rawEvent, rule);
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
  quantityKeys?: readonly string[],
  productionNames?: readonly string[]
): FixtureTransactionEventRule {
  return Object.freeze({
    names: Object.freeze([...names]),
    ...(productionNames === undefined
      ? {}
      : { productionNames: Object.freeze([...productionNames]) }),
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

function strictTransactionLogs(
  transactionId: string,
  value: unknown
): readonly Record<string, unknown>[] {
  const result = assertAelfTransactionResultEvidence(transactionId, value);
  const logs = result.Logs ?? result.logs;
  if (!Array.isArray(logs) || logs.length > 64) {
    throw new Error("Fixture confirmed transaction logs are unavailable");
  }
  return logs.map((entry) => requireRecord(entry, "transaction log"));
}

function normalizeTransactionEvent(
  event: Record<string, unknown>,
  rule: FixtureTransactionEventRule
): Record<string, unknown> {
  if (!hasAelfProtobufFragments(event)) return event;
  const name = eventName(event);
  const protobuf = provenAelfEventSchema(name);
  const fields = decodeAelfEventFragments(event);
  const price = protobuf.priceField === undefined
    ? undefined
    : requireAelfProtobufMessage(fields, protobuf.priceField);
  const duration = protobuf.durationField === undefined
    ? undefined
    : requireAelfProtobufMessage(fields, protobuf.durationField);
  return Object.freeze({
    name,
    ...(protobuf.symbolField === undefined
      ? {}
      : { symbol: requireAelfProtobufString(fields, protobuf.symbolField) }),
    ...(protobuf.publicIdField === undefined
      ? {}
      : {
          [rule.publicIdKeys?.[0] ?? "publicId"]:
            protobuf.publicIdNestedField === undefined
              ? requireAelfProtobufIdentity(fields, protobuf.publicIdField)
              : requireAelfProtobufNestedIdentity(
                  fields,
                  protobuf.publicIdField,
                  protobuf.publicIdNestedField
                )
        }),
    ...(protobuf.amountField === undefined
      ? {}
      : { amountRaw: requireAelfProtobufVarint(fields, protobuf.amountField).toString() }),
    ...(protobuf.quantityField === undefined
      ? {}
      : { quantity: requireAelfProtobufVarint(fields, protobuf.quantityField).toString() }),
    ...(protobuf.ownerField === undefined
      ? {}
      : { owner: requireAelfProtobufAddress(fields, protobuf.ownerField) }),
    ...(protobuf.fromField === undefined
      ? {}
      : { from: requireAelfProtobufAddress(fields, protobuf.fromField) }),
    ...(protobuf.toField === undefined
      ? {}
      : { to: requireAelfProtobufAddress(fields, protobuf.toField) }),
    ...(price === undefined
      ? {}
      : {
          priceSymbol: requireAelfProtobufString(price, 1),
          priceRaw: requireAelfProtobufVarint(price, 2).toString()
        }),
    ...(duration === undefined
      ? {}
      : {
          durationHours: (optionalAelfProtobufVarint(duration, 3) ?? 0n).toString(),
          durationMinutes: (optionalAelfProtobufVarint(duration, 4) ?? 0n).toString()
        }),
    ...(protobuf.purchaseSymbolField === undefined
      ? {}
      : { purchaseSymbol: requireAelfProtobufString(fields, protobuf.purchaseSymbolField) }),
    ...(protobuf.purchaseAmountField === undefined
      ? {}
      : {
          purchaseAmountRaw:
            requireAelfProtobufVarint(fields, protobuf.purchaseAmountField).toString()
        })
  });
}

function provenAelfEventSchema(
  name: string
): AelfEventSchema {
  switch (name) {
    case "Approved":
      return Object.freeze({ symbolField: 3, amountField: 4 });
    case "SeedCreated":
      return Object.freeze({ symbolField: 1 });
    case "TokenCreated":
      return Object.freeze({ symbolField: 1, quantityField: 3 });
    case "ManagerTokenCreated":
      return Object.freeze({ symbolField: 1, amountField: 2 });
    case "Issued":
      return Object.freeze({ symbolField: 1, amountField: 2 });
    case "DAOCreated":
      return Object.freeze({ publicIdField: 3, publicIdNestedField: 1 });
    case "ProposalCreated":
      return Object.freeze({ publicIdField: 2, publicIdNestedField: 1 });
    case "Voted":
      return Object.freeze({ publicIdField: 1, publicIdNestedField: 1, amountField: 3 });
    case "Transferred":
      return Object.freeze({
        symbolField: 3, quantityField: 4, fromField: 1, toField: 2
      });
    case "FixedPriceNFTListed":
      return Object.freeze({
        symbolField: 1,
        ownerField: 3,
        quantityField: 4,
        priceField: 5,
        durationField: 6
      });
    case "Sold":
      return Object.freeze({
        fromField: 1,
        toField: 2,
        symbolField: 3,
        quantityField: 5,
        purchaseSymbolField: 6,
        purchaseAmountField: 7
      });
    default:
      throw new Error(
        `Fixture confirmed ${name || "unknown"} protobuf schema is not authoritative`
      );
  }
}

function projectTransactionFee(
  logs: readonly Record<string, unknown>[],
  businessEvent: Record<string, unknown>
): string {
  if (!logs.some(hasAelfProtobufFragments)) {
    const flattened = firstRaw(businessEvent, "feeReserveRaw", "feeChargedRaw", "feeRaw");
    if (flattened === undefined) throw new Error("Fixture confirmed transaction fee event is unavailable");
    return requiredRaw(flattened, "fee event");
  }
  const feeLogs = logs.filter((event) => eventName(event) === "TransactionFeeCharged");
  if (feeLogs.length < 1 || feeLogs.length > 16) {
    throw new Error("Fixture confirmed transaction fee event is unavailable");
  }
  let total = 0n;
  for (const feeLog of feeLogs) {
    const fields = decodeAelfEventFragments(feeLog);
    if (requireAelfProtobufString(fields, 1) !== "ELF") {
      throw new Error("Fixture confirmed transaction fee unit is invalid");
    }
    total += requireAelfProtobufVarint(fields, 2);
    if (total > 9_223_372_036_854_775_807n) {
      throw new Error("Fixture confirmed transaction fee overflowed");
    }
  }
  return total.toString();
}

function hasAelfProtobufFragments(event: Record<string, unknown>): boolean {
  return Object.hasOwn(event, "Indexed") || Object.hasOwn(event, "indexed") ||
    Object.hasOwn(event, "NonIndexed") || Object.hasOwn(event, "nonIndexed");
}

function eventMatchesRule(
  event: Record<string, unknown>,
  rule: FixtureTransactionEventRule
): boolean {
  const names = hasAelfProtobufFragments(event)
    ? rule.productionNames ?? rule.names
    : rule.names;
  return names.includes(eventName(event));
}

function findTransactionEvent(
  logs: readonly Record<string, unknown>[],
  rule: FixtureTransactionEventRule
): Record<string, unknown> | undefined {
  const event = logs.find((candidate) => eventMatchesRule(candidate, rule));
  if (event !== undefined) return event;
  const unproven = logs.find((candidate) =>
    hasAelfProtobufFragments(candidate) && rule.names.includes(eventName(candidate))
  );
  if (unproven !== undefined) {
    throw new Error(
      `Fixture confirmed ${eventName(unproven) || "unknown"} protobuf schema is not authoritative`
    );
  }
  return undefined;
}

function requireAelfProtobufAddress(
  fields: ReturnType<typeof decodeAelfEventFragments>,
  field: number
): string {
  return aelfAddressCodec.encodeAddressRep(requireAelfProtobufNestedIdentity(fields, field, 1));
}

function requireTransactionEvent(
  stepId: FixtureStepId,
  logs: readonly Record<string, unknown>[]
): Record<string, unknown> {
  const rule = eventRules[stepId];
  const event = rule === undefined
    ? undefined
    : findTransactionEvent(logs, rule);
  if (event === undefined || rule === undefined) {
    throw new Error("Fixture confirmed transaction event is unavailable");
  }
  return normalizeTransactionEvent(event, rule);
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
