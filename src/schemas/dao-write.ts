import { chainIdSchema, idempotencyKeySchema } from "./common.js";
import { errorEnvelopeSchema } from "./errors.js";

const identifierSchema = { type: "string", pattern: "^[A-Za-z0-9._:-]{1,128}$" } as const;
const addressSchema = { type: "string", minLength: 8, maxLength: 160 } as const;
const digestSchema = { type: "string", pattern: "^[a-fA-F0-9]{64}$" } as const;
const hashSchema = digestSchema;
const int64StringSchema = { type: "string", minLength: 1, maxLength: 19, pattern: "^(?:0|[1-9][0-9]*)$" } as const;
const positiveInt64StringSchema = { type: "string", minLength: 1, maxLength: 19, pattern: "^[1-9][0-9]*$" } as const;
const dateTimeSchema = { type: "string", format: "date-time" } as const;
const tokenSymbolSchema = { type: "string", pattern: "^[A-Z][A-Z0-9]{0,15}$" } as const;

const daoCreateThresholdPolicySchema = {
  type: "object",
  required: ["kind", "proposalTokenAmount", "voteTokenAmount"],
  properties: {
    kind: { type: "string", const: "ONE_TOKEN_TEST" },
    proposalTokenAmount: { type: "string", const: "100000000" },
    voteTokenAmount: { type: "string", const: "100000000" }
  },
  additionalProperties: false
} as const;

export const daoOrganizationPrepareBodySchema = {
  type: "object",
  required: [
    "walletId",
    "chainId",
    "name",
    "description",
    "governanceToken",
    "governanceMechanism",
    "voteMechanism",
    "thresholdPolicy",
    "isTreasuryNeeded",
    "isNetworkDao",
    "descriptorHash",
    "expiresAt",
    "idempotencyKey"
  ],
  properties: {
    walletId: identifierSchema,
    chainId: { type: "string", const: "tDVV" },
    name: { type: "string", const: "Nyx Governance Test DAO" },
    description: { type: "string", const: "Disposable Gateway governance fixture" },
    governanceToken: tokenSymbolSchema,
    governanceMechanism: { type: "string", const: "REFERENDUM" },
    voteMechanism: { type: "string", const: "TOKEN_BALLOT" },
    thresholdPolicy: daoCreateThresholdPolicySchema,
    isTreasuryNeeded: { type: "boolean", const: false },
    isNetworkDao: { type: "boolean", const: false },
    descriptorHash: digestSchema,
    expiresAt: dateTimeSchema,
    idempotencyKey: idempotencyKeySchema
  },
  additionalProperties: false
} as const;

export const daoProposalEntrypointSchema = {
  type: "string",
  enum: ["CreateTransferProposal", "CreateProposal", "CreateVetoProposal"]
} as const;

const proposalBasicInfoSchema = {
  type: "object",
  required: [
    "daoId",
    "proposalTitle",
    "proposalDescription",
    "schemeAddress",
    "voteSchemeId",
    "activeTimePeriod",
    "activeStartTime",
    "activeEndTime"
  ],
  properties: {
    daoId: hashSchema,
    proposalTitle: { type: "string", minLength: 1, maxLength: 256 },
    proposalDescription: { type: "string", minLength: 1, maxLength: 256 },
    forumUrl: { type: "string", maxLength: 256 },
    schemeAddress: addressSchema,
    voteSchemeId: hashSchema,
    activeTimePeriod: int64StringSchema,
    activeStartTime: int64StringSchema,
    activeEndTime: int64StringSchema
  },
  additionalProperties: false
} as const;

const metadataSchema = {
  type: "object",
  required: ["logoUrl", "description", "socialMedia"],
  properties: {
    name: { type: "string", const: "" },
    logoUrl: { type: "string", maxLength: 256 },
    description: { type: "string", maxLength: 240 },
    socialMedia: {
      type: "object",
      maxProperties: 20,
      propertyNames: { pattern: "^[A-Za-z0-9._-]{1,16}$" },
      additionalProperties: { type: "string", minLength: 1, maxLength: 64 }
    }
  },
  additionalProperties: false
} as const;

const metadataTransactionSchema = {
  type: "object",
  required: ["kind", "toAddress", "contractMethodName", "params"],
  properties: {
    kind: { type: "string", const: "DAO_UPDATE_METADATA" },
    toAddress: addressSchema,
    contractMethodName: { type: "string", const: "UpdateMetadata" },
    params: {
      type: "object",
      required: ["daoId", "metadata"],
      properties: { daoId: hashSchema, metadata: metadataSchema },
      additionalProperties: false
    }
  },
  additionalProperties: false
} as const;

const proposalBaseProperties = {
  walletId: identifierSchema,
  chainId: chainIdSchema,
  idempotencyKey: idempotencyKeySchema,
  proposalBasicInfo: proposalBasicInfoSchema,
  expiry: dateTimeSchema
} as const;
const proposalBaseRequired = ["walletId", "chainId", "idempotencyKey", "entrypoint", "proposalBasicInfo", "expiry"] as const;

const transferProposalPrepareSchema = {
  type: "object",
  required: [...proposalBaseRequired, "symbol", "amount", "recipient"],
  properties: {
    ...proposalBaseProperties,
    entrypoint: { type: "string", const: "CreateTransferProposal" },
    symbol: tokenSymbolSchema,
    amount: positiveInt64StringSchema,
    recipient: addressSchema,
    memo: { type: "string", minLength: 1, maxLength: 64 }
  },
  additionalProperties: false
} as const;

const generalProposalPrepareSchema = {
  type: "object",
  required: [...proposalBaseRequired, "onChainProposalType", "transaction", "token"],
  properties: {
    ...proposalBaseProperties,
    entrypoint: { type: "string", const: "CreateProposal" },
    onChainProposalType: { type: "string", enum: ["GOVERNANCE", "ADVISORY"] },
    transaction: metadataTransactionSchema,
    token: hashSchema
  },
  additionalProperties: false
} as const;

const vetoProposalPrepareSchema = {
  type: "object",
  required: [...proposalBaseRequired, "vetoProposalId"],
  properties: {
    ...proposalBaseProperties,
    entrypoint: { type: "string", const: "CreateVetoProposal" },
    vetoProposalId: hashSchema
  },
  additionalProperties: false
} as const;

export const daoProposalPrepareBodySchema = {
  oneOf: [transferProposalPrepareSchema, generalProposalPrepareSchema, vetoProposalPrepareSchema]
} as const;

export const daoVotePrepareBodySchema = {
  type: "object",
  required: [
    "walletId",
    "chainId",
    "idempotencyKey",
    "daoId",
    "proposalId",
    "votingItemId",
    "option",
    "voteAmount",
    "votingToken",
    "expiry"
  ],
  properties: {
    walletId: identifierSchema,
    chainId: chainIdSchema,
    idempotencyKey: idempotencyKeySchema,
    daoId: hashSchema,
    proposalId: hashSchema,
    votingItemId: hashSchema,
    option: { type: "string", enum: ["APPROVE", "REJECT", "ABSTAIN"] },
    voteAmount: positiveInt64StringSchema,
    votingToken: tokenSymbolSchema,
    memo: { type: "string", minLength: 1, maxLength: 256 },
    expiry: dateTimeSchema
  },
  additionalProperties: false
} as const;

export const daoSendBodySchema = {
  type: "object",
  required: ["prepareId"],
  properties: { prepareId: identifierSchema },
  additionalProperties: false
} as const;

const proposalSummaryBaseProperties = {
  action: { type: "string", const: "CREATE_DAO_PROPOSAL" },
  requestDigest: digestSchema,
  daoContract: addressSchema,
  proposalContract: addressSchema,
  proposalBasicInfo: proposalBasicInfoSchema,
  contractInputDigest: digestSchema,
  expiry: dateTimeSchema
} as const;
const proposalSummaryBaseRequired = [
  "action",
  "requestDigest",
  "entrypoint",
  "onChainProposalType",
  "daoContract",
  "proposalContract",
  "proposalBasicInfo",
  "contractInputDigest",
  "executionTarget",
  "executionMethod",
  "expiry"
] as const;

const transferProposalSummarySchema = {
  type: "object",
  required: [...proposalSummaryBaseRequired, "treasuryContract", "recipient", "symbol", "amount"],
  properties: {
    ...proposalSummaryBaseProperties,
    entrypoint: { type: "string", const: "CreateTransferProposal" },
    onChainProposalType: { type: "string", const: "GOVERNANCE" },
    executionTarget: addressSchema,
    executionMethod: { type: "string", const: "Transfer" },
    treasuryContract: addressSchema,
    recipient: addressSchema,
    symbol: tokenSymbolSchema,
    amount: positiveInt64StringSchema,
    memo: { type: "string", minLength: 1, maxLength: 64 }
  },
  additionalProperties: false
} as const;

const generalProposalSummarySchema = {
  type: "object",
  required: [...proposalSummaryBaseRequired, "proposalTypeValue", "metadata", "token"],
  properties: {
    ...proposalSummaryBaseProperties,
    entrypoint: { type: "string", const: "CreateProposal" },
    onChainProposalType: { type: "string", enum: ["GOVERNANCE", "ADVISORY"] },
    proposalTypeValue: { type: "integer", enum: [1, 2] },
    executionTarget: addressSchema,
    executionMethod: { type: "string", const: "UpdateMetadata" },
    metadata: metadataSchema,
    token: hashSchema
  },
  additionalProperties: false
} as const;

const vetoProposalSummarySchema = {
  type: "object",
  required: [...proposalSummaryBaseRequired, "vetoProposalId"],
  properties: {
    ...proposalSummaryBaseProperties,
    entrypoint: { type: "string", const: "CreateVetoProposal" },
    onChainProposalType: { type: "string", const: "VETO" },
    executionTarget: addressSchema,
    executionMethod: { type: "string", const: "VetoProposal" },
    vetoProposalId: hashSchema
  },
  additionalProperties: false
} as const;

const voteSummarySchema = {
  type: "object",
  required: [
    "action",
    "requestDigest",
    "daoId",
    "proposalId",
    "votingItemId",
    "option",
    "voteOptionValue",
    "voteAmount",
    "votingToken",
    "tokenContract",
    "tokenDecimals",
    "voteMechanism",
    "withoutLockToken",
    "voteContract",
    "votingStartAt",
    "votingEndAt",
    "expiry"
  ],
  properties: {
    action: { type: "string", const: "CAST_DAO_VOTE" },
    requestDigest: digestSchema,
    daoId: hashSchema,
    proposalId: hashSchema,
    votingItemId: hashSchema,
    option: { type: "string", enum: ["APPROVE", "REJECT", "ABSTAIN"] },
    voteOptionValue: { type: "integer", enum: [0, 1, 2] },
    voteAmount: positiveInt64StringSchema,
    votingToken: tokenSymbolSchema,
    tokenContract: addressSchema,
    tokenDecimals: { type: "integer", minimum: 0, maximum: 18 },
    voteMechanism: { type: "string", enum: ["UNIQUE_VOTE", "TOKEN_BALLOT"] },
    withoutLockToken: { type: "boolean" },
    balance: int64StringSchema,
    allowance: int64StringSchema,
    allowanceSpender: addressSchema,
    votingPower: int64StringSchema,
    canVote: { type: "boolean" },
    hasVoted: { type: "boolean" },
    voteContract: addressSchema,
    votingStartAt: dateTimeSchema,
    votingEndAt: dateTimeSchema,
    memo: { type: "string", minLength: 1, maxLength: 256 },
    expiry: dateTimeSchema
  },
  additionalProperties: false
} as const;

const daoCreateSummarySchema = {
  type: "object",
  required: [
    "workflowStage",
    "creator",
    "daoName",
    "governanceToken",
    "governanceMechanism",
    "voteMechanism",
    "proposalTokenAmount",
    "voteTokenAmount",
    "daoContract",
    "descriptorHash",
    "contractSetHash",
    "expiry"
  ],
  properties: {
    workflowStage: { type: "string", const: "TARGET" },
    creator: addressSchema,
    daoName: { type: "string", const: "Nyx Governance Test DAO" },
    governanceToken: tokenSymbolSchema,
    governanceMechanism: { type: "string", const: "REFERENDUM" },
    voteMechanism: { type: "string", const: "TOKEN_BALLOT" },
    proposalTokenAmount: { type: "string", const: "100000000" },
    voteTokenAmount: { type: "string", const: "100000000" },
    daoContract: addressSchema,
    descriptorHash: digestSchema,
    contractSetHash: digestSchema,
    expiry: dateTimeSchema
  },
  additionalProperties: false
} as const;

const daoIntentPreviewSchema = {
  type: "object",
  required: ["operation", "chainId", "stage", "summary", "payloadHash", "providerDigest", "riskLevel", "expiresAt"],
  properties: {
    operation: { type: "string", enum: ["DAO_CREATE", "DAO_PROPOSAL_CREATE", "DAO_VOTE"] },
    chainId: chainIdSchema,
    stage: { type: "string", const: "TARGET" },
    summary: {
      oneOf: [
        daoCreateSummarySchema,
        transferProposalSummarySchema,
        generalProposalSummarySchema,
        vetoProposalSummarySchema,
        voteSummarySchema
      ]
    },
    payloadHash: digestSchema,
    providerDigest: digestSchema,
    riskLevel: { type: "string", const: "HIGH" },
    expiresAt: dateTimeSchema
  },
  additionalProperties: false
} as const;

export const daoIntentResponseSchema = {
  type: "object",
  required: [
    "prepareId",
    "status",
    "operation",
    "chainId",
    "from",
    "to",
    "riskLevel",
    "approvalRequired",
    "expiresAt",
    "preview"
  ],
  properties: {
    prepareId: identifierSchema,
    approvalId: identifierSchema,
    status: {
      type: "string",
      enum: ["PENDING_APPROVAL", "APPROVED", "DENIED", "EXPIRED", "SENT", "TX_PENDING", "CONFIRMED", "FAILED"]
    },
    operation: { type: "string", enum: ["DAO_CREATE", "DAO_PROPOSAL_CREATE", "DAO_VOTE"] },
    chainId: chainIdSchema,
    from: addressSchema,
    to: addressSchema,
    riskLevel: { type: "string", const: "HIGH" },
    approvalRequired: { type: "boolean" },
    approvalUrl: { type: "string" },
    expiresAt: dateTimeSchema,
    preview: daoIntentPreviewSchema
  },
  additionalProperties: false
} as const;

export const daoSendResultSchema = {
  type: "object",
  required: ["prepareId", "status", "chainId"],
  properties: {
    prepareId: identifierSchema,
    txId: { type: "string", minLength: 1, maxLength: 256 },
    status: { type: "string", enum: ["SENT", "TX_PENDING", "CONFIRMED", "FAILED"] },
    chainId: chainIdSchema
  },
  additionalProperties: false
} as const;

export const daoSendInProgressSchema = {
  type: "object",
  required: ["prepareId", "chainId", "status", "retryAfterSeconds"],
  properties: {
    prepareId: identifierSchema,
    chainId: chainIdSchema,
    status: { type: "string", const: "SEND_IN_PROGRESS" },
    retryAfterSeconds: { type: "integer", minimum: 1, maximum: 3600 }
  },
  additionalProperties: false
} as const;

export const daoRouteErrorResponses = { default: errorEnvelopeSchema } as const;
