import {
  assertExactKeys,
  assertFutureCompatibleTimestamp,
  assertPositiveIntegerString,
  assertRequiredText,
  assertTokenSymbol
} from "./awaken-swap.js";
import type { PublicJsonObject, PublicJsonValue } from "./domain-intent.js";

export const daoOperationKinds = ["DAO_CREATE", "DAO_PROPOSAL_CREATE", "DAO_VOTE"] as const;
export const daoVoteOptions = ["APPROVE", "REJECT", "ABSTAIN"] as const;

export const governedDaoCreatePolicy = Object.freeze({
  chainId: "tDVV",
  name: "Nyx Governance Test DAO",
  description: "Disposable Gateway governance fixture",
  governanceMechanism: "REFERENDUM",
  voteMechanism: "TOKEN_BALLOT",
  thresholdKind: "ONE_TOKEN_TEST",
  proposalTokenAmount: "100000000",
  voteTokenAmount: "100000000"
} as const);

export type DaoOperationKind = (typeof daoOperationKinds)[number];
export type DaoVoteOption = (typeof daoVoteOptions)[number];

export interface DaoCreateThresholdPolicy extends PublicJsonObject {
  kind: "ONE_TOKEN_TEST";
  proposalTokenAmount: "100000000";
  voteTokenAmount: "100000000";
}

export interface DaoCreatePolicyInput {
  chainId: "tDVV";
  name: "Nyx Governance Test DAO";
  description: "Disposable Gateway governance fixture";
  governanceToken: string;
  governanceMechanism: "REFERENDUM";
  voteMechanism: "TOKEN_BALLOT";
  thresholdPolicy: DaoCreateThresholdPolicy;
  isTreasuryNeeded: false;
  isNetworkDao: false;
  descriptorHash: string;
  expiresAt: string;
}

export type NormalizedDaoCreatePolicy = DaoCreatePolicyInput;

export function buildDaoCreatePolicy(
  value: DaoCreatePolicyInput,
  policy: { now: Date; ttlMs: number }
): NormalizedDaoCreatePolicy {
  if (!isRecord(value)) {
    throw new Error("DAO create policy must be an object");
  }
  assertExactKeys(value as unknown as PublicJsonObject, [
    "chainId",
    "description",
    "descriptorHash",
    "expiresAt",
    "governanceMechanism",
    "governanceToken",
    "isNetworkDao",
    "isTreasuryNeeded",
    "name",
    "thresholdPolicy",
    "voteMechanism"
  ]);
  if (value.chainId !== governedDaoCreatePolicy.chainId) {
    throw new Error("DAO create must use tDVV");
  }
  if (value.name !== governedDaoCreatePolicy.name || value.description !== governedDaoCreatePolicy.description) {
    throw new Error("DAO metadata does not match the reviewed fixture");
  }
  assertTokenSymbol("governanceToken", value.governanceToken);
  if (
    value.governanceMechanism !== governedDaoCreatePolicy.governanceMechanism ||
    value.voteMechanism !== governedDaoCreatePolicy.voteMechanism
  ) {
    throw new Error("DAO create requires REFERENDUM and TOKEN_BALLOT");
  }
  if (!isRecord(value.thresholdPolicy)) {
    throw new Error("thresholdPolicy must be ONE_TOKEN_TEST");
  }
  assertExactKeys(value.thresholdPolicy as unknown as PublicJsonObject, [
    "kind",
    "proposalTokenAmount",
    "voteTokenAmount"
  ]);
  if (
    value.thresholdPolicy.kind !== governedDaoCreatePolicy.thresholdKind ||
    value.thresholdPolicy.proposalTokenAmount !== governedDaoCreatePolicy.proposalTokenAmount ||
    value.thresholdPolicy.voteTokenAmount !== governedDaoCreatePolicy.voteTokenAmount
  ) {
    throw new Error("ONE_TOKEN_TEST requires exact non-zero 1 NYXGOV atomic thresholds");
  }
  if (value.isTreasuryNeeded !== false || value.isNetworkDao !== false) {
    throw new Error("Treasury and network DAO creation are forbidden");
  }
  const descriptorHash = normalizeSha256(value.descriptorHash, "descriptorHash");
  const expiresAt = normalizeExpiry(value.expiresAt, policy);
  return {
    chainId: "tDVV",
    name: governedDaoCreatePolicy.name,
    description: governedDaoCreatePolicy.description,
    governanceToken: value.governanceToken,
    governanceMechanism: "REFERENDUM",
    voteMechanism: "TOKEN_BALLOT",
    thresholdPolicy: {
      kind: "ONE_TOKEN_TEST",
      proposalTokenAmount: "100000000",
      voteTokenAmount: "100000000"
    },
    isTreasuryNeeded: false,
    isNetworkDao: false,
    descriptorHash,
    expiresAt
  };
}

export interface DaoProposalCreatePayload extends PublicJsonObject {
  daoId: string;
  proposalType: string;
  targetContract: string;
  methodName: string;
  params?: PublicJsonValue;
  paramsDigest?: string;
  titleDigest: string;
  descriptionDigest: string;
  expiry: string;
  proposalContract: string;
  value?: string;
}

export interface DaoVotePayload extends PublicJsonObject {
  daoId: string;
  proposalId: string;
  votingItemId: string;
  option: DaoVoteOption;
  voteAmount: string;
  voteContract: string;
  votingToken: string;
  expiry: string;
  memo?: string;
}

export type DaoOperationPayload = DaoProposalCreatePayload | DaoVotePayload;

export function assertDaoOperationPayload(
  kind: DaoOperationKind,
  value: PublicJsonObject
): asserts value is DaoOperationPayload {
  if (kind === "DAO_PROPOSAL_CREATE") {
    assertExactKeys(value, [
      "daoId",
      "descriptionDigest",
      "expiry",
      "methodName",
      "params",
      "paramsDigest",
      "proposalContract",
      "proposalType",
      "targetContract",
      "titleDigest",
      "value"
    ]);
    assertRequiredText("daoId", value.daoId);
    assertRequiredText("proposalType", value.proposalType, 64);
    assertRequiredText("targetContract", value.targetContract);
    assertRequiredText("methodName", value.methodName, 128);
    assertSha256("titleDigest", value.titleDigest);
    assertSha256("descriptionDigest", value.descriptionDigest);
    assertFutureCompatibleTimestamp("expiry", value.expiry);
    assertRequiredText("proposalContract", value.proposalContract);
    const hasParams = value.params !== undefined;
    const hasDigest = value.paramsDigest !== undefined;
    if (hasParams === hasDigest) {
      throw new Error("DAO proposal requires exactly one of params or paramsDigest");
    }
    if (hasDigest) {
      assertSha256("paramsDigest", value.paramsDigest);
    }
    if (value.value !== undefined) {
      assertPositiveIntegerString("value", value.value);
    }
    return;
  }

  assertExactKeys(value, [
    "daoId",
    "expiry",
    "memo",
    "option",
    "proposalId",
    "voteAmount",
    "voteContract",
    "votingItemId",
    "votingToken"
  ]);
  assertRequiredText("daoId", value.daoId);
  assertRequiredText("proposalId", value.proposalId);
  assertRequiredText("votingItemId", value.votingItemId);
  if (typeof value.option !== "string" || !daoVoteOptions.includes(value.option as DaoVoteOption)) {
    throw new Error(`option must be one of ${daoVoteOptions.join(", ")}`);
  }
  assertPositiveIntegerString("voteAmount", value.voteAmount);
  assertRequiredText("voteContract", value.voteContract);
  assertTokenSymbol("votingToken", value.votingToken);
  assertFutureCompatibleTimestamp("expiry", value.expiry);
  if (value.memo !== undefined) {
    assertRequiredText("memo", value.memo, 256);
  }
}

function assertSha256(field: string, value: unknown): asserts value is string {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/iu.test(value)) {
    throw new Error(`${field} must be a SHA-256 hex digest`);
  }
}

function normalizeSha256(value: unknown, field: string): string {
  assertSha256(field, value);
  return value.toLowerCase();
}

function normalizeExpiry(value: unknown, policy: { now: Date; ttlMs: number }): string {
  if (typeof value !== "string" || !Number.isSafeInteger(policy.ttlMs) || policy.ttlMs <= 0) {
    throw new Error("expiresAt is invalid");
  }
  const expiresAt = Date.parse(value);
  if (
    Number.isNaN(expiresAt) ||
    expiresAt <= policy.now.getTime() ||
    expiresAt > policy.now.getTime() + policy.ttlMs
  ) {
    throw new Error("expiresAt must be future and within the configured TTL");
  }
  return new Date(expiresAt).toISOString();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
