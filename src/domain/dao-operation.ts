import {
  assertExactKeys,
  assertFutureCompatibleTimestamp,
  assertPositiveIntegerString,
  assertRequiredText,
  assertTokenSymbol
} from "./awaken-swap.js";
import type { PublicJsonObject, PublicJsonValue } from "./domain-intent.js";

export const daoOperationKinds = ["DAO_PROPOSAL_CREATE", "DAO_VOTE"] as const;
export const daoVoteOptions = ["APPROVE", "REJECT", "ABSTAIN"] as const;

export type DaoOperationKind = (typeof daoOperationKinds)[number];
export type DaoVoteOption = (typeof daoVoteOptions)[number];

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
