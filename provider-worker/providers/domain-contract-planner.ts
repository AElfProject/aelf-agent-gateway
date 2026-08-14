import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import type {
  AllDomainWorkerDispatchOperation,
  DomainPlanningRequest,
  PrepareDispatchRequest,
  TokenWorkerDispatchOperation
} from "../../src/adapters/provider-worker-contract.js";
import {
  allDomainWorkerDispatchOperationValues,
  tokenWorkerDispatchOperationValues
} from "../../src/adapters/provider-worker-contract.js";
import {
  allDomainIntentKinds,
  assertPersistedDomainIntentMetadata,
  canonicalizePublicJson,
  parseProviderSnapshot,
  type AllDomainIntentMetadata,
  type AllDomainIntentKind,
  type DomainWorkflowStage,
  type ProviderSnapshot,
  type PublicJsonObject
} from "../../src/domain/domain-intent.js";
import { WorkerRpcError } from "../rpc.js";

export interface DomainContractOperation {
  readonly contractAddress: string;
  readonly methodName: string;
  readonly params: Readonly<Record<string, unknown>>;
}

interface ImmutableDomainDispatchPayload {
  domainKind: AllDomainIntentKind;
  chainId: "AELF" | "tDVV";
  workflowId: string | null;
  workflowStage: DomainWorkflowStage;
  domainPayload: PublicJsonObject;
  providerSnapshot: ProviderSnapshot;
  summary: PublicJsonObject;
}

interface PlannerProtobufType {
  encode(message: unknown): { finish(): Uint8Array };
  decode(bytes: Uint8Array): unknown;
}

interface PlannerAelfSdk {
  pbjs: {
    Root: {
      fromJSON(schema: unknown): { lookupType(name: string): PlannerProtobufType };
    };
  };
  utils: {
    base58: {
      decode(value: string): Uint8Array;
      encode(value: Uint8Array): string;
    };
  };
}

interface DaoPlannerProtobufTypes {
  updateMetadataInput: PlannerProtobufType;
  createProposalInput: PlannerProtobufType;
}

interface DaoProposalBinding {
  daoId: unknown;
  proposalContract: string;
  targetContract: string;
  executionMethod: unknown;
  titleDigest: unknown;
  descriptionDigest: unknown;
  expiry: unknown;
  observedAt: string;
  snapshotExpiresAt: string;
}

const daoProposalMethods = [
  "CreateTransferProposal",
  "CreateProposal",
  "CreateVetoProposal"
] as const;
const signedInt64Maximum = 9_223_372_036_854_775_807n;
const minimumDaoActiveSeconds = 3_600n;
const maximumDaoActiveSeconds = 15_552_000n;
let daoPlannerProtobufTypes: DaoPlannerProtobufTypes | undefined;
let tokenIssueInputType: PlannerProtobufType | undefined;

export function planDomainContractOperation(
  request: PrepareDispatchRequest | DomainPlanningRequest
): DomainContractOperation {
  if (!isDomainOperation(request.operation)) {
    throw new WorkerRpcError("METHOD_NOT_SUPPORTED", false);
  }
  try {
    const immutable = parseImmutablePayload(request);
    const planned = planExactOperation(immutable);
    return deepFreeze(clonePublic(planned));
  } catch (error) {
    if (error instanceof WorkerRpcError) {
      throw error;
    }
    throw new WorkerRpcError("DISPATCH_INTEGRITY_ERROR", false);
  }
}

export function isDomainOperation(value: string): value is AllDomainWorkerDispatchOperation {
  return allDomainWorkerDispatchOperationValues.some((operation) => operation === value);
}

function planFixtureExactOperation(
  input: ImmutableDomainDispatchPayload
): DomainContractOperation {
  if (input.domainKind === "DAO_CREATE") {
    return planDaoCreateFixture(input);
  }
  return planNftSeedPaymentApproveFixture(input);
}

function planDaoCreateFixture(
  input: ImmutableDomainDispatchPayload
): DomainContractOperation {
  assertFixtureContext(input, "tDVV", "TARGET");
  const payload = input.domainPayload;
  assertExactKeys(payload, [
    "contract",
    "method",
    "contractInput",
    "typedRequestDigest",
    "packedInputDigest"
  ]);
  const contracts = input.providerSnapshot.contracts;
  assertExactContractKeys(contracts, ["dao"]);
  const daoContract = requireText(contracts.dao);
  requireEqual(payload.contract, daoContract);
  requireEqual(payload.method, "CreateDAO");
  const params = requireNonEmptyPublicObject(payload.contractInput, "DAO CreateDAO input");
  const typedRequestDigest = requireHash(
    payload.typedRequestDigest,
    "DAO typed request digest"
  );
  requireEqual(typedRequestDigest, hashPublic(params));
  const packedInputDigest = requireHash(payload.packedInputDigest, "DAO packed input digest");
  assertFixtureSimulation(input.providerSnapshot.simulation, {
    chainId: "tDVV",
    contractAddress: daoContract,
    methodName: "CreateDAO",
    params,
    extraDigests: { typedRequestDigest, packedInputDigest }
  });
  return operation(daoContract, "CreateDAO", params);
}

function planNftSeedPaymentApproveFixture(
  input: ImmutableDomainDispatchPayload
): DomainContractOperation {
  const payload = input.domainPayload;
  assertFixtureContext(input, "AELF", "PREREQUISITE");
  requireEqual(payload.assetType, "NFT_COLLECTION");
  requireEqual(payload.providerTokenType, "NFT");
  const contracts = input.providerSnapshot.contracts;
  assertExactContractKeys(contracts, ["multiToken", "symbolRegister"]);
  const quote = assertFixtureNftQuote(input.providerSnapshot.quote, input.providerSnapshot);

  assertExactKeys(payload, [
    "assetType",
    "providerTokenType",
    "contract",
    "method",
    "symbol",
    "spender",
    "amountRaw",
    "maxAmountRaw",
    "contractInput"
  ]);
  const multiToken = requireText(contracts.multiToken);
  const symbolRegister = requireText(contracts.symbolRegister);
  requireEqual(payload.contract, multiToken);
  requireEqual(payload.method, "Approve");
  requireEqual(payload.symbol, "ELF");
  requireEqual(payload.spender, symbolRegister);
  const amountRaw = requirePositiveInt64(payload.amountRaw, "NFT payment amount");
  const maxAmountRaw = requirePositiveInt64(payload.maxAmountRaw, "NFT payment allowance cap");
  if (amountRaw !== maxAmountRaw) {
    throw new Error("NFT payment allowance must equal its reviewed cap");
  }
  requireEqual(payload.amountRaw, quote.priceRaw);
  const params = requirePublicObject(payload.contractInput, "NFT payment Approve input");
  assertExactKeys(params, ["symbol", "spender", "amount"]);
  requireEqual(params.symbol, "ELF");
  requireEqual(params.spender, symbolRegister);
  requireEqual(params.amount, payload.amountRaw);
  assertFixtureSimulation(input.providerSnapshot.simulation, {
    chainId: "AELF",
    contractAddress: multiToken,
    methodName: "Approve",
    params
  });
  return operation(multiToken, "Approve", params);
}

function assertFixtureContext(
  input: ImmutableDomainDispatchPayload,
  chainId: "AELF" | "tDVV",
  workflowStage: "PREREQUISITE" | "TARGET"
): void {
  requireEqual(input.chainId, chainId);
  requireEqual(input.workflowStage, workflowStage);
}

function assertFixtureNftQuote(
  value: PublicJsonObject | undefined,
  snapshot: ProviderSnapshot
): PublicJsonObject {
  const quote = requirePublicObject(value, "Fixture NFT quote");
  assertExactKeys(quote, [
    "assetType",
    "providerTokenType",
    "symbol",
    "available",
    "priceSymbol",
    "priceRaw",
    "quotedAt",
    "expiresAt",
    "contractSetHash"
  ]);
  requireEqual(quote.assetType, "NFT_COLLECTION");
  requireEqual(quote.providerTokenType, "NFT");
  requireBoundedText(quote.symbol, 64, "NFT quote symbol");
  requireEqual(quote.available, true);
  requireEqual(quote.priceSymbol, "ELF");
  requirePositiveInt64(quote.priceRaw, "NFT quote price");
  requireEqual(quote.quotedAt, snapshot.observedAt);
  requireEqual(quote.expiresAt, snapshot.expiresAt);
  requireHash(quote.contractSetHash, "NFT quote contract set hash");
  return quote;
}

function assertFixtureSimulation(
  value: PublicJsonObject | undefined,
  expected: {
    chainId: "AELF" | "tDVV";
    contractAddress: string;
    methodName: "CreateDAO" | "Approve" | "Buy";
    params: PublicJsonObject;
    extraDigests?: Readonly<Record<string, string>>;
  }
): void {
  const simulation = requirePublicObject(value, "Fixture simulation");
  const digestKeys = Object.keys(expected.extraDigests ?? {});
  assertExactKeys(simulation, [
    "chainId",
    "contractAddress",
    "methodName",
    "paramsDigest",
    ...digestKeys
  ]);
  requireEqual(simulation.chainId, expected.chainId);
  requireEqual(simulation.contractAddress, expected.contractAddress);
  requireEqual(simulation.methodName, expected.methodName);
  requireEqual(simulation.paramsDigest, hashPublic(expected.params));
  for (const [field, digest] of Object.entries(expected.extraDigests ?? {})) {
    requireEqual(simulation[field], digest);
  }
}

function parseImmutablePayload(
  request: PrepareDispatchRequest | DomainPlanningRequest
): ImmutableDomainDispatchPayload {
  const record = requireRecord(request.immutablePayload, "immutable domain dispatch payload");
  assertExactKeys(record, [
    "domainKind",
    "chainId",
    "workflowId",
    "workflowStage",
    "domainPayload",
    "providerSnapshot",
    "summary"
  ]);
  const workflowId = record.workflowId;
  const workflowStage = record.workflowStage;
  if (
    !isAllDomainIntentKind(record.domainKind) ||
    record.domainKind !== request.operation ||
    record.chainId !== request.chainId ||
    (workflowId !== null && !isBoundedText(workflowId, 128)) ||
    (workflowStage !== "PREREQUISITE" && workflowStage !== "TARGET")
  ) {
    throw new Error("Domain dispatch identity mismatch");
  }
  const domainPayload = requirePublicObject(record.domainPayload, "domainPayload");
  const summary = requirePublicObject(record.summary, "summary");
  const providerSnapshot = parseProviderSnapshot(record.providerSnapshot);
  const metadata: AllDomainIntentMetadata = {
    domainKind: record.domainKind,
    chainId: request.chainId,
    workflowId,
    workflowStage,
    domainPayloadJson: canonicalizePublicJson(domainPayload),
    providerSnapshotJson: canonicalizePublicJson(providerSnapshot),
    summaryJson: canonicalizePublicJson(summary),
    payloadHash: request.payloadHash
  };
  const validated = assertPersistedDomainIntentMetadata(metadata);

  return {
    domainKind: validated.domainKind,
    chainId: validated.chainId,
    workflowId: validated.workflowId,
    workflowStage: validated.workflowStage,
    domainPayload,
    providerSnapshot,
    summary
  };
}

function isAllDomainIntentKind(value: unknown): value is AllDomainIntentKind {
  return (
    typeof value === "string" &&
    allDomainIntentKinds.some((kind) => kind === value)
  );
}

function planExactOperation(input: ImmutableDomainDispatchPayload): DomainContractOperation {
  const contracts = input.providerSnapshot.contracts;
  if (
    input.domainKind === "DAO_CREATE" ||
    input.domainKind === "NFT_SEED_PAYMENT_APPROVE"
  ) {
    return planFixtureExactOperation(input);
  }
  if (input.domainKind === "AWAKEN_SWAP_APPROVE") {
    assertAwakenContracts(contracts);
    requireEqual(input.domainPayload.tokenContract, contracts.token);
    requireEqual(input.domainPayload.spender, contracts.swapHook);
    requireEqual(input.domainPayload.contractMethod, "Approve");
    return operation(
      requireText(input.domainPayload.tokenContract),
      "Approve",
      input.domainPayload.contractInput
    );
  }
  if (input.domainKind === "AWAKEN_SWAP") {
    assertAwakenContracts(contracts, input.domainPayload.route);
    requireEqual(input.domainPayload.tokenContract, contracts.token);
    requireEqual(input.domainPayload.swapContract, contracts.swapHook);
    requireEqual(input.domainPayload.contractMethod, "SwapExactTokensForTokens");
    return operation(
      requireText(input.domainPayload.swapContract),
      "SwapExactTokensForTokens",
      input.domainPayload.contractInput
    );
  }
  if (input.domainKind === "DAO_PROPOSAL_CREATE") {
    assertExactContractKeys(contracts, ["dao", "proposal", "target", "vote"]);
    const proposalContract = requireText(contracts.proposal);
    const targetContract = requireText(contracts.target);
    requireEqual(input.domainPayload.proposalContract, proposalContract);
    requireEqual(input.domainPayload.targetContract, targetContract);
    const method = input.domainPayload.proposalType;
    if (!daoProposalMethods.includes(method as (typeof daoProposalMethods)[number])) {
      throw new Error("Unsupported DAO proposal method");
    }
    const binding: DaoProposalBinding = {
      daoId: input.domainPayload.daoId,
      proposalContract,
      targetContract,
      executionMethod: input.domainPayload.methodName,
      titleDigest: input.domainPayload.titleDigest,
      descriptionDigest: input.domainPayload.descriptionDigest,
      expiry: input.domainPayload.expiry,
      observedAt: input.providerSnapshot.observedAt,
      snapshotExpiresAt: input.providerSnapshot.expiresAt
    };
    const proposalMethod = method as (typeof daoProposalMethods)[number];
    const params = assertDaoProposalParams(proposalMethod, input.domainPayload.params, binding);
    assertDaoProposalSimulation(input.providerSnapshot.simulation, {
      chainId: input.chainId,
      proposalContract,
      targetContract,
      method,
      executionMethod: input.domainPayload.methodName,
      params
    });
    if (proposalMethod === "CreateProposal") {
      assertTrustedCreateProposalEvidence(
        params,
        requirePublicObject(input.providerSnapshot.simulation, "DAO proposal simulation"),
        binding
      );
    }
    return operation(proposalContract, method as string, params);
  }
  if (input.domainKind === "DAO_VOTE") {
    assertExactContractKeys(contracts, ["dao", "proposal", "token", "vote"]);
    const voteContract = requireText(contracts.vote);
    requireEqual(input.domainPayload.voteContract, voteContract);
    const params: PublicJsonObject = {
      votingItemId: requireText(input.domainPayload.votingItemId),
      voteOption: voteOption(input.domainPayload.option),
      voteAmount: requireText(input.domainPayload.voteAmount),
      ...(input.domainPayload.memo === undefined
        ? {}
        : { memo: requireText(input.domainPayload.memo) })
    };
    assertDaoVoteSimulation(input.providerSnapshot.simulation, input.chainId, voteContract, params);
    return operation(voteContract, "Vote", params);
  }

  if (isTokenOperation(input.domainKind)) {
    return planTokenExactCall(input, input.domainKind);
  }

  assertExactContractKeys(contracts, ["collection", "market", "multiToken"]);
  const collectionContract = requireText(contracts.collection);
  const multiTokenContract = requireText(contracts.multiToken);
  if (input.domainKind === "NFT_COLLECTION_CREATE_APPROVE") {
    requireEqual(input.chainId, "AELF");
    requireEqual(input.domainPayload.tokenContract, multiTokenContract);
    requireEqual(input.domainPayload.spender, collectionContract);
    const params = {
      symbol: input.domainPayload.symbol,
      spender: input.domainPayload.spender,
      amount: input.domainPayload.amount
    };
    assertNftPreparationSimulation(input.providerSnapshot.simulation, {
      contract: multiTokenContract,
      method: "Approve",
      params
    });
    return operation(multiTokenContract, "Approve", params);
  }
  if (input.domainKind === "NFT_COLLECTION_CREATE") {
    requireEqual(input.chainId, "AELF");
    requireEqual(input.domainPayload.tokenAdapterContract, collectionContract);
    const params = readCreateInput(input.domainPayload);
    assertNftPreparationSimulation(input.providerSnapshot.simulation, {
      contract: collectionContract,
      method: "CreateToken",
      params
    });
    return operation(collectionContract, "CreateToken", params);
  }
  if (input.domainKind === "NFT_ITEM_CREATE") {
    requireEqual(input.domainPayload.nftContract, multiTokenContract);
    const params = readCreateInput(input.domainPayload);
    assertNftPreparationSimulation(input.providerSnapshot.simulation, {
      contract: multiTokenContract,
      method: "Create",
      params
    });
    return operation(multiTokenContract, "Create", params);
  }

  return planNftExactCall(input.domainKind, input.domainPayload, input.providerSnapshot, contracts);
}

function planTokenExactCall(
  input: ImmutableDomainDispatchPayload,
  operationKind: TokenWorkerDispatchOperation
): DomainContractOperation {
  const payload = input.domainPayload;
  const contracts = input.providerSnapshot.contracts;
  requireBoundedText(input.workflowId, 128, "Token workflowId");
  assertTokenSnapshotCurrent(input.providerSnapshot);

  if (
    operationKind === "TOKEN_SEED_PURCHASE" &&
    isNftSeedPurchaseVariant(payload)
  ) {
    return planNftSeedPurchase(input);
  }

  if (operationKind === "TOKEN_ISSUE") {
    assertTokenContext(input, "tDVV", "TARGET");
    assertExactContractKeys(contracts, ["multiToken", "proxyAccount"]);
    requireEqual(payload.contract, contracts.proxyAccount);
    requireEqual(payload.method, "ForwardCall");
    const persistedInput = requirePublicObject(payload.contractInput, "Token ForwardCall input");
    const confirmedCreate = requirePublicObject(
      payload.confirmedCreate,
      "Token confirmed create evidence"
    );
    requireEqual(persistedInput.proxyAccountHash, confirmedCreate.proxyAccountHash);
    requireEqual(persistedInput.contractAddress, contracts.multiToken);
    requireEqual(persistedInput.methodName, "Issue");
    requireBoundedText(confirmedCreate.proxyIssuer, 512, "Token proxy issuer");
    const issueInput = requirePublicObject(persistedInput.issueInput, "Token IssueInput");
    return operation(contracts.proxyAccount, "ForwardCall", {
      proxyAccountHash: requireHash(
        persistedInput.proxyAccountHash,
        "Token proxy account hash"
      ),
      contractAddress: requireText(contracts.multiToken),
      methodName: "Issue",
      args: encodeTokenIssueInput(issueInput)
    });
  }

  assertExactContractKeys(contracts, ["multiToken", "symbolRegister", "tokenAdapter"]);
  if (operationKind === "TOKEN_SEED_PAYMENT_APPROVE") {
    assertTokenContext(input, "AELF", "PREREQUISITE");
    requireEqual(payload.contract, contracts.multiToken);
    requireEqual(payload.method, "Approve");
    requireEqual(payload.symbol, "ELF");
    requireEqual(payload.spender, contracts.symbolRegister);
    const params = requirePublicObject(payload.contractInput, "Token ELF approval input");
    requireEqual(params.symbol, "ELF");
    requireEqual(params.spender, contracts.symbolRegister);
    requireEqual(params.amount, payload.rawAmount);
    return operation(contracts.multiToken, "Approve", params);
  }
  if (operationKind === "TOKEN_SEED_PURCHASE") {
    assertTokenContext(input, "AELF", "TARGET");
    requireEqual(payload.contract, contracts.symbolRegister);
    requireEqual(payload.method, "Buy");
    if (payload.paymentApprovalPrepareId !== null) {
      requireBoundedText(
        payload.paymentApprovalPrepareId,
        128,
        "Token payment approval binding"
      );
    }
    requireEqual(payload.quotedAt, input.providerSnapshot.observedAt);
    requireEqual(payload.quoteExpiresAt, input.providerSnapshot.expiresAt);
    const params = requirePublicObject(payload.contractInput, "Token SEED purchase input");
    requireEqual(params.symbol, payload.symbol);
    requireEqual(params.issueTo, payload.issueTo);
    return operation(contracts.symbolRegister, "Buy", params);
  }
  if (operationKind === "TOKEN_SEED_APPROVE") {
    assertTokenContext(input, "AELF", "PREREQUISITE");
    requireEqual(payload.contract, contracts.multiToken);
    requireEqual(payload.method, "Approve");
    requireEqual(payload.spender, contracts.tokenAdapter);
    requireEqual(payload.maxSeedAmount, "1");
    const confirmedSeed = requirePublicObject(payload.confirmedSeed, "Token confirmed SEED evidence");
    requireBoundedText(
      confirmedSeed.purchasePrepareId,
      128,
      "Token purchase prerequisite binding"
    );
    const params = requirePublicObject(payload.contractInput, "Token SEED approval input");
    requireEqual(params.symbol, confirmedSeed.seedSymbol);
    requireEqual(params.spender, contracts.tokenAdapter);
    requireEqual(params.amount, "1");
    return operation(contracts.multiToken, "Approve", params);
  }

  if (operationKind !== "TOKEN_CREATE") {
    throw new Error("Unsupported Token worker operation");
  }
  assertTokenContext(input, "AELF", "TARGET");
  requireEqual(payload.contract, contracts.tokenAdapter);
  requireEqual(payload.method, "CreateToken");
  const confirmedSeed = requirePublicObject(payload.confirmedSeed, "Token confirmed SEED evidence");
  requireBoundedText(
    confirmedSeed.purchasePrepareId,
    128,
    "Token purchase prerequisite binding"
  );
  const params = requirePublicObject(payload.contractInput, "Token create input");
  requireEqual(params.symbol, confirmedSeed.tokenSymbol);
  requireEqual(params.seedSymbol, confirmedSeed.seedSymbol);
  return operation(contracts.tokenAdapter, "CreateToken", params);
}

function planNftSeedPurchase(
  input: ImmutableDomainDispatchPayload
): DomainContractOperation {
  assertTokenContext(input, "AELF", "TARGET");
  const payload = input.domainPayload;
  assertExactKeys(payload, [
    "assetType",
    "providerTokenType",
    "contract",
    "method",
    "symbol",
    "issueTo",
    "priceRaw",
    "maxPriceRaw",
    "paymentApprovalPrepareId",
    "contractInput"
  ]);
  requireEqual(payload.assetType, "NFT_COLLECTION");
  requireEqual(payload.providerTokenType, "NFT");

  const contracts = input.providerSnapshot.contracts;
  assertExactContractKeys(contracts, ["multiToken", "symbolRegister"]);
  const symbolRegister = requireText(contracts.symbolRegister);
  requireEqual(payload.contract, symbolRegister);
  requireEqual(payload.method, "Buy");
  requireBoundedText(payload.symbol, 64, "NFT collection symbol");
  requireBoundedText(payload.issueTo, 512, "NFT SEED issueTo");
  const priceRaw = requirePositiveInt64(payload.priceRaw, "NFT SEED price");
  const maxPriceRaw = requirePositiveInt64(payload.maxPriceRaw, "NFT SEED price cap");
  if (priceRaw > maxPriceRaw) {
    throw new Error("NFT SEED price exceeds reviewed cap");
  }
  if (payload.paymentApprovalPrepareId !== null) {
    requireBoundedText(
      payload.paymentApprovalPrepareId,
      128,
      "NFT payment approval binding"
    );
  }

  const quote = assertFixtureNftQuote(
    input.providerSnapshot.quote,
    input.providerSnapshot
  );
  requireEqual(payload.symbol, quote.symbol);
  requireEqual(payload.priceRaw, quote.priceRaw);
  const params = requirePublicObject(payload.contractInput, "NFT SEED Buy input");
  assertExactKeys(params, ["symbol", "issueTo"]);
  requireEqual(params.symbol, payload.symbol);
  requireEqual(params.issueTo, payload.issueTo);
  assertFixtureSimulation(input.providerSnapshot.simulation, {
    chainId: "AELF",
    contractAddress: symbolRegister,
    methodName: "Buy",
    params
  });
  return operation(symbolRegister, "Buy", params);
}

function isNftSeedPurchaseVariant(payload: PublicJsonObject): boolean {
  return Object.hasOwn(payload, "assetType") || Object.hasOwn(payload, "providerTokenType");
}

function assertTokenContext(
  input: ImmutableDomainDispatchPayload,
  chainId: "AELF" | "tDVV",
  workflowStage: DomainWorkflowStage
): void {
  requireEqual(input.chainId, chainId);
  requireEqual(input.workflowStage, workflowStage);
}

function assertTokenSnapshotCurrent(snapshot: ProviderSnapshot): void {
  const expiresAt = Date.parse(snapshot.expiresAt);
  if (Number.isNaN(expiresAt) || expiresAt <= Date.now()) {
    throw new Error("Token provider snapshot is stale");
  }
}

function encodeTokenIssueInput(input: PublicJsonObject): string {
  const symbol = requireBoundedText(input.symbol, 16, "Token issue symbol");
  const amount = requireUnsignedInt64Text(input.amount, "Token issue amount");
  const memo = requireBoundedString(input.memo, 256, "Token issue memo");
  const recipient = requireBoundedText(input.to, 160, "Token issue recipient");
  const aelfSdk = requirePlannerAelfSdk();
  const recipientBytes = aelfSdk.utils.base58.decode(recipient);
  if (
    recipientBytes.byteLength !== 32 ||
    aelfSdk.utils.base58.encode(recipientBytes) !== recipient
  ) {
    throw new Error("Token issue recipient address is not canonical");
  }
  const bytes = getTokenIssueInputType().encode({
    symbol,
    amount,
    memo,
    to: { value: recipientBytes }
  }).finish();
  if (bytes.byteLength === 0) {
    throw new Error("Token IssueInput encoding is empty");
  }
  return Buffer.from(bytes).toString("base64");
}

function getTokenIssueInputType(): PlannerProtobufType {
  tokenIssueInputType ??= requirePlannerAelfSdk().pbjs.Root.fromJSON({
    nested: {
      token: {
        nested: {
          IssueInput: {
            fields: {
              symbol: { type: "string", id: 1 },
              amount: { type: "int64", id: 2 },
              memo: { type: "string", id: 3 },
              to: { type: "aelf.Address", id: 4 }
            }
          }
        }
      },
      aelf: {
        nested: {
          Address: { fields: { value: { type: "bytes", id: 1 } } }
        }
      }
    }
  }).lookupType("token.IssueInput");
  return tokenIssueInputType;
}

function requirePlannerAelfSdk(): PlannerAelfSdk {
  const require = createRequire(import.meta.url);
  const sdk = require("aelf-sdk") as PlannerAelfSdk;
  if (
    sdk.pbjs?.Root === undefined ||
    sdk.utils?.base58 === undefined ||
    typeof sdk.utils.base58.decode !== "function" ||
    typeof sdk.utils.base58.encode !== "function"
  ) {
    throw new Error("Pinned AElf codec is unavailable");
  }
  return sdk;
}

function isTokenOperation(value: AllDomainIntentKind): value is TokenWorkerDispatchOperation {
  return tokenWorkerDispatchOperationValues.some((operation) => operation === value);
}

function planNftExactCall(
  kind: Extract<
    AllDomainIntentKind,
    "NFT_LIST_APPROVE" | "NFT_LIST" | "NFT_BUY_APPROVE" | "NFT_BUY" | "NFT_TRANSFER"
  >,
  payload: PublicJsonObject,
  snapshot: ProviderSnapshot,
  contracts: Record<string, string>
): DomainContractOperation {
  const expectedContract = kind === "NFT_LIST" || kind === "NFT_BUY"
    ? contracts.market
    : contracts.multiToken;
  requireEqual(payload.contract, expectedContract);
  if (kind === "NFT_LIST_APPROVE" || kind === "NFT_BUY_APPROVE") {
    requireEqual(requirePublicObject(payload.contractInput, "NFT approval params").spender, contracts.market);
  }
  const simulation = requirePublicObject(snapshot.simulation, "NFT simulation");
  const simulatedCall = requirePublicObject(simulation.contractCall, "NFT simulated contract call");
  if (canonicalizePublicJson(simulatedCall) !== canonicalizePublicJson(payload)) {
    throw new Error("NFT simulated contract call mismatch");
  }
  return operation(
    requireText(payload.contract),
    requireText(payload.method),
    payload.contractInput
  );
}

function assertAwakenContracts(contracts: Record<string, string>, route?: unknown): void {
  const routeValues = route === undefined ? undefined : requireArray(route, "Awaken route");
  const snapshotPairs = Object.keys(contracts)
    .filter((key) => /^pair[0-7]$/u.test(key))
    .sort((left, right) => Number(left.slice(4)) - Number(right.slice(4)));
  const expectedPairs = routeValues?.map((_entry, index) => `pair${index}`) ?? snapshotPairs;
  const allowed = new Set(["token", "swapHook", ...expectedPairs]);
  if (
    !isBoundedText(contracts.token, 512) ||
    !isBoundedText(contracts.swapHook, 512) ||
    expectedPairs.some((key, index) => key !== `pair${index}` || !isBoundedText(contracts[key], 512)) ||
    Object.keys(contracts).some((key) => !allowed.has(key)) ||
    Object.keys(contracts).length !== allowed.size
  ) {
    throw new Error("Awaken provider contract snapshot is invalid");
  }
  routeValues?.forEach((entry, index) => {
    const hop = requirePublicObject(entry, `Awaken route ${index}`);
    requireEqual(hop.pairAddress, contracts[`pair${index}`]);
  });
}

function assertDaoProposalParams(
  method: (typeof daoProposalMethods)[number],
  value: unknown,
  binding: DaoProposalBinding
): PublicJsonObject {
  const params = requirePublicObject(value, `${method} params`);
  if (method === "CreateTransferProposal") {
    assertRequiredAndOptionalKeys(
      params,
      ["proposalBasicInfo", "symbol", "amount", "recipient"],
      ["memo"]
    );
    assertDaoProposalBasicInfo(params.proposalBasicInfo, binding);
    assertDaoTokenSymbol(params.symbol);
    requirePositiveInt64(params.amount, "CreateTransferProposal amount");
    requireBoundedText(params.recipient, 160, "CreateTransferProposal recipient");
    if (params.memo !== undefined) {
      const memo = requireBoundedText(params.memo, 64, "CreateTransferProposal memo");
      if (Buffer.byteLength(memo, "utf8") > 64) {
        throw new Error("CreateTransferProposal memo exceeds 64 UTF-8 bytes");
      }
    }
    requireEqual(binding.executionMethod, "Transfer");
    return params;
  }

  if (method === "CreateProposal") {
    assertRequiredAndOptionalKeys(
      params,
      ["proposalBasicInfo", "proposalType", "transaction", "token"],
      []
    );
    assertDaoProposalBasicInfo(params.proposalBasicInfo, binding);
    if (params.proposalType !== 1 && params.proposalType !== 2) {
      throw new Error("CreateProposal proposalType must be 1 or 2");
    }
    requireHash(params.token, "CreateProposal token");
    const transaction = requirePublicObject(params.transaction, "CreateProposal transaction");
    assertRequiredAndOptionalKeys(
      transaction,
      ["contractMethodName", "paramsBase64", "toAddress"],
      []
    );
    const toAddress = requireBoundedText(
      transaction.toAddress,
      160,
      "CreateProposal transaction target"
    );
    requireEqual(toAddress, binding.targetContract);
    requireEqual(transaction.contractMethodName, "UpdateMetadata");
    requireCanonicalBase64(transaction.paramsBase64, "CreateProposal transaction params");
    requireEqual(binding.executionMethod, "UpdateMetadata");
    return params;
  }

  assertRequiredAndOptionalKeys(params, ["proposalBasicInfo", "vetoProposalId"], []);
  assertDaoProposalBasicInfo(params.proposalBasicInfo, binding);
  requireHash(params.vetoProposalId, "CreateVetoProposal vetoProposalId");
  requireEqual(binding.targetContract, binding.proposalContract);
  requireEqual(binding.executionMethod, "VetoProposal");
  return params;
}

function assertDaoProposalBasicInfo(
  value: unknown,
  binding: DaoProposalBinding
): PublicJsonObject {
  const info = requirePublicObject(value, "DAO proposalBasicInfo");
  assertRequiredAndOptionalKeys(
    info,
    [
      "activeEndTime",
      "activeStartTime",
      "activeTimePeriod",
      "daoId",
      "proposalDescription",
      "proposalTitle",
      "schemeAddress",
      "voteSchemeId"
    ],
    ["forumUrl"]
  );
  const daoId = requireHash(info.daoId, "DAO proposalBasicInfo daoId");
  requireEqual(daoId, requireHash(binding.daoId, "DAO proposal daoId"));
  const title = requireBoundedText(info.proposalTitle, 256, "DAO proposal title");
  const description = requireBoundedText(
    info.proposalDescription,
    256,
    "DAO proposal description"
  );
  if (info.forumUrl !== undefined) {
    requireHttpUrl(info.forumUrl, "DAO proposal forumUrl");
  }
  requireBoundedText(info.schemeAddress, 160, "DAO proposal schemeAddress");
  requireHash(info.voteSchemeId, "DAO proposal voteSchemeId");
  const activeTimePeriod = requireUnsignedInt64(
    info.activeTimePeriod,
    "DAO proposal activeTimePeriod"
  );
  const activeStartTime = requireUnsignedInt64(
    info.activeStartTime,
    "DAO proposal activeStartTime"
  );
  const activeEndTime = requireUnsignedInt64(
    info.activeEndTime,
    "DAO proposal activeEndTime"
  );
  const observedAtMs = Date.parse(binding.observedAt);
  const expiresAtMs = Date.parse(binding.snapshotExpiresAt);
  if (
    Number.isNaN(observedAtMs) ||
    Number.isNaN(expiresAtMs) ||
    expiresAtMs <= observedAtMs
  ) {
    throw new Error("DAO proposal snapshot time bounds are invalid");
  }
  requireEqual(binding.expiry, binding.snapshotExpiresAt);
  const observedAtSeconds = BigInt(Math.floor(observedAtMs / 1_000));
  const activeDuration = activeEndTime - activeStartTime;
  if (
    (activeTimePeriod > 0n &&
      (activeStartTime !== 0n ||
        activeEndTime !== 0n ||
        activeTimePeriod < minimumDaoActiveSeconds ||
        activeTimePeriod > maximumDaoActiveSeconds)) ||
    (activeTimePeriod === 0n &&
      (activeStartTime < observedAtSeconds ||
        activeEndTime <= activeStartTime ||
        activeDuration < minimumDaoActiveSeconds ||
        activeDuration > maximumDaoActiveSeconds))
  ) {
    throw new Error("DAO proposal active period is invalid");
  }
  requireEqual(binding.titleDigest, hashText(title));
  requireEqual(binding.descriptionDigest, hashText(description));
  return info;
}

function assertTrustedCreateProposalEvidence(
  params: PublicJsonObject,
  simulation: PublicJsonObject,
  binding: DaoProposalBinding
): void {
  const protobuf = getDaoPlannerProtobufTypes();
  const proposalBasicInfo = requirePublicObject(
    params.proposalBasicInfo,
    "CreateProposal proposalBasicInfo"
  );
  const proposalType = params.proposalType;
  if (proposalType !== 1 && proposalType !== 2) {
    throw new Error("CreateProposal proposalType is invalid");
  }
  const transaction = requirePublicObject(params.transaction, "CreateProposal transaction");
  const innerBase64 = requireCanonicalBase64(
    transaction.paramsBase64,
    "CreateProposal transaction params"
  );
  const innerBytes = Buffer.from(innerBase64, "base64");
  const typedParams = decodeTrustedUpdateMetadataInput(protobuf.updateMetadataInput, innerBytes);
  requireEqual(typedParams.daoId, requireHash(binding.daoId, "DAO proposal daoId"));

  const metadata = requirePublicObject(typedParams.metadata, "UpdateMetadata metadata");
  const canonicalInnerBytes = protobuf.updateMetadataInput.encode({
    daoId: hashMessage(requireHash(typedParams.daoId, "UpdateMetadata daoId")),
    metadata
  }).finish();
  if (!Buffer.from(canonicalInnerBytes).equals(innerBytes)) {
    throw new Error("UpdateMetadataInput bytes are not canonical");
  }

  const target = requireBoundedText(
    transaction.toAddress,
    160,
    "CreateProposal transaction target"
  );
  const token = requireHash(params.token, "CreateProposal token");
  const packedBytes = protobuf.createProposalInput.encode({
    proposalBasicInfo: proposalBasicInfoMessage(proposalBasicInfo),
    proposalType,
    transaction: {
      toAddress: addressMessage(target),
      contractMethodName: "UpdateMetadata",
      params: innerBytes
    },
    token: hashMessage(token)
  }).finish();
  const typedRequest: PublicJsonObject = {
    entrypoint: "CreateProposal",
    proposalBasicInfo,
    onChainProposalType: proposalType === 1 ? "GOVERNANCE" : "ADVISORY",
    proposalTypeValue: proposalType,
    transaction: {
      toAddress: target,
      contractMethodName: "UpdateMetadata",
      params: typedParams
    },
    token,
    expiry: requireBoundedText(binding.expiry, 64, "DAO proposal expiry")
  };

  requireEqual(
    requireHash(simulation.innerParamsDigest, "DAO innerParamsDigest"),
    hashBytes(innerBytes)
  );
  requireEqual(
    requireHash(simulation.decodedTypedParamsDigest, "DAO decodedTypedParamsDigest"),
    hashPublic(typedParams)
  );
  requireEqual(
    requireHash(simulation.packedInputDigest, "DAO packedInputDigest"),
    hashBytes(packedBytes)
  );
  requireEqual(
    requireHash(simulation.typedRequestDigest, "DAO typedRequestDigest"),
    hashPublic(typedRequest)
  );
}

function decodeTrustedUpdateMetadataInput(
  type: PlannerProtobufType,
  bytes: Uint8Array
): PublicJsonObject {
  const decoded = requireRecord(type.decode(bytes), "UpdateMetadataInput");
  const daoId = decodeHashMessage(decoded.daoId, "UpdateMetadataInput daoId");
  const metadata = requireRecord(decoded.metadata, "UpdateMetadataInput metadata");
  const name = metadata.name;
  if (name !== "") {
    throw new Error("UpdateMetadataInput metadata name must be empty");
  }
  const logoUrl = requireBoundedString(
    metadata.logoUrl,
    256,
    "UpdateMetadataInput metadata logoUrl"
  );
  const description = requireBoundedString(
    metadata.description,
    240,
    "UpdateMetadataInput metadata description"
  );
  const socialMediaRecord = requireRecord(
    metadata.socialMedia,
    "UpdateMetadataInput metadata socialMedia"
  );
  const socialEntries = Object.entries(socialMediaRecord);
  if (socialEntries.length > 20) {
    throw new Error("UpdateMetadataInput socialMedia exceeds 20 entries");
  }
  const socialMedia: PublicJsonObject = {};
  for (const [key, value] of socialEntries) {
    if (!/^[A-Za-z0-9._-]{1,16}$/u.test(key)) {
      throw new Error("UpdateMetadataInput socialMedia key is invalid");
    }
    socialMedia[key] = requireBoundedText(
      value,
      64,
      `UpdateMetadataInput socialMedia ${key}`
    );
  }
  return {
    daoId,
    metadata: { name, logoUrl, description, socialMedia }
  };
}

function proposalBasicInfoMessage(info: PublicJsonObject): Record<string, unknown> {
  return {
    daoId: hashMessage(requireHash(info.daoId, "proposalBasicInfo daoId")),
    proposalTitle: requireBoundedText(info.proposalTitle, 256, "DAO proposal title"),
    proposalDescription: requireBoundedText(
      info.proposalDescription,
      256,
      "DAO proposal description"
    ),
    forumUrl: info.forumUrl === undefined ? "" : requireHttpUrl(info.forumUrl, "DAO forumUrl"),
    schemeAddress: addressMessage(
      requireBoundedText(info.schemeAddress, 160, "DAO proposal schemeAddress")
    ),
    voteSchemeId: hashMessage(requireHash(info.voteSchemeId, "DAO proposal voteSchemeId")),
    activeTimePeriod: requireUnsignedInt64Text(
      info.activeTimePeriod,
      "DAO proposal activeTimePeriod"
    ),
    activeStartTime: requireUnsignedInt64Text(
      info.activeStartTime,
      "DAO proposal activeStartTime"
    ),
    activeEndTime: requireUnsignedInt64Text(info.activeEndTime, "DAO proposal activeEndTime")
  };
}

function getDaoPlannerProtobufTypes(): DaoPlannerProtobufTypes {
  daoPlannerProtobufTypes ??= createDaoPlannerProtobufTypes();
  return daoPlannerProtobufTypes;
}

function createDaoPlannerProtobufTypes(): DaoPlannerProtobufTypes {
  const require = createRequire(import.meta.url);
  const aelfSdk = require("aelf-sdk") as {
    pbjs: {
      Root: {
        fromJSON(schema: unknown): { lookupType(name: string): PlannerProtobufType };
      };
    };
  };
  const root = aelfSdk.pbjs.Root.fromJSON({
    nested: {
      Hash: { fields: { value: { type: "bytes", id: 1 } } },
      Address: { fields: { value: { type: "bytes", id: 1 } } },
      Metadata: {
        fields: {
          name: { type: "string", id: 1 },
          logoUrl: { type: "string", id: 2 },
          description: { type: "string", id: 3 },
          socialMedia: { keyType: "string", type: "string", id: 4 }
        }
      },
      UpdateMetadataInput: {
        fields: {
          daoId: { type: "Hash", id: 1 },
          metadata: { type: "Metadata", id: 2 }
        }
      },
      ProposalBasicInfo: {
        fields: {
          daoId: { type: "Hash", id: 1 },
          proposalTitle: { type: "string", id: 2 },
          proposalDescription: { type: "string", id: 3 },
          forumUrl: { type: "string", id: 4 },
          schemeAddress: { type: "Address", id: 5 },
          voteSchemeId: { type: "Hash", id: 6 },
          activeTimePeriod: { type: "int64", id: 7 },
          activeStartTime: { type: "int64", id: 8 },
          activeEndTime: { type: "int64", id: 9 }
        }
      },
      ExecuteTransaction: {
        fields: {
          contractMethodName: { type: "string", id: 1 },
          toAddress: { type: "Address", id: 2 },
          params: { type: "bytes", id: 3 }
        }
      },
      CreateProposalInput: {
        fields: {
          proposalBasicInfo: { type: "ProposalBasicInfo", id: 1 },
          proposalType: { type: "int32", id: 2 },
          transaction: { type: "ExecuteTransaction", id: 3 },
          token: { type: "Hash", id: 4 }
        }
      }
    }
  });
  return {
    updateMetadataInput: root.lookupType("UpdateMetadataInput"),
    createProposalInput: root.lookupType("CreateProposalInput")
  };
}

function assertDaoProposalSimulation(
  value: PublicJsonObject | undefined,
  expected: {
    chainId: "AELF" | "tDVV";
    proposalContract: string;
    targetContract: string;
    method: unknown;
    executionMethod: unknown;
    params: PublicJsonObject;
  }
): void {
  const simulation = requirePublicObject(value, "DAO proposal simulation");
  requireEqual(simulation.chainId, expected.chainId);
  requireEqual(simulation.proposalContract, expected.proposalContract);
  requireEqual(simulation.entrypoint, expected.method);
  requireEqual(simulation.methodName, expected.method);
  requireEqual(simulation.executionTarget, expected.targetContract);
  requireEqual(simulation.executionMethod, expected.executionMethod);
  requireEqual(simulation.contractInputDigest, hashPublic(expected.params));
}

function assertDaoVoteSimulation(
  value: PublicJsonObject | undefined,
  chainId: "AELF" | "tDVV",
  contract: string,
  params: PublicJsonObject
): void {
  const simulation = requirePublicObject(value, "DAO vote simulation");
  requireEqual(simulation.chainId, chainId);
  requireEqual(simulation.contractAddress, contract);
  requireEqual(simulation.methodName, "Vote");
  requireEqual(simulation.paramsDigest, hashPublic(params));
}

function assertNftPreparationSimulation(
  value: PublicJsonObject | undefined,
  expected: { contract: string; method: string; params: PublicJsonObject }
): void {
  const simulation = requirePublicObject(value, "NFT preparation simulation");
  if (expected.method === "Approve") {
    requireEqual(simulation.method, "Approve");
    requireEqual(simulation.tokenContract, expected.contract);
    requireEqual(simulation.seedSymbol, expected.params.symbol);
    requireEqual(simulation.spender, expected.params.spender);
    requireEqual(simulation.requiredAllowance, expected.params.amount);
    return;
  }
  requireEqual(simulation.method, expected.method);
  requireEqual(simulation.contract, expected.contract);
  const simulatedInput = requirePublicObject(simulation.createInput, "NFT simulated create input");
  if (canonicalizePublicJson(simulatedInput) !== canonicalizePublicJson(expected.params)) {
    throw new Error("NFT create input mismatch");
  }
}

function readCreateInput(payload: PublicJsonObject): PublicJsonObject {
  const metadata = requirePublicObject(payload.metadata, "NFT metadata");
  return requirePublicObject(metadata.createInput, "NFT create input");
}

function voteOption(value: unknown): 0 | 1 | 2 {
  if (value === "APPROVE") {
    return 0;
  }
  if (value === "REJECT") {
    return 1;
  }
  if (value === "ABSTAIN") {
    return 2;
  }
  throw new Error("Unsupported DAO vote option");
}

function operation(
  contractAddress: unknown,
  methodName: unknown,
  params: unknown
): DomainContractOperation {
  return {
    contractAddress: requireText(contractAddress),
    methodName: requireText(methodName),
    params: requirePublicObject(params, "contract params")
  };
}

function assertExactContractKeys(contracts: Record<string, string>, expected: readonly string[]): void {
  const keys = Object.keys(contracts).sort();
  if (
    canonicalizePublicJson(keys) !== canonicalizePublicJson([...expected].sort()) ||
    keys.some((key) => !isBoundedText(contracts[key], 512))
  ) {
    throw new Error("Provider contract snapshot mismatch");
  }
}

function assertExactKeys(record: Record<string, unknown>, allowed: readonly string[]): void {
  const keys = Object.keys(record).sort();
  if (canonicalizePublicJson(keys) !== canonicalizePublicJson([...allowed].sort())) {
    throw new Error("Immutable domain dispatch payload has unexpected fields");
  }
}

function assertRequiredAndOptionalKeys(
  record: Record<string, unknown>,
  required: readonly string[],
  optional: readonly string[]
): void {
  const allowed = new Set([...required, ...optional]);
  if (
    required.some((key) => !Object.hasOwn(record, key)) ||
    Object.keys(record).some((key) => !allowed.has(key))
  ) {
    throw new Error("DAO proposal ABI params contain missing or unexpected fields");
  }
}

function requireEqual(actual: unknown, expected: unknown): void {
  if (actual !== expected) {
    throw new Error("Domain dispatch binding mismatch");
  }
}

function requireText(value: unknown): string {
  if (!isBoundedText(value, 512)) {
    throw new Error("Domain dispatch text is invalid");
  }
  return value;
}

function requireBoundedText(value: unknown, maximum: number, field: string): string {
  if (!isBoundedText(value, maximum)) {
    throw new Error(`${field} is invalid`);
  }
  return value;
}

function requireBoundedString(value: unknown, maximum: number, field: string): string {
  if (typeof value !== "string" || value.length > maximum) {
    throw new Error(`${field} is invalid`);
  }
  return value;
}

function requireHash(value: unknown, field: string): string {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/u.test(value)) {
    throw new Error(`${field} must be a canonical hash`);
  }
  return value;
}

function requireUnsignedInt64(value: unknown, field: string): bigint {
  if (typeof value !== "string" || !/^(?:0|[1-9][0-9]*)$/u.test(value)) {
    throw new Error(`${field} must be an unsigned int64 string`);
  }
  const parsed = BigInt(value);
  if (parsed > signedInt64Maximum) {
    throw new Error(`${field} exceeds signed int64`);
  }
  return parsed;
}

function requireUnsignedInt64Text(value: unknown, field: string): string {
  requireUnsignedInt64(value, field);
  return value as string;
}

function requirePositiveInt64(value: unknown, field: string): bigint {
  const parsed = requireUnsignedInt64(value, field);
  if (parsed === 0n) {
    throw new Error(`${field} must be positive`);
  }
  return parsed;
}

function assertDaoTokenSymbol(value: unknown): void {
  if (typeof value !== "string" || !/^[A-Z][A-Z0-9]{0,15}$/u.test(value)) {
    throw new Error("DAO proposal symbol is invalid");
  }
}

function requireCanonicalBase64(value: unknown, field: string): string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(value)
  ) {
    throw new Error(`${field} must be canonical base64`);
  }
  const decoded = Buffer.from(value, "base64");
  if (decoded.byteLength === 0 || decoded.toString("base64") !== value) {
    throw new Error(`${field} must be canonical base64`);
  }
  return value;
}

function requireHttpUrl(value: unknown, field: string): string {
  const text = requireBoundedText(value, 256, field);
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new Error(`${field} must be an absolute HTTP(S) URL`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`${field} must be an absolute HTTP(S) URL`);
  }
  return text;
}

function isBoundedText(value: unknown, maximum: number): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= maximum;
}

function requirePublicObject(value: unknown, field: string): PublicJsonObject {
  const record = requireRecord(value, field);
  canonicalizePublicJson(record);
  return record as PublicJsonObject;
}

function requireNonEmptyPublicObject(value: unknown, field: string): PublicJsonObject {
  const record = requirePublicObject(value, field);
  if (Object.keys(record).length === 0) {
    throw new Error(`${field} must not be empty`);
  }
  return record;
}

function requireRecord(value: unknown, field: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${field} must be an object`);
  }
  return value as Record<string, unknown>;
}

function requireArray(value: unknown, field: string): unknown[] {
  if (!Array.isArray(value)) {
    throw new Error(`${field} must be an array`);
  }
  return value;
}

function hashPublic(value: PublicJsonObject): string {
  return createHash("sha256").update(canonicalizePublicJson(value)).digest("hex");
}

function hashBytes(value: Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}

function hashMessage(value: string): { value: Buffer } {
  return { value: Buffer.from(value, "hex") };
}

function addressMessage(value: string): { value: Buffer } {
  return { value: Buffer.from(value, "utf8") };
}

function decodeHashMessage(value: unknown, field: string): string {
  const message = requireRecord(value, field);
  if (!(message.value instanceof Uint8Array)) {
    throw new Error(`${field} must contain bytes`);
  }
  return requireHash(Buffer.from(message.value).toString("hex"), field);
}

function hashText(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function clonePublic<T>(value: T): T {
  return JSON.parse(canonicalizePublicJson(value)) as T;
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) {
      deepFreeze(child);
    }
  }
  return value;
}
