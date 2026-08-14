import { createHash } from "node:crypto";
import type {
  FixtureOperationFoundationConfig,
  TomorrowDaoProviderConfig
} from "../config/domain-providers.js";
import {
  hashDaoContractSet,
  type DaoContractSet,
  type DaoCreateCodec,
  type DaoPreparedCreate
} from "../adapters/dao-create-codec.js";
import type {
  DaoFixture,
  DaoFixtureReader,
  GovernanceTokenFixture
} from "../adapters/dao-fixture-reader.js";
import type { TxIntent, TxIntentRepository } from "../db/repositories/tx-intent-repository.js";
import type { WalletProfile, WalletProfileRepository } from "../db/repositories/wallet-profile-repository.js";
import type { ChainId, RiskLevel, TxIntentStatus } from "../db/schema.js";
import { resolveAelfAddressForChain } from "../domain/address.js";
import {
  assertPersistedDomainIntentMetadata,
  canonicalizePublicJson,
  createProviderSnapshot,
  type PublicJsonObject
} from "../domain/domain-intent.js";
import {
  buildDaoCreatePolicy,
  type DaoCreatePolicyInput,
  type DaoOperationKind,
  type DaoVoteOption,
  type NormalizedDaoCreatePolicy
} from "../domain/dao-operation.js";
import { findSecretMaterial } from "../domain/secret-redaction.js";
import { GatewayHttpError } from "../schemas/errors.js";
import { callProvider, normalizeChainId, normalizeIdentifier, requireOwner } from "./awaken-read-service.js";
import { mapAtomicPersistenceError, type DispatchPublicResult } from "./dispatch-service.js";
import { buildSafeApprovalHistoryUrl, type DomainIntentService } from "./domain-intent-service.js";
import type { NyxIdentityContext } from "./nyx-identity-service.js";
import { normalizePrepareIdempotencyKey } from "./prepare-idempotency.js";

const tomorrowDaoPackageVersion = "0.2.0";
const signedInt64Max = 9_223_372_036_854_775_807n;
const minimumActiveSeconds = 3_600n;
const maximumActiveSeconds = 180n * 24n * 60n * 60n;
const governedDaoTokenSymbol = "NYXGOV";
const governedProposalTitle = "Start Gateway Governance Test";
const terminalIntentStatuses: readonly TxIntentStatus[] = ["SENT", "TX_PENDING", "CONFIRMED", "FAILED"];

export const daoProposalEntrypoints = [
  "CreateTransferProposal",
  "CreateProposal",
  "CreateVetoProposal"
] as const;

export type DaoProposalEntrypoint = (typeof daoProposalEntrypoints)[number];
export type DaoOnChainProposalType = "GOVERNANCE" | "ADVISORY" | "VETO";
export type DaoVoteMechanism = "UNIQUE_VOTE" | "TOKEN_BALLOT";

export interface DaoProposalBasicInfo extends PublicJsonObject {
  daoId: string;
  proposalTitle: string;
  proposalDescription: string;
  forumUrl?: string;
  schemeAddress: string;
  voteSchemeId: string;
  activeTimePeriod: string;
  activeStartTime: string;
  activeEndTime: string;
}

export interface DaoMetadata extends PublicJsonObject {
  name?: string;
  logoUrl: string;
  description: string;
  socialMedia: PublicJsonObject;
}

export interface DaoMetadataTransaction extends PublicJsonObject {
  kind?: "DAO_UPDATE_METADATA";
  toAddress: string;
  contractMethodName: "UpdateMetadata";
  params: PublicJsonObject & { daoId: string; metadata: DaoMetadata };
}

interface PrepareDaoProposalBase {
  walletId: string;
  chainId: ChainId;
  idempotencyKey: string;
  proposalBasicInfo: DaoProposalBasicInfo;
  expiry: string;
}

export interface PrepareDaoOrganizationInput extends DaoCreatePolicyInput {
  walletId: string;
  idempotencyKey: string;
}

export type PrepareDaoProposalInput = PrepareDaoProposalBase &
  (
    | {
        entrypoint: "CreateTransferProposal";
        symbol: string;
        amount: string;
        recipient: string;
        memo?: string;
      }
    | {
        entrypoint: "CreateProposal";
        onChainProposalType: Exclude<DaoOnChainProposalType, "VETO">;
        transaction: DaoMetadataTransaction;
        token: string;
      }
    | {
        entrypoint: "CreateVetoProposal";
        vetoProposalId: string;
      }
  );

export interface PrepareDaoVoteInput {
  walletId: string;
  chainId: ChainId;
  idempotencyKey: string;
  daoId: string;
  proposalId: string;
  votingItemId: string;
  option: DaoVoteOption;
  voteAmount: string;
  votingToken: string;
  memo?: string;
  expiry: string;
}

export interface SendDaoIntentInput {
  prepareId: string;
}

interface NormalizedProposalBase {
  entrypoint: DaoProposalEntrypoint;
  proposalBasicInfo: DaoProposalBasicInfo;
  onChainProposalType: DaoOnChainProposalType;
  expiry: string;
}

export type NormalizedDaoProposal =
  | (NormalizedProposalBase & {
      entrypoint: "CreateTransferProposal";
      onChainProposalType: "GOVERNANCE";
      symbol: string;
      amount: string;
      recipient: string;
      memo?: string;
    })
  | (NormalizedProposalBase & {
      entrypoint: "CreateProposal";
      onChainProposalType: "GOVERNANCE" | "ADVISORY";
      proposalTypeValue: 1 | 2;
      transaction: DaoMetadataTransaction;
      token: string;
    })
  | (NormalizedProposalBase & {
      entrypoint: "CreateVetoProposal";
      onChainProposalType: "VETO";
      vetoProposalId: string;
    });

export interface NormalizedDaoVote {
  daoId: string;
  proposalId: string;
  votingItemId: string;
  option: DaoVoteOption;
  voteOptionValue: 0 | 1 | 2;
  voteAmount: string;
  votingToken: string;
  memo?: string;
  expiry: string;
}

export type DaoProposalContractInput =
  | (PublicJsonObject & {
      proposalBasicInfo: DaoProposalBasicInfo;
      symbol: string;
      amount: string;
      recipient: string;
      memo?: string;
    })
  | (PublicJsonObject & {
      proposalBasicInfo: DaoProposalBasicInfo;
      proposalType: 1 | 2;
      transaction: PublicJsonObject & {
        toAddress: string;
        contractMethodName: "UpdateMetadata";
        paramsBase64: string;
      };
      token: string;
    })
  | (PublicJsonObject & {
      proposalBasicInfo: DaoProposalBasicInfo;
      vetoProposalId: string;
    });

export interface DaoPreparedProposal {
  chainId: ChainId;
  fromAddress: string;
  proposalContract: string;
  entrypoint: DaoProposalEntrypoint;
  methodName: DaoProposalEntrypoint;
  typedRequestDigest: string;
  contractInput: DaoProposalContractInput;
  contractInputDigest: string;
  packedInputBase64: string;
  packedInputDigest: string;
  executionTarget: string;
  executionMethod: "Transfer" | "UpdateMetadata" | "VetoProposal";
  innerParamsBase64?: string;
  innerParamsDigest?: string;
  decodedTypedParamsDigest?: string;
}

export interface DaoDecodedProposalInput {
  chainId: ChainId;
  proposalContract: string;
  entrypoint: DaoProposalEntrypoint;
  methodName: DaoProposalEntrypoint;
  packedInputBase64: string;
  contractInput: PublicJsonObject;
}

export interface DaoDecodedUpdateMetadataParams {
  chainId: ChainId;
  paramsBase64: string;
  typedParams: PublicJsonObject & { daoId: string; metadata: DaoMetadata };
  typedParamsDigest: string;
}

export interface DaoProposalPreparationCodec {
  prepareProposal(input: {
    chainId: ChainId;
    fromAddress: string;
    proposalContract: string;
    typedRequest: NormalizedDaoProposal;
    typedRequestDigest: string;
  }): Promise<DaoPreparedProposal>;
  decodeProposalInput(input: {
    chainId: ChainId;
    proposalContract: string;
    entrypoint: DaoProposalEntrypoint;
    packedInputBase64: string;
  }): Promise<DaoDecodedProposalInput>;
  decodeUpdateMetadataParams(input: {
    chainId: ChainId;
    paramsBase64: string;
  }): Promise<DaoDecodedUpdateMetadataParams>;
}

export interface DaoVoteSimulation {
  chainId: ChainId;
  contractAddress: string;
  methodName: "Vote";
  paramsDigest: string;
}

export interface DaoVoteSimulationReader {
  simulateVote(input: {
    chainId: ChainId;
    fromAddress: string;
    voteContract: string;
    votingItemId: string;
    voteOptionValue: 0 | 1 | 2;
    voteAmount: string;
    memo?: string;
    paramsDigest: string;
  }): Promise<DaoVoteSimulation>;
}

export interface DaoVoteContext {
  chainId: ChainId;
  daoId: string;
  proposalId: string;
  votingItemId: string;
  address: string;
  acceptedSymbol: string;
  tokenContract: string;
  decimals: number;
  votingStartAt: string;
  votingEndAt: string;
  voteMechanism: DaoVoteMechanism;
  withoutLockToken: boolean;
  balance?: string | undefined;
  allowance?: string | undefined;
  allowanceSpender?: string | undefined;
  votingPower?: string | undefined;
  canVote: boolean;
  hasVoted: boolean;
}

export interface DaoVoteContextReader {
  getVoteContext(identity: NyxIdentityContext, input: {
    chainId: ChainId;
    daoId: string;
    proposalId: string;
    votingItemId: string;
    walletId: string;
    address: string;
    assertedVotingToken: string;
    voteContract: string;
  }): Promise<DaoVoteContext>;
}

export interface DaoIntentSender {
  dispatch(ownerNyxUserId: string, prepareId: string, expectedOperation: DaoOperationKind): Promise<DispatchPublicResult>;
}

export interface DaoIntentPreview {
  operation: DaoOperationKind;
  chainId: ChainId;
  stage: "TARGET";
  summary: PublicJsonObject;
  payloadHash: string;
  providerDigest: string;
  riskLevel: RiskLevel;
  expiresAt: string;
}

export interface DaoIntentPublic {
  prepareId: string;
  approvalId?: string;
  status: TxIntentStatus;
  operation: DaoOperationKind;
  chainId: ChainId;
  from: string;
  to: string;
  riskLevel: RiskLevel;
  approvalRequired: boolean;
  approvalUrl?: string;
  expiresAt: string;
  preview: DaoIntentPreview;
}

export interface DaoWriteServiceDependencies {
  config: TomorrowDaoProviderConfig;
  domainIntentService: DomainIntentService;
  txIntentRepository: TxIntentRepository;
  walletRepository: WalletProfileRepository;
  contextReader: DaoVoteContextReader;
  proposalCodec: DaoProposalPreparationCodec;
  voteSimulationReader: DaoVoteSimulationReader;
  sender: DaoIntentSender;
  fixtureCapability: DaoFixtureCapability;
}

export type DaoFixtureCapability =
  | Readonly<{ mode: "DISABLED" }>
  | Readonly<{
      mode: "REQUIRED";
      createCodec: DaoCreateCodec;
      fixtureReader: DaoFixtureReader;
      config: Pick<FixtureOperationFoundationConfig, "daoCreateWriteEnabled">;
    }>;

export interface DaoWriteServiceOptions {
  now?: () => Date;
  approvalBaseUrl?: string;
}

interface BoundProposal {
  policy: NormalizedDaoProposal;
  contractInput: DaoProposalContractInput;
  executionTarget: string;
  executionMethod: "Transfer" | "UpdateMetadata" | "VetoProposal";
}

type NormalizedVoteContext = PublicJsonObject & {
  chainId: ChainId;
  daoId: string;
  proposalId: string;
  votingItemId: string;
  address: string;
  acceptedSymbol: string;
  tokenContract: string;
  decimals: number;
  votingStartAt: string;
  votingEndAt: string;
  voteMechanism: DaoVoteMechanism;
  withoutLockToken: boolean;
  canVote: true;
  hasVoted: boolean;
  balance?: string;
  allowance?: string;
  allowanceSpender?: string;
  votingPower?: string;
};

export class DaoWriteService {
  constructor(
    private readonly dependencies: DaoWriteServiceDependencies,
    private readonly options: DaoWriteServiceOptions = {}
  ) {}

  async prepareOrganization(
    identity: NyxIdentityContext,
    input: PrepareDaoOrganizationInput
  ): Promise<DaoIntentPublic> {
    const owner = requireOwner(identity);
    const chainId = normalizeChainId(input.chainId);
    const walletId = normalizeIdentifier(input.walletId, "walletId");
    const idempotencyKey = normalizePrepareIdempotencyKey(input.idempotencyKey);
    const now = this.now();
    const contracts = this.requireContracts(chainId);
    const capabilities = this.requireCreateCapabilities();
    const policy = mapPolicyError(() =>
      buildDaoCreatePolicy(stripOrganizationEnvelope(input), {
        now,
        ttlMs: this.dependencies.config.proposalTtlMs
      })
    );
    const requestDigest = hashPublic({
      operation: "DAO_CREATE",
      walletId,
      policy: policy as unknown as PublicJsonObject
    });
    const replay = await this.findReplay(owner, idempotencyKey, "DAO_CREATE", requestDigest);
    if (replay !== undefined) {
      return replay;
    }

    const wallet = await this.requireOwnedEoaWallet(owner, walletId);
    const creator = walletAddressForChain(wallet, chainId);
    const governanceToken = await mapDaoBoundary(async () =>
      await capabilities.fixtureReader.getGovernanceTokenFixture({
        chainId: "tDVV",
        creator,
        symbol: policy.governanceToken
      })
    );
    const prepared = await mapDaoBoundary(async () =>
      await capabilities.createCodec.prepareCreate({ policy, creator, contracts })
    );
    validatePreparedCreate(prepared, { policy, creator, contracts });

    const snapshot = createProviderSnapshot({
      provider: "tomorrowdao",
      packageVersion: tomorrowDaoPackageVersion,
      chainId: "tDVV",
      contracts: { dao: contracts.dao },
      observedAt: now.toISOString(),
      expiresAt: policy.expiresAt,
      quote: governanceTokenEvidence(governanceToken),
      simulation: {
        chainId: "tDVV",
        contractAddress: contracts.dao,
        methodName: "CreateDAO",
        paramsDigest: prepared.typedRequestDigest,
        typedRequestDigest: prepared.typedRequestDigest,
        packedInputDigest: prepared.packedInputDigest
      }
    });
    const payload: PublicJsonObject = {
      contract: contracts.dao,
      method: "CreateDAO",
      contractInput: prepared.contractInput,
      typedRequestDigest: prepared.typedRequestDigest,
      packedInputDigest: prepared.packedInputDigest
    };
    const summary: PublicJsonObject = {
      workflowStage: "TARGET",
      creator,
      daoName: policy.name,
      governanceToken: policy.governanceToken,
      governanceMechanism: "REFERENDUM",
      voteMechanism: "TOKEN_BALLOT",
      proposalTokenAmount: policy.thresholdPolicy.proposalTokenAmount,
      voteTokenAmount: policy.thresholdPolicy.voteTokenAmount,
      daoContract: contracts.dao,
      descriptorHash: prepared.descriptorHash,
      contractSetHash: prepared.contractSetHash,
      expiry: policy.expiresAt
    };

    return await this.persistIntent({
      owner,
      walletId,
      chainId: "tDVV",
      fromAddress: creator,
      toAddress: contracts.dao,
      kind: "DAO_CREATE",
      idempotencyKey,
      workflowId: requestDigest,
      payload,
      summary,
      snapshot,
      expiresAt: policy.expiresAt,
      requestDigest
    });
  }

  async sendOrganization(
    identity: NyxIdentityContext,
    input: SendDaoIntentInput
  ): Promise<DispatchPublicResult> {
    const result = await this.send(identity, input.prepareId, "DAO_CREATE");
    if (result.status !== "CONFIRMED") {
      return result;
    }
    if (result.txId === undefined) {
      throw daoIntegrityError("Confirmed DAO create is missing transaction identity");
    }
    const capabilities = this.requireCreateCapabilities();
    const owner = requireOwner(identity);
    const intent = await this.dependencies.txIntentRepository.getByOwner(owner, result.prepareId);
    if (intent === undefined) {
      throw daoIntegrityError("Confirmed DAO create intent disappeared during reconciliation");
    }
    assertDaoIntentIntegrity(intent, "DAO_CREATE");
    const summary = parsePublicObject(intent.summaryJson, "summaryJson");
    const contracts = this.requireContracts(intent.chainId);
    await mapDaoBoundary(async () =>
      await capabilities.fixtureReader.resolveConfirmedCreate({
        chainId: "tDVV",
        txId: result.txId!,
        creator: requiredSummaryText(summary.creator, "creator"),
        governanceToken: requiredSummaryText(summary.governanceToken, "governanceToken"),
        governanceMechanism: "REFERENDUM",
        voteMechanism: "TOKEN_BALLOT",
        proposalTokenAmount: requiredSummaryText(summary.proposalTokenAmount, "proposalTokenAmount"),
        voteTokenAmount: requiredSummaryText(summary.voteTokenAmount, "voteTokenAmount"),
        contracts,
        descriptorHash: requiredSummaryText(summary.descriptorHash, "descriptorHash")
      })
    );
    return result;
  }

  async prepareProposal(identity: NyxIdentityContext, input: PrepareDaoProposalInput): Promise<DaoIntentPublic> {
    const owner = requireOwner(identity);
    const chainId = normalizeChainId(input.chainId);
    const walletId = normalizeIdentifier(input.walletId, "walletId");
    const idempotencyKey = normalizePrepareIdempotencyKey(input.idempotencyKey);
    const now = this.now();
    const contracts = this.requireContracts(chainId);
    const policy = mapPolicyError(() =>
      buildDaoProposalPolicy(stripProposalEnvelope(input), {
        now,
        proposalTtlMs: this.dependencies.config.proposalTtlMs
      })
    );
    const typedRequest = this.bindProposalRequest(policy, chainId);
    const typedRequestJson = typedRequest as unknown as PublicJsonObject;
    const typedRequestDigest = hashPublic(typedRequestJson);
    const requestDigest = hashPublic({
      operation: "DAO_PROPOSAL_CREATE",
      walletId,
      chainId,
      proposalContract: contracts.proposal,
      typedRequest: typedRequestJson
    });
    const replay = await this.findReplay(owner, idempotencyKey, "DAO_PROPOSAL_CREATE", requestDigest);
    if (replay !== undefined) {
      return replay;
    }

    const wallet = await this.requireOwnedEoaWallet(owner, walletId);
    const fromAddress = walletAddressForChain(wallet, chainId);
    await this.requireConfirmedProposalFixture(typedRequest, chainId, fromAddress, contracts);
    const prepared = await callProvider(async () =>
      await this.dependencies.proposalCodec.prepareProposal({
        chainId,
        fromAddress,
        proposalContract: contracts.proposal,
        typedRequest,
        typedRequestDigest
      })
    );
    const bound = await this.validatePreparedProposal(prepared, {
      chainId,
      fromAddress,
      proposalContract: contracts.proposal,
      typedRequest,
      typedRequestDigest
    });
    if (bound.policy.entrypoint !== "CreateVetoProposal") {
      this.assertAllowedTarget(bound.executionTarget, chainId);
    }
    const contractInputDigest = hashDaoTypedParams(bound.contractInput);
    const snapshot = createProviderSnapshot({
      provider: "tomorrowdao",
      packageVersion: tomorrowDaoPackageVersion,
      chainId,
      contracts: {
        dao: contracts.dao,
        proposal: contracts.proposal,
        target: bound.executionTarget,
        vote: contracts.vote
      },
      observedAt: now.toISOString(),
      expiresAt: policy.expiry,
      simulation: preparedProposalEvidence(prepared)
    });
    const payload: PublicJsonObject = {
      daoId: bound.policy.proposalBasicInfo.daoId,
      proposalType: bound.policy.entrypoint,
      targetContract: bound.executionTarget,
      methodName: bound.executionMethod,
      params: bound.contractInput,
      titleDigest: hashText(bound.policy.proposalBasicInfo.proposalTitle),
      descriptionDigest: hashText(bound.policy.proposalBasicInfo.proposalDescription),
      proposalContract: contracts.proposal,
      expiry: policy.expiry
    };
    const summary = buildProposalSummary({
      requestDigest,
      daoContract: contracts.dao,
      proposalContract: contracts.proposal,
      contractInputDigest,
      bound
    });

    return await this.persistIntent({
      owner,
      walletId,
      chainId,
      fromAddress,
      toAddress: contracts.proposal,
      kind: "DAO_PROPOSAL_CREATE",
      idempotencyKey,
      payload,
      summary,
      snapshot,
      expiresAt: policy.expiry,
      requestDigest
    });
  }

  async prepareVote(identity: NyxIdentityContext, input: PrepareDaoVoteInput): Promise<DaoIntentPublic> {
    const owner = requireOwner(identity);
    const chainId = normalizeChainId(input.chainId);
    const walletId = normalizeIdentifier(input.walletId, "walletId");
    const idempotencyKey = normalizePrepareIdempotencyKey(input.idempotencyKey);
    const now = this.now();
    const contracts = this.requireContracts(chainId);
    const policy = mapPolicyError(() =>
      buildDaoVotePolicy(input, {
        now,
        proposalTtlMs: this.dependencies.config.proposalTtlMs,
        maxVoteAmount: this.dependencies.config.maxVoteAmount
      })
    );
    const requestDigest = hashPublic({ operation: "DAO_VOTE", walletId, chainId, ...policy });
    const replay = await this.findReplay(owner, idempotencyKey, "DAO_VOTE", requestDigest);
    if (replay !== undefined) {
      return replay;
    }

    const wallet = await this.requireOwnedEoaWallet(owner, walletId);
    const fromAddress = walletAddressForChain(wallet, chainId);
    const governedFixture = await this.requireConfirmedVoteFixture(policy, chainId, fromAddress, contracts);
    const providerContext = await callProvider(async () =>
      await this.dependencies.contextReader.getVoteContext(identity, {
        chainId,
        daoId: policy.daoId,
        proposalId: policy.proposalId,
        votingItemId: policy.votingItemId,
        walletId,
        address: fromAddress,
        assertedVotingToken: policy.votingToken,
        voteContract: contracts.vote
      })
    );
    const voteContext = validateVoteContext(providerContext, {
      chainId,
      daoId: policy.daoId,
      proposalId: policy.proposalId,
      votingItemId: policy.votingItemId,
      address: fromAddress,
      voteAmount: policy.voteAmount,
      votingToken: policy.votingToken,
      voteContract: contracts.vote,
      expiry: policy.expiry,
      now
    });
    if (
      governedFixture !== undefined &&
      (voteContext.decimals !== 8 ||
        voteContext.tokenContract !== governedFixture.token.tokenContract ||
        voteContext.acceptedSymbol !== governedFixture.dao.governanceToken ||
        voteContext.hasVoted)
    ) {
      throw voteContextUnavailable();
    }
    const contractInput: PublicJsonObject = {
      votingItemId: policy.votingItemId,
      voteOption: policy.voteOptionValue,
      voteAmount: policy.voteAmount,
      ...(policy.memo === undefined ? {} : { memo: policy.memo })
    };
    const paramsDigest = hashPublic(contractInput);
    const simulation = await callProvider(async () =>
      await this.dependencies.voteSimulationReader.simulateVote({
        chainId,
        fromAddress,
        voteContract: contracts.vote,
        votingItemId: policy.votingItemId,
        voteOptionValue: policy.voteOptionValue,
        voteAmount: policy.voteAmount,
        ...(policy.memo === undefined ? {} : { memo: policy.memo }),
        paramsDigest
      })
    );
    const normalizedSimulation = validateVoteSimulation(simulation, {
      chainId,
      contractAddress: contracts.vote,
      methodName: "Vote",
      paramsDigest
    });
    const snapshot = createProviderSnapshot({
      provider: "tomorrowdao",
      packageVersion: tomorrowDaoPackageVersion,
      chainId,
      contracts: {
        dao: contracts.dao,
        proposal: contracts.proposal,
        vote: contracts.vote,
        token: voteContext.tokenContract
      },
      observedAt: now.toISOString(),
      expiresAt: policy.expiry,
      quote: voteContext,
      simulation: normalizedSimulation
    });
    const payload: PublicJsonObject = {
      daoId: policy.daoId,
      proposalId: policy.proposalId,
      votingItemId: policy.votingItemId,
      option: policy.option,
      voteAmount: policy.voteAmount,
      voteContract: contracts.vote,
      votingToken: policy.votingToken,
      expiry: policy.expiry,
      ...(policy.memo === undefined ? {} : { memo: policy.memo })
    };
    const summary: PublicJsonObject = {
      action: "CAST_DAO_VOTE",
      requestDigest,
      daoId: policy.daoId,
      proposalId: policy.proposalId,
      votingItemId: policy.votingItemId,
      option: policy.option,
      voteOptionValue: policy.voteOptionValue,
      voteAmount: policy.voteAmount,
      votingToken: policy.votingToken,
      tokenContract: voteContext.tokenContract,
      tokenDecimals: voteContext.decimals,
      voteMechanism: voteContext.voteMechanism,
      withoutLockToken: voteContext.withoutLockToken,
      canVote: voteContext.canVote,
      hasVoted: voteContext.hasVoted,
      voteContract: contracts.vote,
      votingStartAt: voteContext.votingStartAt,
      votingEndAt: voteContext.votingEndAt,
      expiry: policy.expiry,
      ...(voteContext.balance === undefined ? {} : { balance: voteContext.balance }),
      ...(voteContext.allowance === undefined ? {} : { allowance: voteContext.allowance }),
      ...(voteContext.allowanceSpender === undefined ? {} : { allowanceSpender: voteContext.allowanceSpender }),
      ...(voteContext.votingPower === undefined ? {} : { votingPower: voteContext.votingPower }),
      ...(policy.memo === undefined ? {} : { memo: policy.memo })
    };

    return await this.persistIntent({
      owner,
      walletId,
      chainId,
      fromAddress,
      toAddress: contracts.vote,
      kind: "DAO_VOTE",
      idempotencyKey,
      payload,
      summary,
      snapshot,
      expiresAt: policy.expiry,
      requestDigest
    });
  }

  async sendProposal(identity: NyxIdentityContext, input: SendDaoIntentInput): Promise<DispatchPublicResult> {
    return await this.send(identity, input.prepareId, "DAO_PROPOSAL_CREATE");
  }

  async sendVote(identity: NyxIdentityContext, input: SendDaoIntentInput): Promise<DispatchPublicResult> {
    return await this.send(identity, input.prepareId, "DAO_VOTE");
  }

  private async send(
    identity: NyxIdentityContext,
    prepareIdValue: string,
    expectedOperation: DaoOperationKind
  ): Promise<DispatchPublicResult> {
    const owner = requireOwner(identity);
    const prepareId = normalizeIdentifier(prepareIdValue, "prepareId");
    const intent = await this.dependencies.txIntentRepository.getByOwner(owner, prepareId);
    if (intent === undefined) {
      throw new GatewayHttpError("Prepared DAO transaction was not found for NyxID owner", {
        code: "DAO_INTENT_NOT_FOUND",
        statusCode: 404,
        retriable: false
      });
    }
    if (intent.operation !== expectedOperation) {
      throw new GatewayHttpError("Send route does not match the prepared DAO operation", {
        code: "UNSUPPORTED_OPERATION",
        statusCode: 400,
        retriable: false
      });
    }
    const metadata = assertDaoIntentIntegrity(intent, expectedOperation);
    if (
      intent.status === "EXPIRED" ||
      (!terminalIntentStatuses.includes(intent.status) && Date.parse(metadata.expiresAt) <= this.now().getTime())
    ) {
      throw new GatewayHttpError("Prepared DAO transaction has expired; prepare it again", {
        code: "DAO_INTENT_EXPIRED",
        statusCode: 409,
        retriable: false
      });
    }
    if (intent.status === "DENIED") {
      throw new GatewayHttpError("Prepared DAO transaction was denied", {
        code: "APPROVAL_DENIED",
        statusCode: 409,
        retriable: false
      });
    }
    return await this.dependencies.sender.dispatch(owner, prepareId, expectedOperation);
  }

  private requireContracts(chainId: ChainId): { dao: string; proposal: string; vote: string } {
    const chain = this.dependencies.config.chains[chainId];
    if (!this.dependencies.config.enabled || !chain.writeEnabled || chain.contracts === undefined) {
      throw new GatewayHttpError("TomorrowDAO writes are not ready for this chain", {
        code: "DAO_WRITE_NOT_READY",
        statusCode: 503,
        retriable: false
      });
    }
    return {
      dao: normalizeAddress(chain.contracts.dao, chainId, "daoContract"),
      proposal: normalizeAddress(chain.contracts.proposal, chainId, "proposalContract"),
      vote: normalizeAddress(chain.contracts.vote, chainId, "voteContract")
    };
  }

  private requireCreateCapabilities(): {
    createCodec: DaoCreateCodec;
    fixtureReader: DaoFixtureReader;
  } {
    const capability = this.dependencies.fixtureCapability;
    if (
      capability?.mode !== "REQUIRED" ||
      capability.config?.daoCreateWriteEnabled !== true ||
      capability.createCodec === undefined ||
      capability.fixtureReader === undefined
    ) {
      throw new GatewayHttpError("Governed DAO creation is not ready", {
        code: "DAO_WRITE_NOT_READY",
        statusCode: 503,
        retriable: false
      });
    }
    return {
      createCodec: capability.createCodec,
      fixtureReader: capability.fixtureReader
    };
  }

  private async requireConfirmedProposalFixture(
    policy: NormalizedDaoProposal,
    chainId: ChainId,
    creator: string,
    contracts: DaoContractSet
  ): Promise<DaoFixture | undefined> {
    const isGovernedFixture =
      chainId === "tDVV" &&
      policy.entrypoint === "CreateProposal" &&
      policy.onChainProposalType === "GOVERNANCE" &&
      policy.proposalBasicInfo.proposalTitle === governedProposalTitle &&
      policy.transaction.toAddress === contracts.dao &&
      policy.transaction.contractMethodName === "UpdateMetadata";
    const capability = this.dependencies.fixtureCapability;
    if (capability?.mode === "DISABLED") {
      if (!isGovernedFixture) return undefined;
      throw governedFixtureNotReady();
    }
    if (
      capability?.mode !== "REQUIRED" ||
      capability.fixtureReader === undefined ||
      capability.config?.daoCreateWriteEnabled !== true
    ) {
      throw governedFixtureNotReady();
    }
    if (!isGovernedFixture) {
      throw governedDaoOperationDenied("DAO proposal must be the reviewed harmless fixture metadata update");
    }
    const fixture = await mapDaoBoundary(async () =>
      await capability.fixtureReader.getDaoFixture({
        chainId: "tDVV",
        daoId: policy.proposalBasicInfo.daoId,
        creator,
        governanceToken: governedDaoTokenSymbol,
        contracts
      })
    );
    const schemeAddress = normalizeAddress(fixture.proposalSchemeAddress, "tDVV", "fixture.proposalSchemeAddress");
    if (
      policy.proposalBasicInfo.daoId !== fixture.daoId.toLowerCase() ||
      policy.proposalBasicInfo.schemeAddress !== schemeAddress ||
      policy.proposalBasicInfo.voteSchemeId !== fixture.voteSchemeId.toLowerCase() ||
      policy.token !== fixture.proposalToken.toLowerCase() ||
      policy.transaction.params.daoId !== fixture.daoId.toLowerCase()
    ) {
      throw governedDaoOperationDenied("DAO proposal identity does not match the confirmed fixture");
    }
    return fixture;
  }

  private async requireConfirmedVoteFixture(
    policy: NormalizedDaoVote,
    chainId: ChainId,
    creator: string,
    contracts: DaoContractSet
  ): Promise<{ dao: DaoFixture; token: GovernanceTokenFixture } | undefined> {
    const isGovernedFixture =
      chainId === "tDVV" &&
      policy.option === "APPROVE" &&
      policy.voteAmount === "100000000" &&
      policy.votingToken === governedDaoTokenSymbol;
    const capability = this.dependencies.fixtureCapability;
    if (capability?.mode === "DISABLED") {
      if (!isGovernedFixture) return undefined;
      throw governedFixtureNotReady();
    }
    if (
      capability?.mode !== "REQUIRED" ||
      capability.fixtureReader === undefined ||
      capability.config?.daoCreateWriteEnabled !== true
    ) {
      throw governedFixtureNotReady();
    }
    if (!isGovernedFixture) {
      throw governedDaoOperationDenied("DAO vote must approve with exact 1 NYXGOV");
    }
    const [dao, token] = await mapDaoBoundary(async () =>
      await Promise.all([
        capability.fixtureReader.getDaoFixture({
          chainId: "tDVV",
          daoId: policy.daoId,
          creator,
          governanceToken: governedDaoTokenSymbol,
          contracts
        }),
        capability.fixtureReader.getGovernanceTokenFixture({
          chainId: "tDVV",
          creator,
          symbol: governedDaoTokenSymbol
        })
      ])
    );
    return { dao, token };
  }

  private bindProposalRequest(policy: NormalizedDaoProposal, chainId: ChainId): NormalizedDaoProposal {
    const proposalBasicInfo: DaoProposalBasicInfo = {
      ...policy.proposalBasicInfo,
      schemeAddress: normalizeAddress(policy.proposalBasicInfo.schemeAddress, chainId, "proposalBasicInfo.schemeAddress")
    };
    if (policy.entrypoint === "CreateTransferProposal") {
      const recipient = normalizeAddress(policy.recipient, chainId, "recipient");
      return { ...policy, proposalBasicInfo, recipient };
    }
    if (policy.entrypoint === "CreateProposal") {
      const target = normalizeAddress(policy.transaction.toAddress, chainId, "transaction.toAddress");
      const transaction: DaoMetadataTransaction = {
        toAddress: target,
        contractMethodName: "UpdateMetadata",
        params: policy.transaction.params
      };
      return { ...policy, proposalBasicInfo, transaction };
    }
    return { ...policy, proposalBasicInfo };
  }

  private async validatePreparedProposal(
    prepared: DaoPreparedProposal,
    expected: {
      chainId: ChainId;
      fromAddress: string;
      proposalContract: string;
      typedRequest: NormalizedDaoProposal;
      typedRequestDigest: string;
    }
  ): Promise<BoundProposal> {
    try {
      const entrypoint = expected.typedRequest.entrypoint;
      const expectedExecutionMethod = proposalExecutionMethod(entrypoint);
      const fromAddress = normalizeAddress(prepared.fromAddress, expected.chainId, "prepared.fromAddress");
      const proposalContract = normalizeAddress(
        prepared.proposalContract,
        expected.chainId,
        "prepared.proposalContract"
      );
      const executionTarget = normalizeAddress(
        prepared.executionTarget,
        expected.chainId,
        "prepared.executionTarget"
      );
      const typedRequestDigest = normalizeSha256(prepared.typedRequestDigest, "prepared.typedRequestDigest");
      const contractInputDigest = normalizeSha256(prepared.contractInputDigest, "prepared.contractInputDigest");
      const packedInputDigest = normalizeSha256(prepared.packedInputDigest, "prepared.packedInputDigest");
      const packedInput = decodeCanonicalBase64(prepared.packedInputBase64, "prepared.packedInputBase64");
      if (
        prepared.chainId !== expected.chainId ||
        fromAddress !== expected.fromAddress ||
        proposalContract !== expected.proposalContract ||
        prepared.entrypoint !== entrypoint ||
        prepared.methodName !== entrypoint ||
        typedRequestDigest !== expected.typedRequestDigest ||
        prepared.executionMethod !== expectedExecutionMethod ||
        contractInputDigest !== hashDaoTypedParams(prepared.contractInput) ||
        packedInputDigest !== hashBytes(packedInput)
      ) {
        throw new Error("Prepared proposal identities or digests do not match");
      }

      const decodedOuter = await this.dependencies.proposalCodec.decodeProposalInput({
        chainId: expected.chainId,
        proposalContract: expected.proposalContract,
        entrypoint,
        packedInputBase64: prepared.packedInputBase64
      });
      const decodedProposalContract = normalizeAddress(
        decodedOuter.proposalContract,
        expected.chainId,
        "decoded.proposalContract"
      );
      decodeCanonicalBase64(decodedOuter.packedInputBase64, "decoded.packedInputBase64");
      if (
        decodedOuter.chainId !== expected.chainId ||
        decodedProposalContract !== expected.proposalContract ||
        decodedOuter.entrypoint !== entrypoint ||
        decodedOuter.methodName !== entrypoint ||
        decodedOuter.packedInputBase64 !== prepared.packedInputBase64
      ) {
        throw new Error("Decoded packed proposal identities do not match");
      }
      assertCanonicalPublicEquality(
        decodedOuter.contractInput,
        prepared.contractInput,
        "decoded packed proposal contract input"
      );
      await this.assertPreparedContractInput(prepared, expected.typedRequest, executionTarget);
      return {
        policy: expected.typedRequest,
        contractInput: prepared.contractInput,
        executionTarget,
        executionMethod: expectedExecutionMethod
      };
    } catch {
      throw invalidProviderPreparation();
    }
  }

  private async assertPreparedContractInput(
    prepared: DaoPreparedProposal,
    typedRequest: NormalizedDaoProposal,
    executionTarget: string
  ): Promise<void> {
    if (typedRequest.entrypoint === "CreateTransferProposal") {
      const expectedInput: PublicJsonObject = {
        proposalBasicInfo: typedRequest.proposalBasicInfo,
        symbol: typedRequest.symbol,
        amount: typedRequest.amount,
        recipient: typedRequest.recipient,
        ...(typedRequest.memo === undefined ? {} : { memo: typedRequest.memo })
      };
      assertCanonicalPublicEquality(prepared.contractInput, expectedInput, "transfer contract input");
      assertAbsentInnerPreparation(prepared);
      return;
    }
    if (typedRequest.entrypoint === "CreateVetoProposal") {
      const expectedInput: PublicJsonObject = {
        proposalBasicInfo: typedRequest.proposalBasicInfo,
        vetoProposalId: typedRequest.vetoProposalId
      };
      assertCanonicalPublicEquality(prepared.contractInput, expectedInput, "veto contract input");
      if (
        executionTarget !==
        normalizeAddress(prepared.proposalContract, prepared.chainId, "prepared.proposalContract")
      ) {
        throw new Error("Veto execution target must be the proposal contract");
      }
      assertAbsentInnerPreparation(prepared);
      return;
    }

    const contractInput = requirePublicObject(prepared.contractInput, "prepared.contractInput");
    assertExactKeys(contractInput, ["proposalBasicInfo", "proposalType", "token", "transaction"], "prepared contract input");
    assertCanonicalPublicEquality(
      requirePublicObject(contractInput.proposalBasicInfo, "prepared.proposalBasicInfo"),
      typedRequest.proposalBasicInfo,
      "proposalBasicInfo"
    );
    if (contractInput.proposalType !== typedRequest.proposalTypeValue || contractInput.token !== typedRequest.token) {
      throw new Error("Prepared proposal enum or token mismatch");
    }
    const transaction = requirePublicObject(contractInput.transaction, "prepared.transaction");
    assertExactKeys(transaction, ["contractMethodName", "paramsBase64", "toAddress"], "prepared transaction");
    if (
      transaction.contractMethodName !== "UpdateMetadata" ||
      transaction.toAddress !== typedRequest.transaction.toAddress ||
      executionTarget !== typedRequest.transaction.toAddress
    ) {
      throw new Error("Prepared execution transaction mismatch");
    }
    if (
      typeof transaction.paramsBase64 !== "string" ||
      prepared.innerParamsBase64 !== transaction.paramsBase64 ||
      prepared.innerParamsDigest === undefined ||
      prepared.decodedTypedParamsDigest === undefined
    ) {
      throw new Error("Prepared UpdateMetadata bytes evidence is incomplete");
    }
    const innerParams = decodeCanonicalBase64(transaction.paramsBase64, "prepared.transaction.paramsBase64");
    if (normalizeSha256(prepared.innerParamsDigest, "prepared.innerParamsDigest") !== hashBytes(innerParams)) {
      throw new Error("Prepared inner params digest mismatch");
    }
    const decoded = await this.dependencies.proposalCodec.decodeUpdateMetadataParams({
      chainId: prepared.chainId,
      paramsBase64: transaction.paramsBase64
    });
    const expectedTypedParams = typedRequest.transaction.params;
    const expectedTypedDigest = hashPublic(expectedTypedParams);
    if (
      decoded.chainId !== prepared.chainId ||
      decoded.paramsBase64 !== transaction.paramsBase64 ||
      normalizeSha256(decoded.typedParamsDigest, "decoded.typedParamsDigest") !== expectedTypedDigest ||
      normalizeSha256(prepared.decodedTypedParamsDigest, "prepared.decodedTypedParamsDigest") !== expectedTypedDigest
    ) {
      throw new Error("Decoded UpdateMetadata digest mismatch");
    }
    assertCanonicalPublicEquality(decoded.typedParams, expectedTypedParams, "decoded UpdateMetadata params");
  }

  private assertAllowedTarget(targetContract: string, chainId: ChainId): void {
    const allowed = this.dependencies.config.proposalTargetAllowlist.some((candidate) => {
      try {
        return resolveAelfAddressForChain(candidate, chainId).address === targetContract;
      } catch {
        return false;
      }
    });
    if (!allowed) {
      throw new GatewayHttpError("DAO proposal target is not allowlisted", {
        code: "DAO_TARGET_NOT_ALLOWED",
        statusCode: 403,
        retriable: false
      });
    }
  }

  private async requireOwnedEoaWallet(owner: string, walletId: string): Promise<WalletProfile> {
    const wallet = await this.dependencies.walletRepository.getByOwner(owner, walletId);
    if (wallet === undefined) {
      throw new GatewayHttpError("Wallet was not found for NyxID owner", {
        code: "WALLET_NOT_FOUND",
        statusCode: 404,
        retriable: false
      });
    }
    if (wallet.walletType !== "EOA") {
      throw new GatewayHttpError("DAO writes require an EOA wallet", {
        code: "UNSUPPORTED_WALLET_TYPE",
        statusCode: 409,
        retriable: false
      });
    }
    return wallet;
  }

  private async findReplay(
    owner: string,
    idempotencyKey: string,
    kind: DaoOperationKind,
    requestDigest: string
  ): Promise<DaoIntentPublic | undefined> {
    const existing = await this.dependencies.txIntentRepository.findByIdempotencyKey(owner, idempotencyKey);
    if (existing === undefined) {
      return undefined;
    }
    return this.assertReplay(existing, kind, requestDigest);
  }

  private assertReplay(intent: TxIntent, kind: DaoOperationKind, requestDigest: string): DaoIntentPublic {
    if (intent.operation !== kind) {
      throw idempotencyMismatch();
    }
    const metadata = assertDaoIntentIntegrity(intent, kind);
    const summary = parsePublicObject(intent.summaryJson, "summaryJson");
    const persistedRequestDigest = kind === "DAO_CREATE" ? intent.workflowId : summary.requestDigest;
    if (persistedRequestDigest !== requestDigest) {
      throw idempotencyMismatch();
    }
    return toDaoIntentPublic(intent, metadata.providerDigest, summary, this.buildApprovalUrl(intent.approvalId));
  }

  private async persistIntent(input: {
    owner: string;
    walletId: string;
    chainId: ChainId;
    fromAddress: string;
    toAddress: string;
    kind: DaoOperationKind;
    idempotencyKey: string;
    workflowId?: string;
    payload: PublicJsonObject;
    summary: PublicJsonObject;
    snapshot: ReturnType<typeof createProviderSnapshot>;
    expiresAt: string;
    requestDigest: string;
  }): Promise<DaoIntentPublic> {
    try {
      const prepared = await this.dependencies.domainIntentService.prepare({
        ownerNyxUserId: input.owner,
        walletId: input.walletId,
        chainId: input.chainId,
        fromAddress: input.fromAddress,
        toAddress: input.toAddress,
        kind: input.kind,
        idempotencyKey: input.idempotencyKey,
        ...(input.workflowId === undefined ? {} : { workflowId: input.workflowId }),
        workflowStage: "TARGET",
        payload: input.payload,
        summary: input.summary,
        approvalEvidence: buildDaoApprovalEvidence(input.kind, input.payload, input.summary),
        providerSnapshot: input.snapshot,
        riskLevel: "HIGH",
        expiresAt: input.expiresAt,
        createdAt: this.now()
      });
      return toDaoIntentPublic(
        prepared.intent,
        input.snapshot.digest,
        input.summary,
        this.buildApprovalUrl(prepared.approval.id)
      );
    } catch (error) {
      if (error instanceof GatewayHttpError) {
        throw error;
      }
      const concurrent = await this.dependencies.txIntentRepository.findByIdempotencyKey(
        input.owner,
        input.idempotencyKey
      );
      if (concurrent !== undefined) {
        return this.assertReplay(concurrent, input.kind, input.requestDigest);
      }
      throw mapAtomicPersistenceError(error);
    }
  }

  private buildApprovalUrl(approvalId: string | null | undefined): string | undefined {
    if (approvalId === null || approvalId === undefined) {
      return undefined;
    }
    return buildSafeApprovalHistoryUrl(this.options.approvalBaseUrl, approvalId);
  }

  private now(): Date {
    return this.options.now?.() ?? new Date();
  }
}

type DistributiveOmit<Value, Keys extends PropertyKey> = Value extends unknown ? Omit<Value, Keys> : never;
type DaoProposalPolicyInput = DistributiveOmit<
  PrepareDaoProposalInput,
  "walletId" | "chainId" | "idempotencyKey"
>;

function stripOrganizationEnvelope(input: PrepareDaoOrganizationInput): DaoCreatePolicyInput {
  const { walletId: _walletId, idempotencyKey: _idempotencyKey, ...policyInput } = input;
  return policyInput;
}

export function buildDaoProposalPolicy(
  input: DaoProposalPolicyInput,
  policy: { now: Date; proposalTtlMs: number }
): NormalizedDaoProposal {
  if (!isObject(input) || !daoProposalEntrypoints.includes(input.entrypoint)) {
    throw new Error(`entrypoint must be one of ${daoProposalEntrypoints.join(", ")}`);
  }
  const expiry = normalizeExpiry(input.expiry, policy.now, policy.proposalTtlMs);
  const proposalBasicInfo = normalizeProposalBasicInfo(input.proposalBasicInfo, input.entrypoint, policy.now);
  if (input.entrypoint === "CreateTransferProposal") {
    assertExactKeys(input, [
      "amount",
      "entrypoint",
      "expiry",
      "memo",
      "proposalBasicInfo",
      "recipient",
      "symbol"
    ], "DAO proposal");
    const memo = input.memo === undefined ? undefined : normalizeUtf8Memo(input.memo);
    return {
      entrypoint: input.entrypoint,
      proposalBasicInfo,
      onChainProposalType: "GOVERNANCE",
      symbol: normalizeDaoTokenSymbol(input.symbol, "symbol"),
      amount: normalizeInt64(input.amount, "amount", false),
      recipient: normalizeBoundedText(input.recipient, "recipient", 160),
      ...(memo === undefined ? {} : { memo }),
      expiry
    };
  }
  if (input.entrypoint === "CreateProposal") {
    assertExactKeys(input, [
      "entrypoint",
      "expiry",
      "onChainProposalType",
      "proposalBasicInfo",
      "token",
      "transaction"
    ], "DAO proposal");
    if (input.onChainProposalType !== "GOVERNANCE" && input.onChainProposalType !== "ADVISORY") {
      throw new Error("onChainProposalType must be GOVERNANCE or ADVISORY");
    }
    const transaction = normalizeMetadataTransaction(input.transaction, proposalBasicInfo.daoId);
    return {
      entrypoint: input.entrypoint,
      proposalBasicInfo,
      onChainProposalType: input.onChainProposalType,
      proposalTypeValue: input.onChainProposalType === "GOVERNANCE" ? 1 : 2,
      transaction,
      token: normalizeAelfHash(input.token, "token"),
      expiry
    };
  }
  assertExactKeys(input, ["entrypoint", "expiry", "proposalBasicInfo", "vetoProposalId"], "DAO proposal");
  return {
    entrypoint: input.entrypoint,
    proposalBasicInfo,
    onChainProposalType: "VETO",
    vetoProposalId: normalizeAelfHash(input.vetoProposalId, "vetoProposalId"),
    expiry
  };
}

export function buildDaoVotePolicy(
  input: Omit<PrepareDaoVoteInput, "walletId" | "chainId" | "idempotencyKey">,
  policy: { now: Date; proposalTtlMs: number; maxVoteAmount: string }
): NormalizedDaoVote {
  const options: readonly DaoVoteOption[] = ["APPROVE", "REJECT", "ABSTAIN"];
  if (!options.includes(input.option)) {
    throw new Error(`option must be one of ${options.join(", ")}`);
  }
  const proposalId = normalizeAelfHash(input.proposalId, "proposalId");
  const votingItemId = normalizeAelfHash(input.votingItemId, "votingItemId");
  if (proposalId !== votingItemId) {
    throw new Error("proposalId and votingItemId must match");
  }
  const voteAmount = normalizeInt64(input.voteAmount, "voteAmount", false);
  const maxVoteAmount = normalizeInt64(policy.maxVoteAmount, "maxVoteAmount", false);
  if (BigInt(voteAmount) > BigInt(maxVoteAmount)) {
    throw new Error("voteAmount exceeds configured maximum");
  }
  const memo = input.memo === undefined ? undefined : normalizeHumanText(input.memo, "memo", 256);
  return {
    daoId: normalizeAelfHash(input.daoId, "daoId"),
    proposalId,
    votingItemId,
    option: input.option,
    voteOptionValue: input.option === "APPROVE" ? 0 : input.option === "REJECT" ? 1 : 2,
    voteAmount,
    votingToken: normalizeDaoTokenSymbol(input.votingToken, "votingToken"),
    ...(memo === undefined ? {} : { memo }),
    expiry: normalizeExpiry(input.expiry, policy.now, policy.proposalTtlMs)
  };
}

export function hashDaoTypedParams(params: PublicJsonObject): string {
  if (!isObject(params)) {
    throw new Error("DAO contract input must be an object");
  }
  return hashPublic(params as PublicJsonObject);
}

function stripProposalEnvelope(input: PrepareDaoProposalInput): DaoProposalPolicyInput {
  const { walletId: _walletId, chainId: _chainId, idempotencyKey: _idempotencyKey, ...policyInput } = input;
  return policyInput;
}

function normalizeProposalBasicInfo(
  value: DaoProposalBasicInfo,
  entrypoint: DaoProposalEntrypoint,
  now: Date
): DaoProposalBasicInfo {
  if (!isObject(value)) {
    throw new Error("proposalBasicInfo must be an object");
  }
  assertExactKeys(value, [
    "activeEndTime",
    "activeStartTime",
    "activeTimePeriod",
    "daoId",
    "forumUrl",
    "proposalDescription",
    "proposalTitle",
    "schemeAddress",
    "voteSchemeId"
  ], "proposalBasicInfo");
  const activeTimePeriod = normalizeInt64(value.activeTimePeriod, "activeTimePeriod", true);
  const activeStartTime = normalizeInt64(value.activeStartTime, "activeStartTime", true);
  const activeEndTime = normalizeInt64(value.activeEndTime, "activeEndTime", true);
  validateActivePeriod({ activeTimePeriod, activeStartTime, activeEndTime }, entrypoint, now);
  const forumUrl = normalizeForumUrl(value.forumUrl);
  return {
    daoId: normalizeAelfHash(value.daoId, "daoId"),
    proposalTitle: normalizeHumanText(value.proposalTitle, "proposalTitle", 256),
    proposalDescription: normalizeHumanText(value.proposalDescription, "proposalDescription", 256),
    ...(forumUrl === undefined ? {} : { forumUrl }),
    schemeAddress: normalizeBoundedText(value.schemeAddress, "schemeAddress", 160),
    voteSchemeId: normalizeAelfHash(value.voteSchemeId, "voteSchemeId"),
    activeTimePeriod,
    activeStartTime,
    activeEndTime
  };
}

function validateActivePeriod(
  input: { activeTimePeriod: string; activeStartTime: string; activeEndTime: string },
  _entrypoint: DaoProposalEntrypoint,
  now: Date
): void {
  const period = BigInt(input.activeTimePeriod);
  const start = BigInt(input.activeStartTime);
  const end = BigInt(input.activeEndTime);
  if (period > 0n) {
    if (start !== 0n || end !== 0n) {
      throw new Error("Duplicated active period params");
    }
    if (period < minimumActiveSeconds || period > maximumActiveSeconds) {
      throw new Error("activeTimePeriod must be between 3600 and 15552000 seconds");
    }
    return;
  }
  if (start < BigInt(Math.floor(now.getTime() / 1_000))) {
    throw new Error("activeStartTime must not be before current time");
  }
  if (end <= start) {
    throw new Error("activeEndTime must be after activeStartTime");
  }
  const duration = end - start;
  if (duration < minimumActiveSeconds) {
    throw new Error("explicit active window must be at least 3600 seconds");
  }
  if (duration > maximumActiveSeconds) {
    throw new Error("explicit active window must be no more than 15552000 seconds");
  }
}

function normalizeMetadataTransaction(value: DaoMetadataTransaction, expectedDaoId: string): DaoMetadataTransaction {
  if (!isObject(value)) {
    throw new Error("transaction must be an object");
  }
  assertExactKeys(value, ["contractMethodName", "kind", "params", "toAddress"], "transaction");
  if (value.kind !== "DAO_UPDATE_METADATA" || value.contractMethodName !== "UpdateMetadata") {
    throw new Error("Only the typed DAO UpdateMetadata transaction is supported");
  }
  if (!isObject(value.params)) {
    throw new Error("transaction.params must be an object");
  }
  assertExactKeys(value.params, ["daoId", "metadata"], "transaction.params");
  const daoId = normalizeAelfHash(value.params.daoId, "transaction.params.daoId");
  if (daoId !== expectedDaoId) {
    throw new Error("transaction.params.daoId must match proposalBasicInfo.daoId");
  }
  const metadata = normalizeMetadata(value.params.metadata as DaoMetadata);
  return {
    toAddress: normalizeBoundedText(value.toAddress, "transaction.toAddress", 160),
    contractMethodName: "UpdateMetadata",
    params: { daoId, metadata: { name: "", ...metadata } }
  };
}

function normalizeMetadata(value: DaoMetadata): DaoMetadata {
  if (!isObject(value)) {
    throw new Error("transaction.params.metadata must be an object");
  }
  assertExactKeys(value, ["description", "logoUrl", "socialMedia"], "transaction.params.metadata");
  if (!isObject(value.socialMedia)) {
    throw new Error("transaction.params.metadata.socialMedia must be an object");
  }
  const entries = Object.entries(value.socialMedia);
  if (entries.length > 20) {
    throw new Error("metadata socialMedia must contain no more than 20 entries");
  }
  const socialMedia: PublicJsonObject = {};
  for (const [name, url] of entries) {
    if (!/^[A-Za-z0-9._-]{1,16}$/u.test(name)) {
      throw new Error("metadata socialMedia name is invalid");
    }
    socialMedia[name] = normalizeHumanText(url, `metadata.socialMedia.${name}`, 64);
  }
  return {
    logoUrl: normalizeOptionalHumanText(value.logoUrl, "metadata.logoUrl", 256),
    description: normalizeOptionalHumanText(value.description, "metadata.description", 240),
    socialMedia
  };
}

function validateVoteContext(
  context: DaoVoteContext,
  expected: {
    chainId: ChainId;
    daoId: string;
    proposalId: string;
    votingItemId: string;
    address: string;
    voteAmount: string;
    votingToken: string;
    voteContract: string;
    expiry: string;
    now: Date;
  }
): NormalizedVoteContext {
  try {
    const address = normalizeAddress(context.address, expected.chainId, "context.address");
    const tokenContract = normalizeAddress(context.tokenContract, expected.chainId, "context.tokenContract");
    const acceptedSymbol = normalizeDaoTokenSymbol(context.acceptedSymbol, "context.acceptedSymbol");
    const votingStartAt = normalizeDateTime(context.votingStartAt, "context.votingStartAt");
    const votingEndAt = normalizeDateTime(context.votingEndAt, "context.votingEndAt");
    if (
      context.chainId !== expected.chainId ||
      normalizeAelfHash(context.daoId, "context.daoId") !== expected.daoId ||
      normalizeAelfHash(context.proposalId, "context.proposalId") !== expected.proposalId ||
      normalizeAelfHash(context.votingItemId, "context.votingItemId") !== expected.votingItemId ||
      address !== expected.address ||
      acceptedSymbol !== expected.votingToken ||
      !context.canVote ||
      !Number.isInteger(context.decimals) ||
      context.decimals < 0 ||
      context.decimals > 18 ||
      (context.voteMechanism !== "UNIQUE_VOTE" && context.voteMechanism !== "TOKEN_BALLOT") ||
      Date.parse(votingStartAt) > expected.now.getTime() ||
      Date.parse(votingEndAt) < expected.now.getTime() ||
      Date.parse(expected.expiry) > Date.parse(votingEndAt)
    ) {
      throw new Error("context identity or voting window mismatch");
    }

    const required = BigInt(expected.voteAmount);
    const balance = normalizeOptionalContextAmount(context.balance, "context.balance");
    const allowance = normalizeOptionalContextAmount(context.allowance, "context.allowance");
    const votingPower = normalizeOptionalContextAmount(context.votingPower, "context.votingPower");
    let allowanceSpender: string | undefined;
    if (context.voteMechanism === "UNIQUE_VOTE") {
      if (required !== 1n) {
        throw new Error("UNIQUE_VOTE amount must equal one");
      }
    } else {
      if (balance === undefined || BigInt(balance) < required) {
        throw new Error("TOKEN_BALLOT balance is insufficient");
      }
      if (!context.withoutLockToken) {
        if (allowance === undefined || BigInt(allowance) < required || context.allowanceSpender === undefined) {
          throw new Error("TOKEN_BALLOT allowance is insufficient");
        }
        allowanceSpender = normalizeAddress(context.allowanceSpender, expected.chainId, "context.allowanceSpender");
        if (allowanceSpender !== expected.voteContract) {
          throw new Error("TOKEN_BALLOT allowance spender mismatch");
        }
      }
      if (votingPower !== undefined && BigInt(votingPower) < required) {
        throw new Error("TOKEN_BALLOT voting power is insufficient");
      }
    }

    return {
      chainId: expected.chainId,
      daoId: expected.daoId,
      proposalId: expected.proposalId,
      votingItemId: expected.votingItemId,
      address,
      acceptedSymbol,
      tokenContract,
      decimals: context.decimals,
      votingStartAt,
      votingEndAt,
      voteMechanism: context.voteMechanism,
      withoutLockToken: context.withoutLockToken,
      canVote: true,
      hasVoted: context.hasVoted,
      ...(balance === undefined ? {} : { balance }),
      ...(allowance === undefined ? {} : { allowance }),
      ...(allowanceSpender === undefined ? {} : { allowanceSpender }),
      ...(votingPower === undefined ? {} : { votingPower })
    };
  } catch {
    throw voteContextUnavailable();
  }
}

function buildProposalSummary(input: {
  requestDigest: string;
  daoContract: string;
  proposalContract: string;
  contractInputDigest: string;
  bound: BoundProposal;
}): PublicJsonObject {
  const base = {
    action: "CREATE_DAO_PROPOSAL",
    requestDigest: input.requestDigest,
    entrypoint: input.bound.policy.entrypoint,
    onChainProposalType: input.bound.policy.onChainProposalType,
    daoContract: input.daoContract,
    proposalContract: input.proposalContract,
    proposalBasicInfo: input.bound.policy.proposalBasicInfo,
    contractInputDigest: input.contractInputDigest,
    executionTarget: input.bound.executionTarget,
    executionMethod: input.bound.executionMethod,
    expiry: input.bound.policy.expiry
  } satisfies PublicJsonObject;
  const policy = input.bound.policy;
  if (policy.entrypoint === "CreateTransferProposal") {
    return {
      ...base,
      treasuryContract: input.bound.executionTarget,
      recipient: policy.recipient,
      symbol: policy.symbol,
      amount: policy.amount,
      ...(policy.memo === undefined ? {} : { memo: policy.memo })
    };
  }
  if (policy.entrypoint === "CreateProposal") {
    return {
      ...base,
      proposalTypeValue: policy.proposalTypeValue,
      metadata: policy.transaction.params.metadata,
      token: policy.token
    };
  }
  return { ...base, vetoProposalId: policy.vetoProposalId };
}

function preparedProposalEvidence(prepared: DaoPreparedProposal): PublicJsonObject {
  return {
    chainId: prepared.chainId,
    fromAddress: prepared.fromAddress,
    proposalContract: prepared.proposalContract,
    entrypoint: prepared.entrypoint,
    methodName: prepared.methodName,
    typedRequestDigest: prepared.typedRequestDigest,
    contractInputDigest: prepared.contractInputDigest,
    packedInputDigest: prepared.packedInputDigest,
    executionTarget: prepared.executionTarget,
    executionMethod: prepared.executionMethod,
    ...(prepared.innerParamsDigest === undefined ? {} : { innerParamsDigest: prepared.innerParamsDigest }),
    ...(prepared.decodedTypedParamsDigest === undefined
      ? {}
      : { decodedTypedParamsDigest: prepared.decodedTypedParamsDigest })
  };
}

function buildDaoApprovalEvidence(
  operation: DaoOperationKind,
  payload: PublicJsonObject,
  summary: PublicJsonObject
): PublicJsonObject {
  if (operation === "DAO_CREATE") {
    return {
      workflowStage: "TARGET",
      creator: summary.creator,
      daoName: summary.daoName,
      governanceToken: summary.governanceToken,
      governanceMechanism: summary.governanceMechanism,
      voteMechanism: summary.voteMechanism,
      proposalTokenAmount: summary.proposalTokenAmount,
      voteTokenAmount: summary.voteTokenAmount,
      daoContract: summary.daoContract,
      descriptorHash: summary.descriptorHash,
      contractSetHash: summary.contractSetHash,
      expiry: summary.expiry
    };
  }
  if (operation === "DAO_PROPOSAL_CREATE") {
    return {
      daoId: `dao:${String(payload.daoId)}`,
      proposalType: payload.proposalType,
      target: payload.targetContract,
      method: payload.methodName,
      titleDigest: payload.titleDigest,
      descriptionDigest: payload.descriptionDigest,
      paramsDigest: summary.contractInputDigest,
      expiry: payload.expiry
    };
  }
  return {
    daoId: `dao:${String(payload.daoId)}`,
    proposalId: `proposal:${String(payload.proposalId)}`,
    votingItemId: `voting-item:${String(payload.votingItemId)}`,
    choice: payload.option,
    amount: payload.voteAmount,
    token: payload.votingToken,
    voteContract: payload.voteContract,
    expiry: payload.expiry
  };
}

function validateVoteSimulation(actual: DaoVoteSimulation, expected: DaoVoteSimulation): PublicJsonObject {
  try {
    const contractAddress = normalizeAddress(actual.contractAddress, expected.chainId, "simulation.contractAddress");
    const paramsDigest = normalizeSha256(actual.paramsDigest, "simulation.paramsDigest");
    if (
      actual.chainId !== expected.chainId ||
      contractAddress !== expected.contractAddress ||
      actual.methodName !== expected.methodName ||
      paramsDigest !== expected.paramsDigest
    ) {
      throw new Error("simulation mismatch");
    }
    return { chainId: actual.chainId, contractAddress, methodName: actual.methodName, paramsDigest };
  } catch {
    throw invalidProviderSimulation();
  }
}

function assertDaoIntentIntegrity(
  intent: TxIntent,
  expectedKind: DaoOperationKind
): { providerDigest: string; expiresAt: string } {
  if (
    intent.domainKind !== expectedKind ||
    intent.workflowStage !== "TARGET" ||
    intent.domainPayloadJson === undefined ||
    intent.domainPayloadJson === null ||
    intent.providerSnapshotJson === undefined ||
    intent.providerSnapshotJson === null ||
    intent.summaryJson === undefined ||
    intent.summaryJson === null
  ) {
    throw daoIntegrityError("Persisted DAO intent metadata is incomplete");
  }
  try {
    assertPersistedDomainIntentMetadata({
      domainKind: expectedKind,
      chainId: intent.chainId,
      workflowId: intent.workflowId ?? null,
      workflowStage: intent.workflowStage,
      domainPayloadJson: intent.domainPayloadJson,
      providerSnapshotJson: intent.providerSnapshotJson,
      summaryJson: intent.summaryJson,
      payloadHash: intent.payloadHash
    });
    const snapshot = parsePublicObject(intent.providerSnapshotJson, "providerSnapshotJson");
    const payload = parsePublicObject(intent.domainPayloadJson, "domainPayloadJson");
    const summary = parsePublicObject(intent.summaryJson, "summaryJson");
    const expiresAt = normalizeDateTime(intent.expiresAt, "intent.expiresAt");
    const expiryFields = expectedKind === "DAO_CREATE"
      ? [snapshot.expiresAt, summary.expiry]
      : [snapshot.expiresAt, payload.expiry, summary.expiry];
    const boundExpiries = expiryFields.map((value) =>
      normalizeDateTime(value, "bound expiry")
    );
    if (boundExpiries.some((value) => value !== expiresAt)) {
      throw new Error("DAO intent expiry fields are not identical");
    }
    if (
      expectedKind === "DAO_CREATE" &&
      (normalizeSha256(intent.workflowId, "intent.workflowId") !== intent.workflowId ||
        payload.contract !== intent.toAddress ||
        summary.creator !== intent.fromAddress ||
        summary.daoContract !== intent.toAddress ||
        normalizeSha256(summary.descriptorHash, "summary.descriptorHash") !== summary.descriptorHash ||
        normalizeSha256(summary.contractSetHash, "summary.contractSetHash") !== summary.contractSetHash)
    ) {
      throw new Error("DAO create identity binding is invalid");
    }
    return {
      providerDigest: normalizeSha256(snapshot.digest, "providerSnapshot.digest"),
      expiresAt
    };
  } catch (error) {
    if (error instanceof GatewayHttpError) {
      throw error;
    }
    throw daoIntegrityError("Persisted DAO intent failed integrity validation");
  }
}

function toDaoIntentPublic(
  intent: TxIntent,
  providerDigest: string,
  summary: PublicJsonObject,
  approvalUrl: string | undefined
): DaoIntentPublic {
  const operation = intent.operation as DaoOperationKind;
  const result: DaoIntentPublic = {
    prepareId: intent.id,
    status: intent.status,
    operation,
    chainId: intent.chainId,
    from: intent.fromAddress,
    to: intent.toAddress ?? "",
    riskLevel: intent.riskLevel,
    approvalRequired: intent.status === "PENDING_APPROVAL",
    expiresAt: intent.expiresAt,
    preview: {
      operation,
      chainId: intent.chainId,
      stage: "TARGET",
      summary,
      payloadHash: intent.payloadHash,
      providerDigest,
      riskLevel: intent.riskLevel,
      expiresAt: intent.expiresAt
    }
  };
  if (intent.approvalId !== null && intent.approvalId !== undefined) {
    result.approvalId = intent.approvalId;
  }
  if (approvalUrl !== undefined) {
    result.approvalUrl = approvalUrl;
  }
  return result;
}

function walletAddressForChain(wallet: WalletProfile, chainId: ChainId): string {
  return normalizeAddress(
    chainId === "AELF" ? wallet.aelfAddress ?? wallet.baseAddress : wallet.tdvvAddress ?? wallet.baseAddress,
    chainId,
    "walletAddress"
  );
}

function normalizeAddress(value: string, chainId: ChainId, field: string): string {
  try {
    return resolveAelfAddressForChain(value, chainId).address;
  } catch {
    throw new GatewayHttpError(`${field} is not a valid address for ${chainId}`, {
      code: "INVALID_DAO_OPERATION",
      statusCode: 400,
      retriable: false
    });
  }
}

function normalizeExpiry(value: string, now: Date, ttlMs: number): string {
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) {
    throw new Error("expiry must be an ISO date-time");
  }
  if (parsed <= now.getTime()) {
    throw new Error("expiry must be in the future");
  }
  if (!Number.isSafeInteger(ttlMs) || ttlMs <= 0 || parsed > now.getTime() + ttlMs) {
    throw new Error("expiry exceeds configured proposal TTL");
  }
  return new Date(parsed).toISOString();
}

function normalizeDateTime(value: unknown, field: string): string {
  if (typeof value !== "string") {
    throw new Error(`${field} must be an ISO date-time`);
  }
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) {
    throw new Error(`${field} must be an ISO date-time`);
  }
  return new Date(parsed).toISOString();
}

function normalizeInt64(value: unknown, field: string, allowZero: boolean): string {
  if (typeof value !== "string" || !/^(?:0|[1-9][0-9]*)$/u.test(value)) {
    throw new Error(`${field} must be an unsigned integer`);
  }
  if (!allowZero && value === "0") {
    throw new Error(`${field} must be greater than zero`);
  }
  if (BigInt(value) > signedInt64Max) {
    throw new Error(`${field} exceeds signed int64`);
  }
  return value;
}

function normalizeOptionalContextAmount(value: unknown, field: string): string | undefined {
  return value === undefined ? undefined : normalizeInt64(value, field, true);
}

function normalizeAelfHash(value: unknown, field: string): string {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/iu.test(value)) {
    throw new Error(`${field} must be an AElf hash`);
  }
  return value.toLowerCase();
}

function normalizeDaoTokenSymbol(value: unknown, field: string): string {
  if (typeof value !== "string") {
    throw new Error(`${field} is invalid`);
  }
  const normalized = value.trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9]{0,15}$/u.test(normalized)) {
    throw new Error(`${field} is invalid`);
  }
  return normalized;
}

function normalizeBoundedText(value: unknown, field: string, maxLength: number): string {
  if (typeof value !== "string" || value.trim().length === 0 || value.length > maxLength) {
    throw new Error(`${field} must be non-empty text no longer than ${maxLength} characters`);
  }
  return value.trim();
}

function normalizeHumanText(value: unknown, field: string, maxLength: number): string {
  const normalized = normalizeBoundedText(value, field, maxLength);
  assertNoSecretText(normalized, field);
  return normalized;
}

function normalizeOptionalHumanText(value: unknown, field: string, maxLength: number): string {
  if (typeof value !== "string" || value.length > maxLength) {
    throw new Error(`${field} must be text no longer than ${maxLength} characters`);
  }
  const normalized = value.trim();
  if (normalized.length > 0) {
    assertNoSecretText(normalized, field);
  }
  return normalized;
}

function normalizeUtf8Memo(value: unknown): string {
  if (typeof value !== "string") {
    throw new Error("memo must be text no longer than 64 UTF-8 bytes");
  }
  const normalized = value.trim();
  if (normalized.length === 0 || Buffer.byteLength(normalized, "utf8") > 64) {
    throw new Error("memo must be no longer than 64 UTF-8 bytes");
  }
  assertNoSecretText(normalized, "memo");
  return normalized;
}

function normalizeForumUrl(value: unknown): string | undefined {
  if (value === undefined || value === "") {
    return undefined;
  }
  const normalized = normalizeHumanText(value, "forumUrl", 256);
  let url: URL;
  try {
    url = new URL(normalized);
  } catch {
    throw new Error("forumUrl must be an absolute HTTP(S) URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("forumUrl must be an absolute HTTP(S) URL");
  }
  return normalized;
}

function assertNoSecretText(value: string, field: string): void {
  if (findSecretMaterial(value).length > 0) {
    throw new Error(`${field} must not contain secret-looking material`);
  }
}

function normalizeSha256(value: unknown, field: string): string {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/iu.test(value)) {
    throw new Error(`${field} must be a SHA-256 hex digest`);
  }
  return value.toLowerCase();
}

function proposalExecutionMethod(
  entrypoint: DaoProposalEntrypoint
): "Transfer" | "UpdateMetadata" | "VetoProposal" {
  if (entrypoint === "CreateTransferProposal") {
    return "Transfer";
  }
  if (entrypoint === "CreateProposal") {
    return "UpdateMetadata";
  }
  return "VetoProposal";
}

function decodeCanonicalBase64(value: unknown, field: string): Uint8Array {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(value)
  ) {
    throw new Error(`${field} must be non-empty canonical base64`);
  }
  const decoded = Buffer.from(value, "base64");
  if (decoded.byteLength === 0 || decoded.toString("base64") !== value) {
    throw new Error(`${field} must be non-empty canonical base64`);
  }
  return decoded;
}

function hashBytes(value: Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}

function requirePublicObject(value: unknown, field: string): PublicJsonObject {
  if (!isObject(value)) {
    throw new Error(`${field} must be an object`);
  }
  return value as PublicJsonObject;
}

function assertCanonicalPublicEquality(actual: unknown, expected: PublicJsonObject, label: string): void {
  if (!isObject(actual) || canonicalizePublicJson(actual as PublicJsonObject) !== canonicalizePublicJson(expected)) {
    throw new Error(`${label} does not match the approved typed request`);
  }
}

function assertAbsentInnerPreparation(prepared: DaoPreparedProposal): void {
  if (
    prepared.innerParamsBase64 !== undefined ||
    prepared.innerParamsDigest !== undefined ||
    prepared.decodedTypedParamsDigest !== undefined
  ) {
    throw new Error("Inner params evidence is only valid for CreateProposal");
  }
}

function assertExactKeys(value: object, allowed: readonly string[], label: string): void {
  const allowedSet = new Set(allowed);
  const unexpected = Object.keys(value).find((key) => !allowedSet.has(key));
  if (unexpected !== undefined) {
    throw new Error(`Unexpected ${label} field: ${unexpected}`);
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parsePublicObject(json: string | null | undefined, field: string): PublicJsonObject {
  try {
    const parsed: unknown = JSON.parse(json ?? "");
    if (!isObject(parsed)) {
      throw new Error("not object");
    }
    return parsed as PublicJsonObject;
  } catch {
    throw daoIntegrityError(`Persisted ${field} is invalid`);
  }
}

function hashPublic(value: PublicJsonObject): string {
  return createHash("sha256").update(canonicalizePublicJson(value)).digest("hex");
}

function hashText(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function governanceTokenEvidence(fixture: GovernanceTokenFixture): PublicJsonObject {
  return {
    confirmed: fixture.confirmed,
    chainId: fixture.chainId,
    symbol: fixture.symbol,
    decimals: fixture.decimals,
    owner: fixture.owner,
    issuer: fixture.issuer,
    balanceRaw: fixture.balanceRaw,
    tokenContract: fixture.tokenContract,
    observedAt: fixture.observedAt
  };
}

function validatePreparedCreate(
  prepared: DaoPreparedCreate,
  expected: {
    policy: NormalizedDaoCreatePolicy;
    creator: string;
    contracts: DaoContractSet;
  }
): void {
  try {
    const packedInput = decodeCanonicalBase64(prepared.packedInputBase64, "prepared.packedInputBase64");
    const projection = prepared.policyProjection;
    if (
      findSecretMaterial(canonicalizePublicJson(prepared.contractInput)).length > 0 ||
      prepared.chainId !== "tDVV" ||
      prepared.contractAddress !== expected.contracts.dao ||
      prepared.methodName !== "CreateDAO" ||
      normalizeSha256(prepared.descriptorHash, "prepared.descriptorHash") !== expected.policy.descriptorHash ||
      normalizeSha256(prepared.contractSetHash, "prepared.contractSetHash") !== hashDaoContractSet(expected.contracts) ||
      normalizeSha256(prepared.typedRequestDigest, "prepared.typedRequestDigest") !== hashPublic(prepared.contractInput) ||
      normalizeSha256(prepared.packedInputDigest, "prepared.packedInputDigest") !== hashBytes(packedInput) ||
      projection.creator !== expected.creator ||
      projection.governanceMechanism !== "REFERENDUM" ||
      projection.voteMechanism !== "TOKEN_BALLOT" ||
      projection.proposalTokenAmount !== expected.policy.thresholdPolicy.proposalTokenAmount ||
      projection.voteTokenAmount !== expected.policy.thresholdPolicy.voteTokenAmount
    ) {
      throw new Error("Prepared DAO create binding does not match reviewed policy");
    }
  } catch (error) {
    if (error instanceof GatewayHttpError) {
      throw error;
    }
    throw invalidProviderCreatePreparation();
  }
}

function requiredSummaryText(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length === 0 || value.length > 512) {
    throw daoIntegrityError(`Persisted DAO create ${field} is invalid`);
  }
  return value;
}

async function mapDaoBoundary<Result>(operation: () => Promise<Result>): Promise<Result> {
  try {
    return await operation();
  } catch (error) {
    const code = error instanceof Error && "code" in error ? String(error.code) : "";
    if (code === "DAO_DESCRIPTOR_DRIFT") {
      throw new GatewayHttpError("DAO descriptor changed after review", {
        code,
        statusCode: 409,
        retriable: false
      });
    }
    if (code === "DAO_DESCRIPTOR_UNAVAILABLE") {
      throw new GatewayHttpError("Current DAO descriptor is unavailable", {
        code,
        statusCode: 503,
        retriable: true
      });
    }
    if (code === "DAO_READ_TIMEOUT") {
      throw new GatewayHttpError("DAO public-node read exceeded its bounded deadline", {
        code,
        statusCode: 504,
        retriable: true
      });
    }
    if (code === "DAO_FIXTURE_UNCONFIRMED" || code === "DAO_FIXTURE_DRIFT") {
      throw new GatewayHttpError("DAO fixture state is not confirmed or does not match", {
        code,
        statusCode: 409,
        retriable: code === "DAO_FIXTURE_UNCONFIRMED"
      });
    }
    throw invalidProviderCreatePreparation();
  }
}

function mapPolicyError<Result>(operation: () => Result): Result {
  try {
    return operation();
  } catch (error) {
    if (error instanceof GatewayHttpError) {
      throw error;
    }
    throw new GatewayHttpError(error instanceof Error ? error.message : "DAO policy rejected the request", {
      code: "DAO_POLICY_DENIED",
      statusCode: 400,
      retriable: false
    });
  }
}

function idempotencyMismatch(): GatewayHttpError {
  return new GatewayHttpError("Idempotency key is bound to a different payload", {
    code: "IDEMPOTENCY_PAYLOAD_MISMATCH",
    statusCode: 409,
    retriable: false
  });
}

function voteContextUnavailable(): GatewayHttpError {
  return new GatewayHttpError("DAO vote context is not exact, current, owner-bound, or sufficient", {
    code: "DAO_VOTE_CONTEXT_UNAVAILABLE",
    statusCode: 409,
    retriable: false
  });
}

function governedDaoOperationDenied(message: string): GatewayHttpError {
  return new GatewayHttpError(message, {
    code: "DAO_FIXTURE_POLICY_DENIED",
    statusCode: 409,
    retriable: false
  });
}

function governedFixtureNotReady(): GatewayHttpError {
  return new GatewayHttpError("Governed DAO fixture capability is not ready", {
    code: "DAO_WRITE_NOT_READY",
    statusCode: 503,
    retriable: false
  });
}

function invalidProviderSimulation(): GatewayHttpError {
  return new GatewayHttpError("TomorrowDAO simulation does not match the prepared operation", {
    code: "DOMAIN_PROVIDER_INVALID_RESPONSE",
    statusCode: 502,
    retriable: false
  });
}

function invalidProviderPreparation(): GatewayHttpError {
  return new GatewayHttpError("TomorrowDAO proposal preparation is not ABI-exact or identity-bound", {
    code: "DOMAIN_PROVIDER_INVALID_RESPONSE",
    statusCode: 502,
    retriable: false
  });
}

function invalidProviderCreatePreparation(): GatewayHttpError {
  return new GatewayHttpError("TomorrowDAO create preparation is not descriptor-exact or identity-bound", {
    code: "DOMAIN_PROVIDER_INVALID_RESPONSE",
    statusCode: 502,
    retriable: false
  });
}

function daoIntegrityError(message: string): GatewayHttpError {
  return new GatewayHttpError(message, {
    code: "DAO_INTENT_INTEGRITY_ERROR",
    statusCode: 409,
    retriable: false
  });
}
