import { createHash } from "node:crypto";
import {
  assertExactKeys,
  assertAwakenOperationPayload,
  awakenSwapOperationKinds,
  isPublicJsonObject,
  type AwakenSwapOperationKind
} from "./awaken-swap.js";
import { assertDaoOperationPayload, daoOperationKinds, type DaoOperationKind } from "./dao-operation.js";
import { assertNftOperationPayload, nftOperationKinds, type NftOperationKind } from "./nft-operation.js";
import {
  assertNftSeedPaymentApprovePayload,
  assertNftSeedPaymentApproveProviderSnapshotBinding,
  assertNoSecretShapedPublicKeys,
  assertTokenOperationContext,
  assertTokenOperationPayload,
  assertTokenProviderSnapshotBinding,
  tokenOperationKinds,
  type TokenOperationKind,
  type TokenOperationPayload,
  type NftSeedPaymentApprovePayload
} from "./token-operation.js";
import type { ChainId } from "../db/schema.js";

export type PublicJsonPrimitive = string | number | boolean | null;
export type PublicJsonValue = PublicJsonPrimitive | PublicJsonObject | PublicJsonValue[];
export interface PublicJsonObject {
  [key: string]: PublicJsonValue | undefined;
}

export const domainIntentKinds = [
  ...awakenSwapOperationKinds,
  ...daoOperationKinds,
  ...nftOperationKinds,
  ...tokenOperationKinds
] as const;
export const fixtureFoundationDomainIntentKinds = [
  "DAO_CREATE",
  "NFT_SEED_PAYMENT_APPROVE"
] as const;
export const allDomainIntentKinds = [
  ...domainIntentKinds,
  ...fixtureFoundationDomainIntentKinds
] as const;
export const persistedDomainIntentKinds = allDomainIntentKinds;
export const domainProviders = ["awaken", "tomorrowdao", "eforest"] as const;
export const domainWorkflowStages = ["PREREQUISITE", "TARGET"] as const;

export type DomainIntentKind = (typeof domainIntentKinds)[number];
export type FixtureFoundationDomainIntentKind =
  (typeof fixtureFoundationDomainIntentKinds)[number];
export type AllDomainIntentKind = (typeof allDomainIntentKinds)[number];
export type PersistedDomainIntentKind = AllDomainIntentKind;
export type DomainProvider = (typeof domainProviders)[number];
export type DomainWorkflowStage = (typeof domainWorkflowStages)[number];

export interface ProviderSnapshotInput {
  provider: DomainProvider;
  packageVersion: string;
  chainId: ChainId;
  contracts: Record<string, string>;
  observedAt: string;
  expiresAt: string;
  quote?: PublicJsonObject;
  simulation?: PublicJsonObject;
}

export interface ProviderSnapshot extends ProviderSnapshotInput {
  digest: string;
}

export interface BuildDomainIntentMetadataInput<
  Kind extends AllDomainIntentKind = DomainIntentKind
> {
  kind: Kind;
  chainId: ChainId;
  workflowId?: string;
  workflowStage: DomainWorkflowStage;
  payload: PublicJsonObject;
  summary: PublicJsonObject;
  providerSnapshot: ProviderSnapshot;
}

export interface DomainIntentMetadata<
  Kind extends AllDomainIntentKind = DomainIntentKind
> {
  domainKind: Kind;
  chainId: ChainId;
  workflowId: string | null;
  workflowStage: DomainWorkflowStage;
  domainPayloadJson: string;
  providerSnapshotJson: string;
  summaryJson: string;
  payloadHash: string;
}

export type AllDomainIntentMetadata = DomainIntentMetadata<AllDomainIntentKind>;
export type PersistedDomainIntentMetadata = AllDomainIntentMetadata;

const maxPublicJsonBytes = 65_536;
const maxPublicJsonDepth = 16;
const maxPublicJsonNodes = 4_096;

export function createProviderSnapshot(input: ProviderSnapshotInput): ProviderSnapshot {
  assertDomainProvider(input.provider);
  assertChainId(input.chainId);
  assertBoundedText("packageVersion", input.packageVersion, 64);
  assertTimestampOrder(input.observedAt, input.expiresAt);
  if (!isPlainStringMap(input.contracts) || Object.keys(input.contracts).length === 0) {
    throw new Error("Provider snapshot contracts must be a non-empty string map");
  }
  const canonicalInput = canonicalizePublicJson({
    provider: input.provider,
    packageVersion: input.packageVersion,
    chainId: input.chainId,
    contracts: input.contracts,
    observedAt: new Date(input.observedAt).toISOString(),
    expiresAt: new Date(input.expiresAt).toISOString(),
    ...(input.quote === undefined ? {} : { quote: input.quote }),
    ...(input.simulation === undefined ? {} : { simulation: input.simulation })
  });
  const normalized = JSON.parse(canonicalInput) as ProviderSnapshotInput;
  return {
    ...normalized,
    digest: sha256(canonicalInput)
  };
}

export function buildDomainIntentMetadata<Kind extends AllDomainIntentKind>(
  input: BuildDomainIntentMetadataInput<Kind>
): DomainIntentMetadata<Kind> {
  assertAllDomainIntentKind(input.kind);
  assertChainId(input.chainId);
  assertWorkflowStage(input.workflowStage);
  const workflowId = normalizeOptionalText("workflowId", input.workflowId, 128);
  if (input.workflowStage === "PREREQUISITE" && workflowId === null) {
    throw new Error("PREREQUISITE domain intents require workflowId");
  }
  if (tokenOperationKinds.includes(input.kind as TokenOperationKind)) {
    assertTokenOperationContext(
      input.kind as TokenOperationKind,
      input.chainId,
      input.workflowStage,
      workflowId
    );
  }
  const providerSnapshot = parseProviderSnapshot(input.providerSnapshot);
  if (providerSnapshot.chainId !== input.chainId) {
    throw new Error("Provider snapshot chainId must match domain intent chainId");
  }
  assertProviderMatchesKind(input.kind, providerSnapshot.provider);

  const normalizedPayload = parseCanonicalObject(canonicalizePublicJson(input.payload), "payload");
  assertOperationPayload(input.kind, normalizedPayload);
  assertFixtureFoundationOperationContext(input.kind, input.chainId, input.workflowStage, workflowId);
  if (
    input.kind === "TOKEN_SEED_PURCHASE" &&
    (Object.hasOwn(normalizedPayload, "assetType") ||
      Object.hasOwn(normalizedPayload, "providerTokenType")) &&
    workflowId === null
  ) {
    throw new Error("NFT collection TOKEN_SEED_PURCHASE requires workflowId");
  }
  if (tokenOperationKinds.includes(input.kind as TokenOperationKind)) {
    assertTokenProviderSnapshotBinding(
      input.kind as TokenOperationKind,
      normalizedPayload as TokenOperationPayload,
      providerSnapshot
    );
  }
  if (input.kind === "DAO_CREATE") {
    assertDaoCreateProviderSnapshotBinding(normalizedPayload, providerSnapshot);
  }
  if (input.kind === "NFT_SEED_PAYMENT_APPROVE") {
    assertNftSeedPaymentApproveProviderSnapshotBinding(
      normalizedPayload as NftSeedPaymentApprovePayload,
      providerSnapshot
    );
  }
  const domainPayloadJson = canonicalizePublicJson(normalizedPayload);
  const summaryJson = canonicalizePublicJson(input.summary);
  const providerSnapshotJson = canonicalizePublicJson(providerSnapshot);
  const payloadHash = computeDomainPayloadHash({
    kind: input.kind,
    chainId: input.chainId,
    workflowId,
    workflowStage: input.workflowStage,
    payload: normalizedPayload,
    summary: parseCanonicalObject(summaryJson, "summary"),
    providerSnapshot
  });

  return {
    domainKind: input.kind,
    chainId: input.chainId,
    workflowId,
    workflowStage: input.workflowStage,
    domainPayloadJson,
    providerSnapshotJson,
    summaryJson,
    payloadHash
  };
}

export function assertPersistedDomainIntentMetadata<Kind extends AllDomainIntentKind>(
  metadata: DomainIntentMetadata<Kind>
): DomainIntentMetadata<Kind> {
  assertLowercaseSha256("payloadHash", metadata.payloadHash);
  const payload = parseCanonicalObject(metadata.domainPayloadJson, "domainPayloadJson");
  const summary = parseCanonicalObject(metadata.summaryJson, "summaryJson");
  const snapshot = parseProviderSnapshot(
    parseCanonicalObject(metadata.providerSnapshotJson, "providerSnapshotJson")
  );
  const rebuilt = buildDomainIntentMetadata({
    kind: metadata.domainKind,
    chainId: metadata.chainId,
    ...(metadata.workflowId === null ? {} : { workflowId: metadata.workflowId }),
    workflowStage: metadata.workflowStage,
    payload,
    summary,
    providerSnapshot: snapshot
  });
  if (rebuilt.payloadHash !== metadata.payloadHash.toLowerCase()) {
    throw new Error("Persisted domain intent payload hash does not match canonical metadata");
  }
  if (
    rebuilt.domainPayloadJson !== metadata.domainPayloadJson ||
    rebuilt.providerSnapshotJson !== metadata.providerSnapshotJson ||
    rebuilt.summaryJson !== metadata.summaryJson
  ) {
    throw new Error("Persisted domain intent JSON must use canonical representation");
  }
  return rebuilt;
}

export function canonicalizePublicJson(value: unknown): string {
  assertNoSecretShapedPublicKeys(value);
  const counter = { nodes: 0 };
  const normalized = normalizePublicJson(value, "$", 0, counter);
  const json = JSON.stringify(normalized);
  const byteLength = Buffer.byteLength(json, "utf8");
  if (byteLength > maxPublicJsonBytes) {
    throw new Error(`Public JSON exceeds maximum size of ${maxPublicJsonBytes} bytes`);
  }
  return json;
}

function normalizePublicJson(value: unknown, path: string, depth: number, counter: { nodes: number }): PublicJsonValue {
  counter.nodes += 1;
  if (counter.nodes > maxPublicJsonNodes) {
    throw new Error(`Public JSON exceeds maximum node count of ${maxPublicJsonNodes}`);
  }
  if (depth > maxPublicJsonDepth) {
    throw new Error(`Public JSON exceeds maximum depth of ${maxPublicJsonDepth}`);
  }
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value) || !Number.isSafeInteger(value)) {
      throw new Error(`${path} must be a finite safe integer; decimal values must use strings`);
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((entry, index) => normalizePublicJson(entry, `${path}[${index}]`, depth + 1, counter));
  }
  if (!isPublicJsonObject(value)) {
    throw new Error(`${path} must contain JSON-compatible public data`);
  }
  const normalized = Object.create(null) as PublicJsonObject;
  for (const key of Object.keys(value).sort()) {
    const entry = value[key];
    if (entry === undefined) {
      throw new Error(`${path}.${key} must not be undefined`);
    }
    normalized[key] = normalizePublicJson(entry, `${path}.${key}`, depth + 1, counter);
  }
  return normalized;
}

export function parseProviderSnapshot(value: unknown): ProviderSnapshot {
  const snapshot = requirePublicObject("Provider snapshot", value);
  const allowedKeys = new Set([
    "chainId",
    "contracts",
    "digest",
    "expiresAt",
    "observedAt",
    "packageVersion",
    "provider",
    "quote",
    "simulation"
  ]);
  const unexpected = Object.keys(snapshot).find((key) => !allowedKeys.has(key));
  if (unexpected !== undefined) {
    throw new Error(`Unexpected provider snapshot field: ${unexpected}`);
  }
  const provider = snapshot.provider;
  const packageVersion = snapshot.packageVersion;
  const chainId = snapshot.chainId;
  const contracts = snapshot.contracts;
  const observedAt = snapshot.observedAt;
  const expiresAt = snapshot.expiresAt;
  const quote = snapshot.quote;
  const simulation = snapshot.simulation;
  const digest = snapshot.digest;
  assertDomainProvider(provider);
  assertBoundedText("packageVersion", packageVersion, 64);
  assertChainId(chainId);
  if (!isPlainStringMap(contracts) || Object.keys(contracts).length === 0) {
    throw new Error("Provider snapshot contracts must be a non-empty string map");
  }
  assertBoundedText("observedAt", observedAt, 64);
  assertBoundedText("expiresAt", expiresAt, 64);
  if (quote !== undefined && !isPublicJsonObject(quote)) {
    throw new Error("Provider snapshot quote must be a public JSON object");
  }
  if (simulation !== undefined && !isPublicJsonObject(simulation)) {
    throw new Error("Provider snapshot simulation must be a public JSON object");
  }
  assertLowercaseSha256("Provider snapshot digest", digest);
  const input: ProviderSnapshotInput = {
    provider,
    packageVersion,
    chainId,
    contracts,
    observedAt,
    expiresAt,
    ...(quote === undefined ? {} : { quote }),
    ...(simulation === undefined ? {} : { simulation })
  };
  const expected = createProviderSnapshot(input);
  if (expected.digest !== digest) {
    throw new Error("Provider snapshot digest does not match canonical snapshot data");
  }
  return { ...input, digest };
}

function computeDomainPayloadHash(input: {
  kind: AllDomainIntentKind;
  chainId: ChainId;
  workflowId: string | null;
  workflowStage: DomainWorkflowStage;
  payload: PublicJsonObject;
  summary: PublicJsonObject;
  providerSnapshot: ProviderSnapshot;
}): string {
  return sha256(canonicalizePublicJson(input));
}

function assertOperationPayload(kind: AllDomainIntentKind, payload: PublicJsonObject): void {
  if (kind === "DAO_CREATE") {
    assertDaoCreatePayload(payload);
    return;
  }
  if (kind === "NFT_SEED_PAYMENT_APPROVE") {
    assertNftSeedPaymentApprovePayload(payload);
    return;
  }
  if (awakenSwapOperationKinds.includes(kind as AwakenSwapOperationKind)) {
    assertAwakenOperationPayload(kind as AwakenSwapOperationKind, payload);
    return;
  }
  if (daoOperationKinds.includes(kind as DaoOperationKind)) {
    assertDaoOperationPayload(kind as DaoOperationKind, payload);
    return;
  }
  if (nftOperationKinds.includes(kind as NftOperationKind)) {
    assertNftOperationPayload(kind as NftOperationKind, payload);
    return;
  }
  assertTokenOperationPayload(kind as TokenOperationKind, payload);
}

function assertProviderMatchesKind(kind: AllDomainIntentKind, provider: DomainProvider): void {
  const expected = kind.startsWith("AWAKEN_") ? "awaken" : kind.startsWith("DAO_") ? "tomorrowdao" : "eforest";
  if (provider !== expected) {
    throw new Error(`${kind} requires ${expected} provider snapshot`);
  }
}

function assertFixtureFoundationOperationContext(
  kind: AllDomainIntentKind,
  chainId: ChainId,
  workflowStage: DomainWorkflowStage,
  workflowId: string | null
): void {
  if (kind !== "DAO_CREATE" && kind !== "NFT_SEED_PAYMENT_APPROVE") {
    return;
  }
  const expected = kind === "DAO_CREATE"
    ? { chainId: "tDVV", workflowStage: "TARGET" }
    : { chainId: "AELF", workflowStage: "PREREQUISITE" };
  if (chainId !== expected.chainId || workflowStage !== expected.workflowStage) {
    throw new Error(
      `${kind} must use ${expected.chainId} chain and ${expected.workflowStage} workflow stage`
    );
  }
  if (workflowId === null) {
    throw new Error(`${kind} requires workflowId`);
  }
}

function assertDaoCreatePayload(value: PublicJsonObject): void {
  assertRequiredExactKeys(value, [
    "contract",
    "contractInput",
    "method",
    "packedInputDigest",
    "typedRequestDigest"
  ]);
  assertBoundedText("DAO create contract", value.contract, 512);
  if (value.method !== "CreateDAO") {
    throw new Error("DAO_CREATE method must be CreateDAO");
  }
  const contractInput = requirePublicObject("DAO create contractInput", value.contractInput);
  if (Object.keys(contractInput).length === 0) {
    throw new Error("DAO create contractInput must not be empty");
  }
  assertLowercaseSha256("DAO create typedRequestDigest", value.typedRequestDigest);
  assertLowercaseSha256("DAO create packedInputDigest", value.packedInputDigest);
  if (value.typedRequestDigest !== sha256(canonicalizePublicJson(contractInput))) {
    throw new Error("DAO create typed request digest must match canonical contract input");
  }
}

function assertDaoCreateProviderSnapshotBinding(
  payload: PublicJsonObject,
  snapshot: ProviderSnapshot
): void {
  const contract = snapshot.contracts.dao;
  if (contract === undefined || payload.contract !== contract) {
    throw new Error("DAO_CREATE contract must match reviewed provider snapshot");
  }
  const simulation = requirePublicObject("DAO create simulation", snapshot.simulation);
  assertRequiredExactKeys(simulation, [
    "chainId",
    "contractAddress",
    "methodName",
    "packedInputDigest",
    "paramsDigest",
    "typedRequestDigest"
  ]);
  if (
    simulation.chainId !== "tDVV" ||
    simulation.contractAddress !== payload.contract ||
    simulation.methodName !== "CreateDAO" ||
    simulation.typedRequestDigest !== payload.typedRequestDigest ||
    simulation.packedInputDigest !== payload.packedInputDigest ||
    simulation.paramsDigest !== payload.typedRequestDigest
  ) {
    throw new Error("DAO_CREATE must match reviewed provider simulation");
  }
}

function assertRequiredExactKeys(value: PublicJsonObject, keys: readonly string[]): void {
  assertExactKeys(value, keys);
  const missing = keys.find((key) => !(key in value));
  if (missing !== undefined) {
    throw new Error(`${missing} is required`);
  }
}

function requirePublicObject(field: string, value: unknown): PublicJsonObject {
  if (!isPublicJsonObject(value)) {
    throw new Error(`${field} must be a public JSON object`);
  }
  return value;
}

function parseCanonicalObject(json: string, field: string): PublicJsonObject {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    throw new Error(`${field} must contain valid JSON`);
  }
  if (!isPublicJsonObject(value)) {
    throw new Error(`${field} must contain a public JSON object`);
  }
  return value;
}

function assertTimestampOrder(observedAt: string, expiresAt: string): void {
  const observed = Date.parse(observedAt);
  const expires = Date.parse(expiresAt);
  if (Number.isNaN(observed) || Number.isNaN(expires) || expires <= observed) {
    throw new Error("Provider snapshot expiresAt must be later than observedAt");
  }
}

function assertAllDomainIntentKind(value: string): asserts value is AllDomainIntentKind {
  if (!isAllDomainIntentKind(value)) {
    throw new Error(`Unsupported domain intent kind: ${value}`);
  }
}

export function isAllDomainIntentKind(value: string): value is AllDomainIntentKind {
  return allDomainIntentKinds.some((kind) => kind === value);
}

function assertDomainProvider(value: unknown): asserts value is DomainProvider {
  if (
    typeof value !== "string" ||
    !domainProviders.some((provider) => provider === value)
  ) {
    throw new Error(`Unsupported domain provider: ${value}`);
  }
}

function assertWorkflowStage(value: string): asserts value is DomainWorkflowStage {
  if (!domainWorkflowStages.includes(value as DomainWorkflowStage)) {
    throw new Error(`Unsupported domain workflow stage: ${value}`);
  }
}

function assertChainId(value: unknown): asserts value is ChainId {
  if (value !== "AELF" && value !== "tDVV") {
    throw new Error(`Unsupported chainId: ${value}`);
  }
}

function assertBoundedText(field: string, value: unknown, maxLength: number): asserts value is string {
  if (typeof value !== "string" || value.trim().length === 0 || value.length > maxLength) {
    throw new Error(`${field} must be non-empty text no longer than ${maxLength} characters`);
  }
}

function normalizeOptionalText(field: string, value: string | undefined, maxLength: number): string | null {
  if (value === undefined) {
    return null;
  }
  assertBoundedText(field, value, maxLength);
  return value.trim();
}

function isPlainStringMap(value: unknown): value is Record<string, string> {
  return (
    isPublicJsonObject(value) &&
    Object.keys(value).length <= 64 &&
    Object.entries(value).every(
      ([key, entry]) => key.length > 0 && key.length <= 128 && typeof entry === "string" && entry.trim().length > 0 && entry.length <= 512
    )
  );
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function assertLowercaseSha256(field: string, value: unknown): asserts value is string {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/u.test(value)) {
    throw new Error(`${field} must be a lowercase SHA-256 hex digest`);
  }
}
