import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import type {
  DomainProviderConfig,
  EforestTokenAelfContracts,
  EforestTokenTdvvContracts
} from "../config/domain-providers.js";
import { parseAelfAddress } from "../domain/address.js";
import { canonicalizePublicJson, type PublicJsonObject } from "../domain/domain-intent.js";
import type { ChainId } from "../schemas/common.js";
import type {
  ConfirmedCreateResolution,
  ConfirmedSeedResolution
} from "../services/token-lifecycle-service.js";
import type {
  AwakenAllowanceInput,
  AwakenAllowanceResult
} from "../services/awaken-write-service.js";
import type {
  DaoDecodedProposalInput,
  DaoDecodedUpdateMetadataParams,
  DaoPreparedProposal,
  DaoProposalBasicInfo,
  DaoProposalContractInput,
  DaoProposalPreparationCodec,
  DaoVoteContext,
  DaoVoteContextReader,
  DaoVoteSimulation,
  DaoVoteSimulationReader,
  NormalizedDaoProposal
} from "../services/dao-write-service.js";
import type {
  NftPaymentAllowanceInput,
  NftPaymentAllowanceResult,
  NftPaymentTokenInfoInput,
  NftPaymentTokenInfoResult,
  NftTokenBalanceInput,
  NftTokenBalanceResult
} from "../services/nft-write-service.js";
import type { NyxIdentityContext } from "../services/nyx-identity-service.js";
import type { AwakenViewInvoker } from "./awaken-adapter.js";
import type { AelfNodeAdapter, AelfTransactionResult } from "./aelf-node-adapter.js";
import { ContractViewAdapter } from "./contract-view-adapter.js";

interface ProtobufType {
  encode(message: unknown): { finish(): Uint8Array };
  decode(bytes: Uint8Array): unknown;
}

interface DomainProtobufTypes {
  updateMetadataInput: ProtobufType;
  createProposalInput: ProtobufType;
  createTransferProposalInput: ProtobufType;
  createVetoProposalInput: ProtobufType;
}

export interface DomainChainReadAdapterOptions {
  contractView: ContractViewAdapter;
  config: DomainProviderConfig;
  aelfNode?: AelfNodeAdapter;
  rpcUrls?: Partial<Record<ChainId, string>>;
}

/** Narrow chain-read and ABI codec boundary shared by governed domain writes. */
export class DomainChainReadAdapter implements
  DaoProposalPreparationCodec,
  DaoVoteContextReader,
  DaoVoteSimulationReader {
  private readonly protobuf = createDaoProtobufTypes();

  constructor(private readonly options: DomainChainReadAdapterOptions) {}

  createAwakenViewInvoker(): AwakenViewInvoker {
    return async (input) => {
      const chainId = this.chainForRpcUrl(input.rpcUrl);
      return await this.view(chainId, input.contractAddress, input.methodName, toParams(input.args));
    };
  }

  async getAllowance(input: AwakenAllowanceInput): Promise<AwakenAllowanceResult>;
  async getAllowance(input: NftPaymentAllowanceInput): Promise<NftPaymentAllowanceResult>;
  async getAllowance(
    input: AwakenAllowanceInput | NftPaymentAllowanceInput
  ): Promise<AwakenAllowanceResult | NftPaymentAllowanceResult> {
    const symbol = "paymentSymbol" in input ? input.paymentSymbol : input.symbol;
    const result = await this.view(input.chainId, input.tokenContract, "GetAllowance", {
      owner: input.owner,
      spender: input.spender,
      symbol
    });
    return { ...input, amount: readIntegerText(result, "allowance", "amount") };
  }

  async getBalance(input: NftTokenBalanceInput): Promise<NftTokenBalanceResult> {
    const result = await this.view(input.chainId, input.tokenContract, "GetBalance", {
      owner: input.owner,
      symbol: input.symbol
    });
    return { ...input, amount: readIntegerText(result, "balance", "amount") };
  }

  async getTokenInfo(input: NftPaymentTokenInfoInput): Promise<NftPaymentTokenInfoResult> {
    const result = await this.view(input.chainId, input.tokenContract, "GetTokenInfo", {
      symbol: input.symbol
    });
    return { ...input, decimals: readBoundedInteger(result, "decimals", 18) };
  }

  async resolveConfirmedSeed(input: {
    owner: string;
    walletId: string;
    purchasePrepareId: string;
    purchaseTxId: string;
    tokenSymbol: string;
  }): Promise<ConfirmedSeedResolution> {
    assertTokenPrerequisiteIdentifier(input.walletId);
    assertTokenPrerequisiteIdentifier(input.purchasePrepareId);
    assertTransactionId(input.purchaseTxId);
    if (!/^[A-Z]{1,10}$/u.test(input.tokenSymbol)) throw tokenPrerequisiteError();

    const contracts = this.requireTokenContracts("AELF");
    const transaction = await this.readConfirmedTransaction({
      chainId: "AELF",
      txId: input.purchaseTxId,
      owner: input.owner,
      target: contracts.symbolRegister
    });
    const seedSymbol = readSeedSymbolFromBuyLogs(transaction.rawDetails);
    const [tokenInfo, balance] = await Promise.all([
      this.view("AELF", contracts.multiToken, "GetTokenInfo", { symbol: seedSymbol }),
      this.view("AELF", contracts.multiToken, "GetBalance", {
        owner: input.owner,
        symbol: seedSymbol
      })
    ]);
    if (
      readText(tokenInfo, "symbol") !== seedSymbol ||
      BigInt(readIntegerText(balance, "balance", "amount")) < 1n
    ) {
      throw tokenPrerequisiteError();
    }

    return Object.freeze({
      chainId: "AELF",
      purchasePrepareId: input.purchasePrepareId,
      purchaseTxId: input.purchaseTxId,
      seedSymbol,
      tokenSymbol: input.tokenSymbol
    });
  }

  async resolveConfirmedCreate(input: {
    ownerAelf: string;
    ownerTdvv: string;
    walletId: string;
    createPrepareId: string;
    createTxId: string;
    symbol: string;
  }): Promise<ConfirmedCreateResolution> {
    assertTokenPrerequisiteIdentifier(input.walletId);
    assertTokenPrerequisiteIdentifier(input.createPrepareId);
    assertTransactionId(input.createTxId);
    if (!/^[A-Z]{1,10}$/u.test(input.symbol)) throw tokenPrerequisiteError();

    const aelfContracts = this.requireTokenContracts("AELF");
    const tdvvContracts = this.requireTokenContracts("tDVV");
    await this.readConfirmedTransaction({
      chainId: "AELF",
      txId: input.createTxId,
      owner: input.ownerAelf,
      target: aelfContracts.tokenAdapter
    });
    const tokenInfo = await this.view("tDVV", tdvvContracts.multiToken, "GetTokenInfo", {
      symbol: input.symbol
    });
    const symbol = readText(tokenInfo, "symbol");
    const proxyIssuer = readText(tokenInfo, "issuer");
    const tokenOwner = readText(tokenInfo, "owner");
    const totalSupply = readIntegerText(tokenInfo, "totalSupply");
    const issuedSupply = readIntegerText(tokenInfo, "supply", "issuedSupply", "issued");
    if (
      symbol !== input.symbol ||
      tokenOwner !== input.ownerTdvv ||
      BigInt(issuedSupply) > BigInt(totalSupply)
    ) {
      throw tokenPrerequisiteError();
    }
    const proxy = await this.view(
      "tDVV",
      tdvvContracts.proxy,
      "GetProxyAccountByProxyAccountAddress",
      { address: proxyIssuer }
    );
    const proxyAccountHash = readHashText(proxy, "proxyAccountHash");

    return Object.freeze({
      chainId: "tDVV",
      createPrepareId: input.createPrepareId,
      createTxId: input.createTxId,
      symbol,
      proxyIssuer,
      proxyAccountHash,
      totalSupply,
      issuedSupply
    });
  }

  async getActiveListingAllowance(input: {
    chainId: ChainId;
    symbol: string;
    owner: string;
  }): Promise<{ allowance: string; totalAmount: string }> {
    const contracts = this.requireEforestContracts(input.chainId);
    const [allowance, total] = await Promise.all([
      this.view(input.chainId, contracts.multiToken, "GetAllowance", {
        owner: input.owner,
        spender: contracts.market,
        symbol: input.symbol
      }),
      this.view(input.chainId, contracts.market, "GetTotalEffectiveListedNFTAmount", {
        owner: input.owner,
        symbol: input.symbol
      })
    ]);
    return {
      allowance: readIntegerText(allowance, "allowance", "amount"),
      totalAmount: readIntegerText(total, "value", "amount", "totalAmount")
    };
  }

  async getTotalOfferAmount(input: {
    chainId: ChainId;
    buyer: string;
    paymentSymbol: string;
  }): Promise<{ allowance: string; totalAmount: string }> {
    const contracts = this.requireEforestContracts(input.chainId);
    const [allowance, total] = await Promise.all([
      this.view(input.chainId, contracts.multiToken, "GetAllowance", {
        owner: input.buyer,
        spender: contracts.market,
        symbol: input.paymentSymbol
      }),
      this.view(input.chainId, contracts.market, "GetTotalOfferAmount", {
        address: input.buyer,
        symbol: input.paymentSymbol
      })
    ]);
    return {
      allowance: readIntegerText(allowance, "allowance", "amount"),
      totalAmount: readIntegerText(total, "value", "amount", "totalAmount")
    };
  }

  async getVoteContext(
    _identity: NyxIdentityContext,
    input: {
      chainId: ChainId;
      daoId: string;
      proposalId: string;
      votingItemId: string;
      walletId: string;
      address: string;
      assertedVotingToken: string;
      voteContract: string;
    }
  ): Promise<DaoVoteContext> {
    const votingItem = await this.view(input.chainId, input.voteContract, "GetVotingItem", {
      votingItemId: input.votingItemId
    });
    const tokenContract = readText(votingItem, "tokenContract", "tokenContractAddress");
    const acceptedSymbol = readText(votingItem, "acceptedSymbol", "acceptedCurrency", "symbol");
    if (acceptedSymbol !== input.assertedVotingToken) {
      throw new Error("DAO voting token does not match chain context");
    }
    const [tokenInfo, balance, allowance, voteRecord] = await Promise.all([
      this.view(input.chainId, tokenContract, "GetTokenInfo", { symbol: acceptedSymbol }),
      this.view(input.chainId, tokenContract, "GetBalance", { owner: input.address, symbol: acceptedSymbol }),
      this.view(input.chainId, tokenContract, "GetAllowance", {
        owner: input.address,
        spender: input.voteContract,
        symbol: acceptedSymbol
      }),
      this.view(input.chainId, input.voteContract, "GetVotingRecord", {
        votingItemId: input.votingItemId,
        voter: input.address
      })
    ]);
    const balanceAmount = readIntegerText(balance, "balance", "amount");
    const allowanceAmount = readIntegerText(allowance, "allowance", "amount");
    const withoutLockToken = readBoolean(votingItem, "withoutLockToken", "isWithoutLockToken");
    const hasVoted = hasPositiveAmount(voteRecord);
    return {
      chainId: input.chainId,
      daoId: input.daoId,
      proposalId: input.proposalId,
      votingItemId: input.votingItemId,
      address: input.address,
      acceptedSymbol,
      tokenContract,
      decimals: readBoundedInteger(tokenInfo, "decimals", 18),
      votingStartAt: readTimestamp(votingItem, "votingStartAt", "startTime"),
      votingEndAt: readTimestamp(votingItem, "votingEndAt", "endTime"),
      voteMechanism: withoutLockToken ? "UNIQUE_VOTE" : "TOKEN_BALLOT",
      withoutLockToken,
      balance: balanceAmount,
      allowance: allowanceAmount,
      allowanceSpender: input.voteContract,
      votingPower: balanceAmount,
      canVote: !hasVoted && BigInt(balanceAmount) > 0n,
      hasVoted
    };
  }

  async simulateVote(input: {
    chainId: ChainId;
    fromAddress: string;
    voteContract: string;
    votingItemId: string;
    voteOptionValue: 0 | 1 | 2;
    voteAmount: string;
    memo?: string;
    paramsDigest: string;
  }): Promise<DaoVoteSimulation> {
    await this.view(input.chainId, input.voteContract, "GetVotingItem", {
      votingItemId: input.votingItemId
    });
    return {
      chainId: input.chainId,
      contractAddress: input.voteContract,
      methodName: "Vote",
      paramsDigest: input.paramsDigest
    };
  }

  async prepareProposal(input: {
    chainId: ChainId;
    fromAddress: string;
    proposalContract: string;
    typedRequest: NormalizedDaoProposal;
    typedRequestDigest: string;
  }): Promise<DaoPreparedProposal> {
    const typed = input.typedRequest;
    let contractInput: DaoProposalContractInput;
    let packedBytes: Uint8Array;
    let executionTarget: string;
    let executionMethod: DaoPreparedProposal["executionMethod"];
    let innerParamsBase64: string | undefined;
    let innerParamsDigest: string | undefined;
    let decodedTypedParamsDigest: string | undefined;

    if (typed.entrypoint === "CreateTransferProposal") {
      contractInput = {
        proposalBasicInfo: typed.proposalBasicInfo,
        symbol: typed.symbol,
        amount: typed.amount,
        recipient: typed.recipient,
        ...(typed.memo === undefined ? {} : { memo: typed.memo })
      };
      packedBytes = this.protobuf.createTransferProposalInput.encode({
        proposalBasicInfo: proposalBasicInfoMessage(typed.proposalBasicInfo),
        symbol: typed.symbol,
        amount: typed.amount,
        recipient: addressMessage(typed.recipient),
        ...(typed.memo === undefined ? {} : { memo: typed.memo })
      }).finish();
      const daoContract = this.requireDaoContracts(input.chainId).dao;
      const dao = await this.view(input.chainId, daoContract, "GetDAOInfo", {
        daoId: typed.proposalBasicInfo.daoId
      });
      executionTarget = readText(dao, "treasuryContract", "treasuryContractAddress");
      executionMethod = "Transfer";
    } else if (typed.entrypoint === "CreateProposal") {
      const typedParams = typed.transaction.params;
      const metadata = asRecord(typedParams.metadata, "metadata");
      const innerBytes = this.protobuf.updateMetadataInput.encode({
        daoId: hashMessage(typedParams.daoId),
        metadata
      }).finish();
      innerParamsBase64 = Buffer.from(innerBytes).toString("base64");
      innerParamsDigest = hashBytes(innerBytes);
      decodedTypedParamsDigest = hashPublic(typedParams);
      contractInput = {
        proposalBasicInfo: typed.proposalBasicInfo,
        proposalType: typed.proposalTypeValue,
        transaction: {
          toAddress: typed.transaction.toAddress,
          contractMethodName: "UpdateMetadata",
          paramsBase64: innerParamsBase64
        },
        token: typed.token
      };
      packedBytes = this.protobuf.createProposalInput.encode({
        proposalBasicInfo: proposalBasicInfoMessage(typed.proposalBasicInfo),
        proposalType: typed.proposalTypeValue,
        transaction: {
          toAddress: addressMessage(typed.transaction.toAddress),
          contractMethodName: "UpdateMetadata",
          params: innerBytes
        },
        token: hashMessage(typed.token)
      }).finish();
      executionTarget = typed.transaction.toAddress;
      executionMethod = "UpdateMetadata";
    } else {
      contractInput = {
        proposalBasicInfo: typed.proposalBasicInfo,
        vetoProposalId: typed.vetoProposalId
      };
      packedBytes = this.protobuf.createVetoProposalInput.encode({
        proposalBasicInfo: proposalBasicInfoMessage(typed.proposalBasicInfo),
        vetoProposalId: hashMessage(typed.vetoProposalId)
      }).finish();
      executionTarget = input.proposalContract;
      executionMethod = "VetoProposal";
    }

    const packedInputBase64 = Buffer.from(packedBytes).toString("base64");
    return {
      chainId: input.chainId,
      fromAddress: input.fromAddress,
      proposalContract: input.proposalContract,
      entrypoint: typed.entrypoint,
      methodName: typed.entrypoint,
      typedRequestDigest: input.typedRequestDigest,
      contractInput,
      contractInputDigest: hashPublic(contractInput),
      packedInputBase64,
      packedInputDigest: hashBytes(packedBytes),
      executionTarget,
      executionMethod,
      ...(innerParamsBase64 === undefined ? {} : { innerParamsBase64 }),
      ...(innerParamsDigest === undefined ? {} : { innerParamsDigest }),
      ...(decodedTypedParamsDigest === undefined ? {} : { decodedTypedParamsDigest })
    };
  }

  async decodeProposalInput(input: {
    chainId: ChainId;
    proposalContract: string;
    entrypoint: DaoDecodedProposalInput["entrypoint"];
    packedInputBase64: string;
  }): Promise<DaoDecodedProposalInput> {
    return {
      ...input,
      methodName: input.entrypoint,
      contractInput: decodeProposalContractInput(this.protobuf, input.entrypoint, input.packedInputBase64)
    };
  }

  async decodeUpdateMetadataParams(input: {
    chainId: ChainId;
    paramsBase64: string;
  }): Promise<DaoDecodedUpdateMetadataParams> {
    const decoded = asRecord(
      this.protobuf.updateMetadataInput.decode(Buffer.from(input.paramsBase64, "base64")),
      "UpdateMetadataInput"
    );
    const daoId = decodeHash(decoded.daoId);
    const metadata = asRecord(decoded.metadata, "metadata");
    const typedParams = {
      daoId,
      metadata: {
        name: optionalText(metadata.name) ?? "",
        logoUrl: readText(metadata, "logoUrl"),
        description: readText(metadata, "description"),
        socialMedia: asRecord(metadata.socialMedia, "socialMedia") as PublicJsonObject
      }
    } satisfies DaoDecodedUpdateMetadataParams["typedParams"];
    return {
      ...input,
      typedParams,
      typedParamsDigest: hashPublic(typedParams)
    };
  }

  private async view(
    chainId: ChainId,
    contractAddress: string,
    methodName: string,
    params: Record<string, unknown>
  ): Promise<Record<string, unknown>> {
    const result = await this.options.contractView.viewContract({ chainId, contractAddress, methodName, params });
    const record = asRecord(result, `${methodName} result`);
    return isRecord(record.value) ? record.value : record;
  }

  private chainForRpcUrl(rpcUrl: string): ChainId {
    for (const chainId of ["AELF", "tDVV"] as const) {
      if (this.options.rpcUrls?.[chainId] === rpcUrl) {
        return chainId;
      }
    }
    throw new Error("Awaken RPC URL is not mapped to a Gateway chain");
  }

  private requireDaoContracts(chainId: ChainId) {
    const contracts = this.options.config.tomorrowDao.chains[chainId].contracts;
    if (contracts === undefined) {
      throw new Error("TomorrowDAO contracts are unavailable");
    }
    return contracts;
  }

  private requireEforestContracts(chainId: ChainId) {
    const contracts = this.options.config.eforest.chains[chainId].contracts;
    if (contracts === undefined) {
      throw new Error("eForest contracts are unavailable");
    }
    return contracts;
  }

  private requireTokenContracts(chainId: "AELF"): EforestTokenAelfContracts;
  private requireTokenContracts(chainId: "tDVV"): EforestTokenTdvvContracts;
  private requireTokenContracts(
    chainId: "AELF" | "tDVV"
  ): EforestTokenAelfContracts | EforestTokenTdvvContracts {
    const contracts = this.options.config.eforest.token?.chains[chainId].contracts;
    if (contracts === undefined) throw tokenPrerequisiteError();
    return contracts;
  }

  private async readConfirmedTransaction(input: {
    chainId: "AELF";
    txId: string;
    owner: string;
    target: string;
  }): Promise<AelfTransactionResult> {
    const node = this.options.aelfNode;
    if (node === undefined) throw tokenPrerequisiteError();
    let transaction: AelfTransactionResult;
    try {
      transaction = await node.getTransactionResult({
        chainId: input.chainId,
        txId: input.txId
      });
    } catch {
      throw tokenPrerequisiteError();
    }
    if (
      transaction.chainId !== input.chainId ||
      transaction.txId !== input.txId ||
      transaction.status !== "CONFIRMED" ||
      !sameAelfAddress(transaction.from, input.owner, input.chainId) ||
      !sameAelfAddress(transaction.to, input.target, input.chainId)
    ) {
      throw tokenPrerequisiteError();
    }
    return transaction;
  }
}

function sameAelfAddress(
  actual: string | undefined,
  expected: string,
  chainId: ChainId
): boolean {
  if (actual === undefined) return false;
  try {
    const actualAddress = parseAelfAddress(actual);
    const expectedAddress = parseAelfAddress(expected);
    return (
      (actualAddress.chainId === undefined || actualAddress.chainId === chainId) &&
      (expectedAddress.chainId === undefined || expectedAddress.chainId === chainId) &&
      actualAddress.baseAddress === expectedAddress.baseAddress
    );
  } catch {
    return false;
  }
}

function createDaoProtobufTypes(): DomainProtobufTypes {
  const require = createRequire(import.meta.url);
  const aelfSdk = require("aelf-sdk") as {
    pbjs: { Root: { fromJSON(schema: unknown): { lookupType(name: string): ProtobufType } } };
  };
  const root = aelfSdk.pbjs.Root.fromJSON({
    nested: {
      Hash: { fields: { value: { type: "bytes", id: 1 } } },
      Address: { fields: { value: { type: "bytes", id: 1 } } },
      Metadata: { fields: {
        name: { type: "string", id: 1 }, logoUrl: { type: "string", id: 2 },
        description: { type: "string", id: 3 }, socialMedia: { keyType: "string", type: "string", id: 4 }
      } },
      UpdateMetadataInput: { fields: {
        daoId: { type: "Hash", id: 1 }, metadata: { type: "Metadata", id: 2 }
      } },
      ProposalBasicInfo: { fields: {
        daoId: { type: "Hash", id: 1 }, proposalTitle: { type: "string", id: 2 },
        proposalDescription: { type: "string", id: 3 }, forumUrl: { type: "string", id: 4 },
        schemeAddress: { type: "Address", id: 5 }, voteSchemeId: { type: "Hash", id: 6 },
        activeTimePeriod: { type: "int64", id: 7 }, activeStartTime: { type: "int64", id: 8 },
        activeEndTime: { type: "int64", id: 9 }
      } },
      ExecuteTransaction: { fields: {
        contractMethodName: { type: "string", id: 1 }, toAddress: { type: "Address", id: 2 },
        params: { type: "bytes", id: 3 }
      } },
      CreateProposalInput: { fields: {
        proposalBasicInfo: { type: "ProposalBasicInfo", id: 1 }, proposalType: { type: "int32", id: 2 },
        transaction: { type: "ExecuteTransaction", id: 3 }, token: { type: "Hash", id: 4 }
      } },
      CreateTransferProposalInput: { fields: {
        proposalBasicInfo: { type: "ProposalBasicInfo", id: 1 }, symbol: { type: "string", id: 2 },
        amount: { type: "int64", id: 3 }, recipient: { type: "Address", id: 4 }, memo: { type: "string", id: 5 }
      } },
      CreateVetoProposalInput: { fields: {
        proposalBasicInfo: { type: "ProposalBasicInfo", id: 1 }, vetoProposalId: { type: "Hash", id: 2 }
      } }
    }
  });
  return {
    updateMetadataInput: root.lookupType("UpdateMetadataInput"),
    createProposalInput: root.lookupType("CreateProposalInput"),
    createTransferProposalInput: root.lookupType("CreateTransferProposalInput"),
    createVetoProposalInput: root.lookupType("CreateVetoProposalInput")
  };
}

function proposalBasicInfoMessage(info: DaoProposalBasicInfo): Record<string, unknown> {
  return {
    daoId: hashMessage(info.daoId), proposalTitle: info.proposalTitle,
    proposalDescription: info.proposalDescription, forumUrl: info.forumUrl ?? "",
    schemeAddress: addressMessage(info.schemeAddress), voteSchemeId: hashMessage(info.voteSchemeId),
    activeTimePeriod: info.activeTimePeriod, activeStartTime: info.activeStartTime, activeEndTime: info.activeEndTime
  };
}

function decodeProposalContractInput(
  protobuf: DomainProtobufTypes,
  entrypoint: DaoDecodedProposalInput["entrypoint"],
  packed: string
): PublicJsonObject {
  const bytes = Buffer.from(packed, "base64");
  const type = entrypoint === "CreateTransferProposal"
    ? protobuf.createTransferProposalInput
    : entrypoint === "CreateProposal" ? protobuf.createProposalInput : protobuf.createVetoProposalInput;
  const decoded = asRecord(type.decode(bytes), entrypoint);
  const proposalBasicInfo = decodeProposalBasicInfo(decoded.proposalBasicInfo);
  if (entrypoint === "CreateTransferProposal") {
    return {
      proposalBasicInfo,
      symbol: readText(decoded, "symbol"),
      amount: readLong(decoded.amount),
      recipient: decodeAddress(decoded.recipient),
      ...(optionalText(decoded.memo) === undefined ? {} : { memo: optionalText(decoded.memo)! })
    };
  }
  if (entrypoint === "CreateProposal") {
    const transaction = asRecord(decoded.transaction, "transaction");
    return {
      proposalBasicInfo,
      proposalType: readNumber(decoded, "proposalType"),
      transaction: {
        toAddress: decodeAddress(transaction.toAddress),
        contractMethodName: readText(transaction, "contractMethodName"),
        paramsBase64: Buffer.from(transaction.params as Uint8Array).toString("base64")
      },
      token: decodeHash(decoded.token)
    };
  }
  return { proposalBasicInfo, vetoProposalId: decodeHash(decoded.vetoProposalId) };
}

function decodeProposalBasicInfo(value: unknown): DaoProposalBasicInfo {
  const record = asRecord(value, "proposalBasicInfo");
  return {
    daoId: decodeHash(record.daoId), proposalTitle: readText(record, "proposalTitle"),
    proposalDescription: readText(record, "proposalDescription"),
    ...(optionalText(record.forumUrl) === undefined ? {} : { forumUrl: optionalText(record.forumUrl)! }),
    schemeAddress: decodeAddress(record.schemeAddress), voteSchemeId: decodeHash(record.voteSchemeId),
    activeTimePeriod: readLong(record.activeTimePeriod), activeStartTime: readLong(record.activeStartTime),
    activeEndTime: readLong(record.activeEndTime)
  };
}

function hashMessage(value: unknown) { return { value: Buffer.from(String(value), "hex") }; }
function addressMessage(value: string) { return { value: Buffer.from(value, "utf8") }; }
function decodeHash(value: unknown): string { return Buffer.from(asRecord(value, "hash").value as Uint8Array).toString("hex"); }
function decodeAddress(value: unknown): string { return Buffer.from(asRecord(value, "address").value as Uint8Array).toString("utf8"); }
function readLong(value: unknown): string { return String(value); }
function hashBytes(value: Uint8Array): string { return createHash("sha256").update(value).digest("hex"); }
function hashPublic(value: PublicJsonObject): string { return createHash("sha256").update(canonicalizePublicJson(value)).digest("hex"); }
function toParams(value: unknown): Record<string, unknown> { return value === undefined ? {} : asRecord(value, "view params"); }

function asRecord(value: unknown, field: string): Record<string, unknown> {
  if (!isRecord(value)) throw new Error(`${field} must be an object`);
  return value;
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function optionalText(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}
function readText(record: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const value = optionalText(record[key]);
    if (value !== undefined) return value;
  }
  throw new Error(`${keys[0]} is missing`);
}
function readIntegerText(record: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const value = record[key];
    const text = typeof value === "bigint" || typeof value === "number" ? String(value) : value;
    if (typeof text === "string" && /^(?:0|[1-9][0-9]*)$/u.test(text)) return text;
  }
  throw new Error(`${keys[0]} is not an integer amount`);
}
function readHashText(record: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && /^[a-f0-9]{64}$/u.test(value)) return value;
    if (isRecord(value)) {
      const nested = value.value;
      if (typeof nested === "string" && /^[a-f0-9]{64}$/u.test(nested)) return nested;
    }
  }
  throw tokenPrerequisiteError();
}
function readNumber(record: Record<string, unknown>, key: string): number {
  const value = record[key];
  if (!Number.isSafeInteger(value)) throw new Error(`${key} is not an integer`);
  return value as number;
}
function readBoundedInteger(record: Record<string, unknown>, key: string, maximum: number): number {
  const value = readNumber(record, key);
  if (value < 0 || value > maximum) throw new Error(`${key} is out of bounds`);
  return value;
}
function readBoolean(record: Record<string, unknown>, ...keys: string[]): boolean {
  for (const key of keys) if (typeof record[key] === "boolean") return record[key] as boolean;
  throw new Error(`${keys[0]} is not boolean`);
}
function readTimestamp(record: Record<string, unknown>, ...keys: string[]): string {
  const value = readText(record, ...keys);
  if (Number.isNaN(Date.parse(value))) throw new Error(`${keys[0]} is not a timestamp`);
  return new Date(value).toISOString();
}
function hasPositiveAmount(record: Record<string, unknown>): boolean {
  for (const key of ["amount", "voteAmount", "withdrawnAmount"]) {
    const value = record[key];
    if ((typeof value === "string" || typeof value === "number") && /^\d+$/u.test(String(value))) {
      return BigInt(String(value)) > 0n;
    }
  }
  return false;
}

function readSeedSymbolFromBuyLogs(rawDetails: Record<string, unknown>): string {
  const logs = findTransactionLogs(rawDetails, 0);
  for (const entry of logs) {
    if (!isRecord(entry)) continue;
    const name = optionalText(entry.Name) ?? optionalText(entry.name);
    if (name !== "SeedCreated" && name !== "TokenCreated") continue;
    const indexed = Array.isArray(entry.Indexed)
      ? entry.Indexed
      : Array.isArray(entry.indexed)
        ? entry.indexed
        : [];
    const nonIndexed = entry.NonIndexed ?? entry.nonIndexed;
    for (const encoded of [...indexed, nonIndexed]) {
      if (typeof encoded !== "string" || encoded.length === 0 || encoded.length > 8_192) continue;
      const decoded = Buffer.from(encoded, "base64").toString("utf8");
      const match = /SEED-[1-9][0-9]{0,15}/u.exec(decoded);
      if (match !== null) return match[0];
    }
  }
  throw tokenPrerequisiteError();
}

function findTransactionLogs(value: unknown, depth: number): unknown[] {
  if (!isRecord(value) || depth > 3) return [];
  for (const key of ["Logs", "logs"]) {
    if (Array.isArray(value[key])) return value[key] as unknown[];
  }
  for (const key of ["data", "Data", "result", "Result", "transactionResult", "TransactionResult"]) {
    const nested = findTransactionLogs(value[key], depth + 1);
    if (nested.length > 0) return nested;
  }
  return [];
}

function assertTokenPrerequisiteIdentifier(value: string): void {
  if (!/^[A-Za-z0-9._:-]{1,128}$/u.test(value)) throw tokenPrerequisiteError();
}

function assertTransactionId(value: string): void {
  if (!/^[a-f0-9]{64}$/u.test(value)) throw tokenPrerequisiteError();
}

function tokenPrerequisiteError(): Error {
  return new Error("confirmed Token prerequisite chain evidence is invalid");
}
