import { createHash } from "node:crypto";
import {
  assertAwakenOperationPayload,
  awakenSwapOperationKinds,
  isPublicJsonObject,
  type AwakenSwapOperationKind
} from "./awaken-swap.js";
import { assertDaoOperationPayload, daoOperationKinds, type DaoOperationKind } from "./dao-operation.js";
import { assertNftOperationPayload, nftOperationKinds, type NftOperationKind } from "./nft-operation.js";
import {
  assertTokenOperationContext,
  assertTokenOperationPayload,
  assertTokenProviderSnapshotBinding,
  tokenOperationKinds,
  type TokenOperationKind,
  type TokenOperationPayload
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
export const domainProviders = ["awaken", "tomorrowdao", "eforest"] as const;
export const domainWorkflowStages = ["PREREQUISITE", "TARGET"] as const;

export type DomainIntentKind = (typeof domainIntentKinds)[number];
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

export interface BuildDomainIntentMetadataInput {
  kind: DomainIntentKind;
  chainId: ChainId;
  workflowId?: string;
  workflowStage: DomainWorkflowStage;
  payload: PublicJsonObject;
  summary: PublicJsonObject;
  providerSnapshot: ProviderSnapshot;
}

export interface DomainIntentMetadata {
  domainKind: DomainIntentKind;
  chainId: ChainId;
  workflowId: string | null;
  workflowStage: DomainWorkflowStage;
  domainPayloadJson: string;
  providerSnapshotJson: string;
  summaryJson: string;
  payloadHash: string;
}

const maxPublicJsonBytes = 65_536;
const maxPublicJsonDepth = 16;
const maxPublicJsonNodes = 4_096;
const forbiddenKeyFragments = [
  "apikey",
  "authorization",
  "cookie",
  "encryptedsignedtransaction",
  "guardianproof",
  "journalencryptionkey",
  "keystore",
  "managerkey",
  "mnemonic",
  "password",
  "privatekey",
  "providerpayload",
  "rawsignedtransaction",
  "refreshtoken",
  "signedtransaction",
  "signature",
  "verificationcode",
  "verificationdocument"
] as const;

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

export function buildDomainIntentMetadata(input: BuildDomainIntentMetadataInput): DomainIntentMetadata {
  assertDomainIntentKind(input.kind);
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
  assertProviderSnapshot(input.providerSnapshot);
  if (input.providerSnapshot.chainId !== input.chainId) {
    throw new Error("Provider snapshot chainId must match domain intent chainId");
  }
  assertProviderMatchesKind(input.kind, input.providerSnapshot.provider);

  const normalizedPayload = parseCanonicalObject(canonicalizePublicJson(input.payload), "payload");
  assertOperationPayload(input.kind, normalizedPayload);
  if (tokenOperationKinds.includes(input.kind as TokenOperationKind)) {
    assertTokenProviderSnapshotBinding(
      input.kind as TokenOperationKind,
      normalizedPayload as TokenOperationPayload,
      input.providerSnapshot
    );
  }
  const domainPayloadJson = canonicalizePublicJson(normalizedPayload);
  const summaryJson = canonicalizePublicJson(input.summary);
  const providerSnapshotJson = canonicalizePublicJson(input.providerSnapshot);
  const payloadHash = computeDomainPayloadHash({
    kind: input.kind,
    chainId: input.chainId,
    workflowId,
    workflowStage: input.workflowStage,
    payload: normalizedPayload,
    summary: parseCanonicalObject(summaryJson, "summary"),
    providerSnapshot: input.providerSnapshot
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

export function assertPersistedDomainIntentMetadata(metadata: DomainIntentMetadata): DomainIntentMetadata {
  assertLowercaseSha256("payloadHash", metadata.payloadHash);
  const payload = parseCanonicalObject(metadata.domainPayloadJson, "domainPayloadJson");
  const summary = parseCanonicalObject(metadata.summaryJson, "summaryJson");
  const snapshot = parseCanonicalObject(metadata.providerSnapshotJson, "providerSnapshotJson") as unknown as ProviderSnapshot;
  assertProviderSnapshot(snapshot);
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
    assertPublicKey(key);
    const entry = value[key];
    if (entry === undefined) {
      throw new Error(`${path}.${key} must not be undefined`);
    }
    normalized[key] = normalizePublicJson(entry, `${path}.${key}`, depth + 1, counter);
  }
  return normalized;
}

function assertPublicKey(key: string): void {
  const lowercaseKey = key.toLowerCase();
  const normalized = key.replace(/[^a-z0-9]/giu, "").toLowerCase();
  if (lowercaseKey === "__proto__" || normalized === "prototype" || normalized === "constructor") {
    throw new Error(`${key} is forbidden in public JSON`);
  }
  const forbidden = forbiddenKeyFragments.find((fragment) => normalized.includes(fragment));
  if (forbidden !== undefined) {
    throw new Error(`${key} is forbidden in public JSON because it may contain secret material`);
  }
}

function assertProviderSnapshot(snapshot: ProviderSnapshot): void {
  if (!isPublicJsonObject(snapshot)) {
    throw new Error("Provider snapshot must be an object");
  }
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
  const { digest, ...input } = snapshot;
  assertLowercaseSha256("Provider snapshot digest", digest);
  const expected = createProviderSnapshot(input as unknown as ProviderSnapshotInput);
  if (expected.digest !== digest) {
    throw new Error("Provider snapshot digest does not match canonical snapshot data");
  }
}

function computeDomainPayloadHash(input: {
  kind: DomainIntentKind;
  chainId: ChainId;
  workflowId: string | null;
  workflowStage: DomainWorkflowStage;
  payload: PublicJsonObject;
  summary: PublicJsonObject;
  providerSnapshot: ProviderSnapshot;
}): string {
  return sha256(canonicalizePublicJson(input));
}

function assertOperationPayload(kind: DomainIntentKind, payload: PublicJsonObject): void {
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

function assertProviderMatchesKind(kind: DomainIntentKind, provider: DomainProvider): void {
  const expected = kind.startsWith("AWAKEN_") ? "awaken" : kind.startsWith("DAO_") ? "tomorrowdao" : "eforest";
  if (provider !== expected) {
    throw new Error(`${kind} requires ${expected} provider snapshot`);
  }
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

function assertDomainIntentKind(value: string): asserts value is DomainIntentKind {
  if (!domainIntentKinds.includes(value as DomainIntentKind)) {
    throw new Error(`Unsupported domain intent kind: ${value}`);
  }
}

function assertDomainProvider(value: string): asserts value is DomainProvider {
  if (!domainProviders.includes(value as DomainProvider)) {
    throw new Error(`Unsupported domain provider: ${value}`);
  }
}

function assertWorkflowStage(value: string): asserts value is DomainWorkflowStage {
  if (!domainWorkflowStages.includes(value as DomainWorkflowStage)) {
    throw new Error(`Unsupported domain workflow stage: ${value}`);
  }
}

function assertChainId(value: string): asserts value is ChainId {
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
