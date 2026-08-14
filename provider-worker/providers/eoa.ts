import { createHash } from "node:crypto";
import { chmod, lstat, mkdir, readdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import type {
  PrepareDispatchRequest,
  PreparedDispatchResult,
  RecoveredDispatchResult,
  SubmitDispatchRequest,
  SubmittedDispatchResult,
  WorkerChainId
} from "../../src/adapters/provider-worker-contract.js";
import {
  EncryptedDispatchJournal,
  type WorkerProvisionPublicResult,
  WorkerJournalError
} from "../journal.js";
import { WorkerRpcError } from "../rpc.js";
import {
  isDomainOperation,
  planDomainContractOperation
} from "./domain-contract-planner.js";

export interface PreparedSignedTransaction {
  txId: string;
  signedTransaction: Buffer;
}

export interface EoaWorkerSdk {
  createWallet(input: { provisioningId: string; label?: string }): Promise<unknown>;
  recoverWallet(input: { provisioningId: string }): Promise<unknown | undefined>;
  getBalance(input: { chainId: WorkerChainId; address: string; symbol: string }): Promise<unknown>;
  getTokenList(input: {
    walletId: string;
    chainId: WorkerChainId;
    address: string;
  }): Promise<unknown>;
  getNfts(input: {
    walletId: string;
    chainId: WorkerChainId;
    address: string;
  }): Promise<unknown>;
  estimateTransferFee(input: Record<string, unknown>): Promise<unknown>;
  viewContract(input: {
    chainId: WorkerChainId;
    contractAddress: string;
    methodName: string;
    params: Record<string, unknown>;
  }): Promise<unknown>;
  prepareSignedTransaction(input: PrepareDispatchRequest): Promise<PreparedSignedTransaction>;
  submitSignedTransaction(input: {
    chainId: WorkerChainId;
    signedTransaction: Buffer;
    txId: string;
  }): Promise<{ txId?: string; duplicate?: true }>;
}

export interface EoaWorkerProviderOptions {
  journal: EncryptedDispatchJournal;
  sdk: EoaWorkerSdk;
  now?: () => Date;
  onFailpoint?(point: EoaWorkerFailpoint): void | Promise<void>;
  provisionWaitTimeoutMs?: number;
  provisionPollIntervalMs?: number;
}

export type EoaWorkerFailpoint =
  | "after-provision-create-before-journal"
  | "after-preparation-claim"
  | "after-sign-before-journal"
  | "after-journal-before-response";

interface ProvisionWalletPayload {
  provisioningId: string;
  walletType: "EOA" | "CA";
  label?: string;
}

interface BalancePayload {
  chainId: WorkerChainId;
  address: string;
  symbol: string;
}

interface PortfolioPayload {
  walletId: string;
  chainId: WorkerChainId;
  address: string;
}

interface ViewContractPayload {
  chainId: WorkerChainId;
  contractAddress: string;
  methodName: string;
  params: Record<string, unknown>;
}

type EoaProvisionResult = WorkerProvisionPublicResult & Record<string, unknown>;
type EoaProvisionInProgressResult = {
  provisioningId: string;
  walletType: "EOA";
  status: "PROVISIONING";
  expiresAt: string;
} & Record<string, unknown>;

interface ProvisionInFlight {
  identity: string;
  promise: Promise<EoaProvisionResult | EoaProvisionInProgressResult>;
}

interface PreparationInFlight {
  identity: string;
  promise: Promise<PreparedDispatchResult>;
}

interface SubmissionInFlight {
  identity: string;
  promise: Promise<SubmittedDispatchResult>;
}

const digestPattern = /^[a-f0-9]{64}$/iu;

export class EoaWorkerProvider {
  private readonly now: () => Date;
  private readonly provisionWaitTimeoutMs: number;
  private readonly provisionPollIntervalMs: number;
  private readonly preparations = new Map<string, PreparationInFlight>();
  private readonly submissions = new Map<string, SubmissionInFlight>();
  private readonly provisionsInFlight = new Map<string, ProvisionInFlight>();

  constructor(private readonly options: EoaWorkerProviderOptions) {
    this.now = options.now ?? (() => new Date());
    this.provisionWaitTimeoutMs = options.provisionWaitTimeoutMs ?? 2_000;
    this.provisionPollIntervalMs = options.provisionPollIntervalMs ?? 25;
    assertPositiveDuration(this.provisionWaitTimeoutMs, "provision wait timeout", 30_000);
    assertPositiveDuration(this.provisionPollIntervalMs, "provision poll interval", 1_000);
  }

  async provisionWallet(
    payload: ProvisionWalletPayload
  ): Promise<EoaProvisionResult | EoaProvisionInProgressResult> {
    if (payload.walletType !== "EOA") {
      throw new WorkerRpcError("METHOD_NOT_SUPPORTED", false);
    }
    const identity = JSON.stringify({
      walletType: payload.walletType,
      label: payload.label ?? null
    });
    const inFlight = this.provisionsInFlight.get(payload.provisioningId);
    if (inFlight !== undefined) {
      if (inFlight.identity !== identity) {
        throw new WorkerRpcError("DISPATCH_INTEGRITY_ERROR", false);
      }
      return await inFlight.promise;
    }
    const promise = this.provisionWalletOnce(payload, identity);
    this.provisionsInFlight.set(payload.provisioningId, { identity, promise });
    try {
      return await promise;
    } finally {
      if (this.provisionsInFlight.get(payload.provisioningId)?.promise === promise) {
        this.provisionsInFlight.delete(payload.provisioningId);
      }
    }
  }

  private async provisionWalletOnce(
    payload: ProvisionWalletPayload,
    identity: string
  ): Promise<EoaProvisionResult | EoaProvisionInProgressResult> {
    const identityHash = createHash("sha256").update(identity).digest("hex");
    const claim = await this.options.journal.claimProvision({
      provisioningId: payload.provisioningId,
      identityHash,
      createdAt: this.now()
    });
    if (claim.outcome === "EXISTING") {
      return claim.provision as EoaProvisionResult;
    }
    if (claim.outcome === "IN_PROGRESS") {
      return await this.awaitProvision(payload.provisioningId, claim.identityHash, claim.createdAt);
    }
    const recovered = await this.recoverProvision(
      payload.provisioningId,
      identityHash,
      claim.createdAt
    );
    if (recovered !== undefined) {
      return recovered;
    }
    let output: unknown;
    try {
      output = await this.options.sdk.createWallet({
        provisioningId: payload.provisioningId,
        ...(payload.label === undefined ? {} : { label: payload.label })
      });
    } catch {
      throw new WorkerRpcError("PROVIDER_UNAVAILABLE", true);
    }
    const result = buildProvisionResult(payload.provisioningId, output, claim.createdAt);
    await this.failpoint("after-provision-create-before-journal");
    return await this.options.journal.completeProvision({
      provisioningId: payload.provisioningId,
      identityHash,
      claimToken: claim.claimToken,
      result
    }) as EoaProvisionResult;
  }

  async getProvision(
    provisioningId: string
  ): Promise<EoaProvisionResult | EoaProvisionInProgressResult> {
    try {
      const snapshot = await this.options.journal.inspectProvision(provisioningId);
      if (snapshot.state === "ACTIVE") {
        return snapshot.provision as EoaProvisionResult;
      }
      const recovered = await this.recoverProvision(
        provisioningId,
        snapshot.identityHash,
        snapshot.createdAt
      );
      if (recovered !== undefined) {
        return recovered;
      }
      return inProgressProvision(provisioningId, snapshot.createdAt);
    } catch (error) {
      if (error instanceof WorkerJournalError && error.code === "DISPATCH_NOT_FOUND") {
        throw new WorkerRpcError("RESOURCE_NOT_FOUND", false);
      }
      throw error;
    }
  }

  async getBalance(payload: BalancePayload) {
    const output = await this.callProvider(() => this.options.sdk.getBalance(payload));
    const record = requireRecord(output);
    return {
      chainId: payload.chainId,
      address: payload.address,
      symbol: payload.symbol,
      rawAmount: requireUnsignedInteger(record.rawAmount ?? record.balance),
      decimals: requireDecimals(record.decimals)
    };
  }

  async getPortfolio(payload: PortfolioPayload) {
    const [tokens, nfts] = await Promise.all([
      this.readTokens(payload),
      this.readNfts(payload)
    ]);
    return {
      walletId: payload.walletId,
      chainId: payload.chainId,
      address: payload.address,
      tokens,
      nfts,
      updatedAt: this.now().toISOString()
    };
  }

  async getTokenList(payload: PortfolioPayload) {
    const tokens = await this.readTokens(payload);
    return {
      walletId: payload.walletId,
      chainId: payload.chainId,
      address: payload.address,
      tokens,
      updatedAt: this.now().toISOString()
    };
  }

  async estimateTransferFee(payload: Record<string, unknown>) {
    const output = await this.callProvider(() => this.options.sdk.estimateTransferFee(payload));
    const record = requireRecord(output);
    const symbol = requirePublicText(record.symbol ?? payload.symbol, "fee symbol");
    const decimals = record.decimals === undefined ? 8 : requireDecimals(record.decimals);
    const rawAmount = requireUnsignedInteger(record.rawAmount ?? readFeeAmount(record, symbol));
    return {
      symbol,
      amount: formatAmount(rawAmount, decimals),
      rawAmount,
      decimals
    };
  }

  async viewContract(payload: ViewContractPayload) {
    const value = await this.callProvider(() => this.options.sdk.viewContract(payload));
    return { value };
  }

  async prepareDispatch(request: PrepareDispatchRequest): Promise<PreparedDispatchResult> {
    if (request.walletType !== "EOA") {
      throw new WorkerRpcError("METHOD_NOT_SUPPORTED", false);
    }
    const identity = preparationIdentity(request);
    const inFlight = this.preparations.get(request.dispatchRef);
    if (inFlight !== undefined) {
      if (inFlight.identity !== identity) {
        throw new WorkerRpcError("DISPATCH_INTEGRITY_ERROR", false);
      }
      return await inFlight.promise;
    }

    const promise = this.prepareDispatchOnce(request);
    this.preparations.set(request.dispatchRef, { identity, promise });
    try {
      return await promise;
    } finally {
      if (this.preparations.get(request.dispatchRef)?.promise === promise) {
        this.preparations.delete(request.dispatchRef);
      }
    }
  }

  async submitDispatch(request: SubmitDispatchRequest): Promise<SubmittedDispatchResult> {
    const identity = submissionIdentity(request);
    const inFlight = this.submissions.get(request.dispatchRef);
    if (inFlight !== undefined) {
      if (inFlight.identity !== identity) {
        throw new WorkerRpcError("DISPATCH_INTEGRITY_ERROR", false);
      }
      return await inFlight.promise;
    }
    const promise = this.submitDispatchOnce(request);
    this.submissions.set(request.dispatchRef, { identity, promise });
    try {
      return await promise;
    } finally {
      if (this.submissions.get(request.dispatchRef)?.promise === promise) {
        this.submissions.delete(request.dispatchRef);
      }
    }
  }

  async getDispatch(dispatchRef: string): Promise<RecoveredDispatchResult> {
    return await this.options.journal.getPublic(dispatchRef);
  }

  private async prepareDispatchOnce(
    request: PrepareDispatchRequest
  ): Promise<PreparedDispatchResult> {
    const claim = await this.options.journal.claimPreparation({
      dispatchRef: request.dispatchRef,
      prepareId: request.prepareId,
      payloadHash: request.payloadHash,
      walletRef: request.walletRef,
      operation: request.operation,
      chainId: request.chainId,
      createdAt: this.now()
    });
    if (claim.outcome === "EXISTING") {
      return claim.prepared;
    }
    await this.failpoint("after-preparation-claim");

    let signed: PreparedSignedTransaction;
    try {
      signed = await this.options.sdk.prepareSignedTransaction(request);
    } catch (error) {
      if (error instanceof WorkerRpcError) {
        throw error;
      }
      throw new WorkerRpcError("PROVIDER_ERROR", false);
    }
    try {
      if (!digestPattern.test(signed.txId) || signed.signedTransaction.byteLength === 0) {
        throw new WorkerRpcError("PROVIDER_ERROR", false);
      }
      await this.failpoint("after-sign-before-journal");
      const signedDigest = createHash("sha256").update(signed.signedTransaction).digest("hex");
      const prepared = await this.options.journal.persistSigned({
        dispatchRef: request.dispatchRef,
        prepareId: request.prepareId,
        payloadHash: request.payloadHash,
        walletRef: request.walletRef,
        operation: request.operation,
        chainId: request.chainId,
        txId: signed.txId,
        signedDigest,
        signedTransaction: signed.signedTransaction,
        createdAt: this.now()
      }, claim.claimToken);
      await this.failpoint("after-journal-before-response");
      return prepared;
    } finally {
      signed.signedTransaction.fill(0);
    }
  }

  private async submitDispatchOnce(
    request: SubmitDispatchRequest
  ): Promise<SubmittedDispatchResult> {
    const loaded = await this.options.journal.loadSigned(request);
    try {
      if (loaded.record.state !== "SUBMITTED") {
        let result: { txId?: string; duplicate?: true };
        try {
          result = await this.options.sdk.submitSignedTransaction({
            chainId: loaded.record.chainId,
            signedTransaction: loaded.signedTransaction,
            txId: loaded.record.txId
          });
        } catch {
          throw new WorkerRpcError("PROVIDER_UNAVAILABLE", true);
        }
        if (
          result.duplicate !== true &&
          (result.txId === undefined || result.txId.toLowerCase() !== loaded.record.txId)
        ) {
          throw new WorkerRpcError("DISPATCH_INTEGRITY_ERROR", false);
        }
        await this.options.journal.markSubmitted(request, this.now());
      }
      return {
        dispatchRef: loaded.record.dispatchRef,
        txId: loaded.record.txId,
        signedDigest: loaded.record.signedDigest,
        state: "SUBMITTED"
      };
    } finally {
      loaded.signedTransaction.fill(0);
    }
  }

  private async readTokens(payload: PortfolioPayload): Promise<unknown[]> {
    const output = await this.callProvider(() => this.options.sdk.getTokenList(payload));
    const record = requireRecord(output);
    const values = Array.isArray(record.tokens)
      ? record.tokens
      : Array.isArray(record.data)
        ? record.data
        : undefined;
    if (values === undefined) {
      throw new WorkerRpcError("PROVIDER_ERROR", false);
    }
    if (values.length > 100) {
      throw new WorkerRpcError("PROVIDER_ERROR", false);
    }
    return values.map((value) => {
      const token = requireRecord(value);
      const normalized: Record<string, unknown> = {
        symbol: requirePublicText(token.symbol, "token symbol"),
        balanceRaw: requireUnsignedInteger(
          token.balanceRaw ?? token.rawAmount ?? token.balance
        ),
        decimals: requireDecimals(token.decimals)
      };
      const contractAddress = readOptionalPublicText(
        token.contractAddress ?? token.tokenContractAddress
      );
      if (contractAddress !== undefined) {
        normalized.contractAddress = contractAddress;
      }
      return normalized;
    });
  }

  private async readNfts(payload: PortfolioPayload): Promise<unknown[]> {
    const output = await this.callProvider(() => this.options.sdk.getNfts(payload));
    const record = requireRecord(output);
    const values = Array.isArray(record.nfts)
      ? record.nfts
      : Array.isArray(record.data)
        ? record.data
        : undefined;
    if (values === undefined || values.length > 100) {
      throw new WorkerRpcError("PROVIDER_ERROR", false);
    }
    return values.map((value) => {
      const nft = requireRecord(value);
      return {
        collection: requirePublicText(nft.collection ?? nft.collectionName, "NFT collection"),
        tokenId: requirePublicText(nft.tokenId, "NFT token ID"),
        amountRaw: requireUnsignedInteger(nft.amountRaw ?? nft.balance)
      };
    });
  }

  private async recoverProvision(
    provisioningId: string,
    identityHash: string,
    createdAt: string
  ): Promise<EoaProvisionResult | undefined> {
    let output: unknown | undefined;
    try {
      output = await this.options.sdk.recoverWallet({ provisioningId });
    } catch {
      throw new WorkerRpcError("PROVIDER_UNAVAILABLE", true);
    }
    if (output === undefined) {
      return undefined;
    }
    const result = buildProvisionResult(provisioningId, output, createdAt);
    return await this.options.journal.recoverProvision({
      provisioningId,
      identityHash,
      result
    }) as EoaProvisionResult;
  }

  private async awaitProvision(
    provisioningId: string,
    identityHash: string,
    createdAt: string
  ): Promise<EoaProvisionResult | EoaProvisionInProgressResult> {
    const deadline = Date.now() + this.provisionWaitTimeoutMs;
    while (true) {
      const recovered = await this.recoverProvision(provisioningId, identityHash, createdAt);
      if (recovered !== undefined) {
        return recovered;
      }
      const snapshot = await this.options.journal.inspectProvision(provisioningId);
      if (snapshot.state === "ACTIVE") {
        return snapshot.provision as EoaProvisionResult;
      }
      if (snapshot.identityHash !== identityHash) {
        throw new WorkerRpcError("DISPATCH_INTEGRITY_ERROR", false);
      }
      if (Date.now() >= deadline) {
        return inProgressProvision(provisioningId, createdAt);
      }
      await delay(Math.min(this.provisionPollIntervalMs, Math.max(1, deadline - Date.now())));
    }
  }

  private async callProvider<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error) {
      if (error instanceof WorkerRpcError) {
        throw error;
      }
      throw new WorkerRpcError("PROVIDER_UNAVAILABLE", true);
    }
  }

  private async failpoint(point: EoaWorkerFailpoint): Promise<void> {
    await this.options.onFailpoint?.(point);
  }
}

export interface PortkeyEoaSdkOptions {
  network: "mainnet";
  walletPasswordSource: string;
  walletDir: string;
  walletContextPath: string;
  rpcUrls: Readonly<Record<WorkerChainId, string>>;
  environment?: NodeJS.ProcessEnv;
  production?: boolean;
  moduleImporter?: (specifier: string) => Promise<unknown>;
}

interface PortkeyEoaModule {
  getConfig(network?: string): unknown;
  createWallet(config: unknown, input: Record<string, unknown>): Promise<unknown>;
  listWallets(config: unknown): Promise<unknown>;
  getTokenList(config: unknown, input: Record<string, unknown>): Promise<unknown>;
  getNFTCollections(config: unknown, input: Record<string, unknown>): Promise<unknown>;
  getNFTItems(config: unknown, input: Record<string, unknown>): Promise<unknown>;
  resolvePrivateKey(input: Record<string, unknown>): string;
}

interface AelfConstructor {
  new (provider: unknown): {
    chain: {
      contractAt(address: string, wallet: unknown): Promise<Record<string, unknown>>;
      getChainStatus(): Promise<Record<string, unknown>>;
      sendTransaction(rawTransaction: string): Promise<Record<string, unknown>>;
    };
  };
  providers: { HttpProvider: new (url: string, timeout?: number) => unknown };
  wallet: {
    getWalletByPrivateKey(value: string): { address: string };
    createNewWallet(): { address: string };
  };
  utils: {
    transaction: { getTransactionId(rawTransaction: string): string };
  };
}

interface WorkerAelfRequestConfig {
  url: string;
  method?: string;
  params?: Record<string, unknown>;
}

class WorkerAelfHttpProvider {
  private readonly host: string;

  constructor(host: string, private readonly timeoutMs: number) {
    this.host = host.replace(/\/$/u, "");
  }

  async sendAsync(config: WorkerAelfRequestConfig): Promise<unknown> {
    const method = (config.method ?? "POST").toUpperCase();
    const params = config.params ?? {};
    const endpoint = new URL(`/api/${config.url.replace(/^\/+/, "")}`, `${this.host}/`);
    let body: string | undefined;
    if (method === "GET" || method === "DELETE") {
      for (const [key, value] of Object.entries(params)) {
        if (value !== undefined && value !== null) {
          endpoint.searchParams.set(key, String(value));
        }
      }
    } else {
      body = JSON.stringify(params);
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    timer.unref();
    try {
      const response = await fetch(endpoint, {
        method,
        headers: {
          accept: "text/plain;v=1.0",
          "content-type": "application/json"
        },
        ...(body === undefined ? {} : { body }),
        signal: controller.signal
      });
      const text = await response.text();
      const value = parseNodeResponse(text);
      if (!response.ok) {
        throw value;
      }
      return value;
    } finally {
      clearTimeout(timer);
    }
  }
}

export async function createPortkeyEoaSdk(
  options: PortkeyEoaSdkOptions
): Promise<EoaWorkerSdk> {
  const environment = options.environment ?? process.env;
  const password = resolveEnvironmentSecret(options.walletPasswordSource, environment);
  await ensureOwnerOnlyWalletStorage(
    options.walletDir,
    options.walletContextPath,
    options.production ?? false
  );
  process.env.PORTKEY_WALLET_DIR = options.walletDir;
  process.env.PORTKEY_SKILL_WALLET_CONTEXT_PATH = options.walletContextPath;
  const importer = options.moduleImporter ?? importRuntimeModule;
  const imported = (await importer(
    "@portkey/eoa-agent-skills"
  )) as PortkeyEoaModule;
  const AElf = requireAelfConstructor(await importer("aelf-sdk"));
  const config = imported.getConfig(options.network);
  const resolveTokenContract = createTokenContractResolver(options.rpcUrls);

  return {
    async createWallet(input) {
      const result = await imported.createWallet(config, {
        name: provisioningWalletName(input.provisioningId),
        password,
        redactMnemonic: true
      });
      await ensureOwnerOnlyWalletStorage(
        options.walletDir,
        options.walletContextPath,
        options.production ?? false
      );
      return result;
    },
    async recoverWallet(input) {
      await ensureOwnerOnlyWalletStorage(
        options.walletDir,
        options.walletContextPath,
        options.production ?? false
      );
      const output = await imported.listWallets(config);
      if (!Array.isArray(output)) {
        throw new WorkerRpcError("PROVIDER_ERROR", false);
      }
      const expectedName = provisioningWalletName(input.provisioningId);
      const matches = output.filter(
        (value) => isRecord(value) && value.name === expectedName
      );
      if (matches.length === 0) {
        return undefined;
      }
      if (matches.length !== 1) {
        throw new WorkerRpcError("DISPATCH_INTEGRITY_ERROR", false);
      }
      return {
        address: requirePublicText(matches[0]?.address, "wallet address")
      };
    },
    async getBalance(input) {
      const chainId = requireChainId(input.chainId);
      const address = stripAelfAddress(requirePublicText(input.address, "wallet address"));
      const symbol = requirePublicText(input.symbol, "token symbol");
      const aelf = new AElf(new WorkerAelfHttpProvider(options.rpcUrls[chainId], 30_000));
      const contract = await aelf.chain.contractAt(
        await resolveTokenContract(chainId),
        AElf.wallet.createNewWallet()
      );
      const getBalance = resolveViewContractMethod(contract, "GetBalance");
      const output = requireRecord(await getBalance({ symbol, owner: address }));
      return {
        rawAmount: requireUnsignedInteger(output.balance ?? output.Balance),
        decimals: 8
      };
    },
    async getTokenList(input) {
      return await imported.getTokenList(config, input);
    },
    async getNfts(input) {
      const collectionsOutput = requireRecord(
        await imported.getNFTCollections(config, {
          address: input.address,
          maxResultCount: 20
        })
      );
      const collections = Array.isArray(collectionsOutput.data)
        ? collectionsOutput.data.filter(
            (value) => isRecord(value) &&
              (value.chainId === undefined || value.chainId === input.chainId)
          )
        : undefined;
      if (collections === undefined || collections.length > 20) {
        throw new WorkerRpcError("PROVIDER_ERROR", false);
      }
      const itemGroups = await Promise.all(collections.map(async (value) => {
        const collection = requireRecord(value);
        const symbol = requirePublicText(collection.symbol, "NFT symbol");
        const itemsOutput = requireRecord(await imported.getNFTItems(config, {
          address: input.address,
          symbol,
          maxResultCount: 100
        }));
        if (!Array.isArray(itemsOutput.data)) {
          throw new WorkerRpcError("PROVIDER_ERROR", false);
        }
        return itemsOutput.data
          .filter(
            (item) => isRecord(item) &&
              (item.chainId === undefined || item.chainId === input.chainId)
          )
          .map((item) => {
            const record = requireRecord(item);
            return {
              collection: requirePublicText(
                collection.collectionName ?? collection.symbol,
                "NFT collection"
              ),
              tokenId: requirePublicText(record.tokenId, "NFT token ID"),
              amountRaw: requireUnsignedInteger(record.balance)
            };
          });
      }));
      const nfts = itemGroups.flat();
      if (nfts.length > 100) {
        throw new WorkerRpcError("PROVIDER_ERROR", false);
      }
      return { data: nfts };
    },
    async estimateTransferFee(input) {
      const chainId = requireChainId(input.chainId);
      const address = walletAddressFromRef(requirePublicText(input.fromAddress, "fromAddress"));
      const tokenContractAddress = await resolveTokenContract(chainId);
      const privateKey = imported.resolvePrivateKey({
        address,
        password,
        signerMode: "explicit"
      });
      const wallet = AElf.wallet.getWalletByPrivateKey(privateKey);
      const rpcUrl = options.rpcUrls[chainId];
      const aelf = new AElf(new WorkerAelfHttpProvider(rpcUrl, 30_000));
      const contract = await aelf.chain.contractAt(tokenContractAddress, wallet);
      const method = resolveContractMethod(contract, "Transfer");
      const status = await aelf.chain.getChainStatus();
      const rawTransaction = await method.getSignedTx(
        {
          symbol: input.symbol,
          to: stripAelfAddress(requirePublicText(input.toAddress, "toAddress")),
          amount: input.rawAmount,
          memo: input.memo ?? ""
        },
        {
          height: requireInteger(status.BestChainHeight, "chain height"),
          hash: requirePublicText(status.BestChainHash, "chain hash")
        }
      );
      return await calculateTransactionFee(rpcUrl, rawTransaction);
    },
    async viewContract(input) {
      const aelf = new AElf(
        new WorkerAelfHttpProvider(options.rpcUrls[input.chainId], 30_000)
      );
      const contract = await aelf.chain.contractAt(
        stripAelfAddress(input.contractAddress),
        AElf.wallet.createNewWallet()
      );
      return await resolveViewContractMethod(contract, input.methodName)(input.params);
    },
    async prepareSignedTransaction(input) {
      const privateKey = imported.resolvePrivateKey({
        address: walletAddressFromRef(input.walletRef),
        password,
        signerMode: "explicit"
      });
      const wallet = AElf.wallet.getWalletByPrivateKey(privateKey);
      const rpcUrl = options.rpcUrls[input.chainId];
      const aelf = new AElf(new WorkerAelfHttpProvider(rpcUrl, 30_000));
      const operation = await resolveContractOperation(input, resolveTokenContract);
      const contract = await aelf.chain.contractAt(operation.contractAddress, wallet);
      const method = resolveContractMethod(contract, operation.methodName);
      const status = await aelf.chain.getChainStatus();
      const height = requireInteger(status.BestChainHeight, "chain height");
      const hash = requirePublicText(status.BestChainHash, "chain hash");
      const raw = await method.getSignedTx(operation.params, { height, hash });
      if (typeof raw !== "string" || !/^(?:[a-f0-9]{2})+$/iu.test(raw)) {
        throw new WorkerRpcError("PROVIDER_ERROR", false);
      }
      const txId = AElf.utils.transaction.getTransactionId(raw).toLowerCase();
      if (!digestPattern.test(txId)) {
        throw new WorkerRpcError("PROVIDER_ERROR", false);
      }
      return { txId, signedTransaction: Buffer.from(raw, "hex") };
    },
    async submitSignedTransaction(input) {
      const aelf = new AElf(
        new WorkerAelfHttpProvider(options.rpcUrls[input.chainId], 30_000)
      );
      try {
        const result = await aelf.chain.sendTransaction(input.signedTransaction.toString("hex"));
        if (isDuplicateNodeResponse(result, input.txId)) {
          return { duplicate: true };
        }
        const returnedTxId = readNodeTransactionId(result);
        return returnedTxId === undefined ? {} : { txId: returnedTxId };
      } catch (error) {
        if (isDuplicateNodeResponse(error, input.txId)) {
          return { duplicate: true };
        }
        throw new WorkerRpcError("PROVIDER_UNAVAILABLE", true);
      }
    }
  };
}

async function resolveContractOperation(
  input: PrepareDispatchRequest,
  resolveTokenContract: TokenContractResolver
): Promise<{
  contractAddress: string;
  methodName: string;
  params: Record<string, unknown>;
}> {
  const payload = input.immutablePayload;
  if (input.operation === "TRANSFER") {
    return {
      contractAddress: await resolveTokenContract(input.chainId),
      methodName: "Transfer",
      params: {
        symbol: payload.symbol,
        to: stripAelfAddress(requirePublicText(payload.toAddress, "toAddress")),
        amount: payload.rawAmount,
        memo: payload.memo ?? ""
      }
    };
  }
  if (input.operation === "CONTRACT_WRITE") {
    return {
      contractAddress: stripAelfAddress(
        requirePublicText(payload.contractAddress, "contract address")
      ),
      methodName: requirePublicText(payload.methodName, "method name"),
      params: requireRecord(payload.params)
    };
  }
  if (isDomainOperation(input.operation)) {
    const planned = planDomainContractOperation(input);
    return {
      contractAddress: stripAelfAddress(planned.contractAddress),
      methodName: planned.methodName,
      params: planned.params as Record<string, unknown>
    };
  }
  throw new WorkerRpcError("METHOD_NOT_SUPPORTED", false);
}

type TokenContractResolver = (chainId: WorkerChainId) => Promise<string>;

function createTokenContractResolver(
  rpcUrls: Readonly<Record<WorkerChainId, string>>
): TokenContractResolver {
  const cache = new Map<WorkerChainId, string>();
  return async (chainId) => {
    const cached = cache.get(chainId);
    if (cached !== undefined) {
      return cached;
    }

    let rawAddress: unknown;
    try {
      rawAddress = await new WorkerAelfHttpProvider(rpcUrls[chainId], 30_000).sendAsync({
        url: "contract/systemContractAddressByName",
        method: "GET",
        params: { contractName: "AElf.ContractNames.Token" }
      });
    } catch {
      throw new WorkerRpcError("PROVIDER_UNAVAILABLE", true);
    }
    const address = requirePublicText(rawAddress, "token contract address");
    cache.set(chainId, address);
    return address;
  };
}

function resolveContractMethod(
  contract: Record<string, unknown>,
  methodName: string
): { getSignedTx(params: Record<string, unknown>, block: { height: number; hash: string }): Promise<string> } {
  const capitalized = `${methodName.charAt(0).toUpperCase()}${methodName.slice(1)}`;
  const matchingName = Object.keys(contract).find(
    (candidate) => candidate.toLowerCase() === methodName.toLowerCase()
  );
  const method = contract[methodName] ?? contract[capitalized] ??
    (matchingName === undefined ? undefined : contract[matchingName]);
  if (!isRecord(method) && typeof method !== "function") {
    throw new WorkerRpcError("PROVIDER_ERROR", false);
  }
  const getSignedTx = (method as { getSignedTx?: unknown }).getSignedTx;
  if (typeof getSignedTx !== "function") {
    throw new WorkerRpcError("PROVIDER_ERROR", false);
  }
  const bound = getSignedTx.bind(method) as (
    params: Record<string, unknown>,
    block: { height: number; hash: string }
  ) => Promise<string>;
  return { getSignedTx: bound };
}

function resolveViewContractMethod(
  contract: Record<string, unknown>,
  methodName: string
): (params: Record<string, unknown>) => Promise<unknown> {
  const capitalized = `${methodName.charAt(0).toUpperCase()}${methodName.slice(1)}`;
  const matchingName = Object.keys(contract).find(
    (candidate) => candidate.toLowerCase() === methodName.toLowerCase()
  );
  const method = contract[methodName] ?? contract[capitalized] ??
    (matchingName === undefined ? undefined : contract[matchingName]);
  const call = (method as { call?: unknown } | undefined)?.call;
  if (typeof call !== "function") {
    throw new WorkerRpcError("PROVIDER_ERROR", false);
  }
  return call.bind(method) as (params: Record<string, unknown>) => Promise<unknown>;
}

async function calculateTransactionFee(
  rpcUrl: string,
  rawTransaction: string
): Promise<{ fee: Record<string, number> }> {
  if (!/^(?:[a-f0-9]{2})+$/iu.test(rawTransaction)) {
    throw new WorkerRpcError("PROVIDER_ERROR", false);
  }
  const provider = new WorkerAelfHttpProvider(rpcUrl, 30_000);
  const value = requireRecord(await provider.sendAsync({
    url: "blockChain/calculateTransactionFee",
    method: "POST",
    params: { RawTransaction: rawTransaction }
  }));
  if (
    value.Success !== true ||
    !isRecord(value.TransactionFee) ||
    (value.ResourceFee !== undefined && !isRecord(value.ResourceFee))
  ) {
    throw new WorkerRpcError("PROVIDER_ERROR", false);
  }
  const fee: Record<string, number> = {};
  mergeFeeRecord(fee, value.TransactionFee);
  if (isRecord(value.ResourceFee)) {
    mergeFeeRecord(fee, value.ResourceFee);
  }
  return { fee };
}

function mergeFeeRecord(target: Record<string, number>, source: Record<string, unknown>): void {
  for (const [rawSymbol, amount] of Object.entries(source)) {
    const symbol = requirePublicText(rawSymbol, "fee symbol");
    const normalized = typeof amount === "string" ? Number(amount) : amount;
    if (
      typeof normalized !== "number" ||
      !Number.isSafeInteger(normalized) ||
      normalized < 0
    ) {
      throw new WorkerRpcError("PROVIDER_ERROR", false);
    }
    const aggregate = (target[symbol] ?? 0) + normalized;
    if (!Number.isSafeInteger(aggregate)) {
      throw new WorkerRpcError("PROVIDER_ERROR", false);
    }
    target[symbol] = aggregate;
  }
}

function parseNodeResponse(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

function preparationIdentity(request: PrepareDispatchRequest): string {
  return JSON.stringify({
    dispatchRef: request.dispatchRef,
    prepareId: request.prepareId,
    payloadHash: request.payloadHash.toLowerCase(),
    walletRef: request.walletRef,
    operation: request.operation,
    chainId: request.chainId
  });
}

function submissionIdentity(request: SubmitDispatchRequest): string {
  return JSON.stringify({
    dispatchRef: request.dispatchRef,
    prepareId: request.prepareId,
    payloadHash: request.payloadHash.toLowerCase(),
    txId: request.txId.toLowerCase(),
    signedDigest: request.signedDigest.toLowerCase()
  });
}

function requireRecord(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new WorkerRpcError("PROVIDER_ERROR", false);
  }
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function requirePublicText(value: unknown, _field: string): string {
  if (typeof value !== "string") {
    throw new WorkerRpcError("PROVIDER_ERROR", false);
  }
  const normalized = value.trim();
  if (normalized.length === 0 || normalized.length > 512 || /[\u0000\r\n]/u.test(normalized)) {
    throw new WorkerRpcError("PROVIDER_ERROR", false);
  }
  return normalized;
}

function readOptionalPublicText(value: unknown): string | undefined {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  return requirePublicText(value, "public value");
}

function requireUnsignedInteger(value: unknown): string {
  const normalized = typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? String(value)
    : typeof value === "string"
      ? value.trim()
      : "";
  if (!/^(0|[1-9][0-9]*)$/u.test(normalized)) {
    throw new WorkerRpcError("PROVIDER_ERROR", false);
  }
  return normalized;
}

function requireDecimals(value: unknown): number {
  const parsed = typeof value === "string" ? Number(value) : value;
  if (typeof parsed !== "number" || !Number.isInteger(parsed) || parsed < 0 || parsed > 255) {
    throw new WorkerRpcError("PROVIDER_ERROR", false);
  }
  return parsed;
}

function requireInteger(value: unknown, _field: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    throw new WorkerRpcError("PROVIDER_ERROR", false);
  }
  return value;
}

function requireChainId(value: unknown): WorkerChainId {
  if (value !== "AELF" && value !== "tDVV") {
    throw new WorkerRpcError("PROVIDER_ERROR", false);
  }
  return value;
}

function readFeeAmount(record: Record<string, unknown>, symbol: string): unknown {
  if (!isRecord(record.fee)) {
    return undefined;
  }
  return record.fee[symbol] ?? record.fee.ELF ?? (Object.keys(record.fee).length === 0 ? 0 : undefined);
}

function formatAmount(rawAmount: string, decimals: number): string {
  if (decimals === 0) {
    return rawAmount;
  }
  const padded = rawAmount.padStart(decimals + 1, "0");
  const whole = padded.slice(0, -decimals);
  const fraction = padded.slice(-decimals).replace(/0+$/u, "");
  return fraction.length === 0 ? whole : `${whole}.${fraction}`;
}

function walletAddressFromRef(value: string): string {
  if (!value.includes("://")) {
    return requirePublicText(stripAelfAddress(value), "wallet reference");
  }
  try {
    const url = new URL(value);
    if (url.protocol !== "portkey-eoa:") {
      throw new Error("invalid protocol");
    }
    const address = url.host === "wallets"
      ? url.pathname.replace(/^\/+|\/+$/gu, "")
      : /^\/wallets\/(?<address>[^/]+)$/u.exec(url.pathname)?.groups?.address;
    return requirePublicText(stripAelfAddress(address ?? ""), "wallet reference");
  } catch {
    throw new WorkerRpcError("DISPATCH_INTEGRITY_ERROR", false);
  }
}

function provisioningWalletName(provisioningId: string): string {
  return `nyx-provision-${createHash("sha256").update(provisioningId).digest("hex")}`;
}

function buildProvisionResult(
  provisioningId: string,
  output: unknown,
  createdAt: string
): WorkerProvisionPublicResult {
  const record = requireRecord(output);
  const address = requirePublicText(record.address, "wallet address");
  return {
    provisioningId,
    walletType: "EOA",
    status: "ACTIVE",
    providerRef: address,
    baseAddress: address,
    aelfAddress: `ELF_${address}_AELF`,
    tdvvAddress: `ELF_${address}_tDVV`,
    expiresAt: createdAt
  };
}

function inProgressProvision(
  provisioningId: string,
  createdAt: string
): EoaProvisionInProgressResult {
  return {
    provisioningId,
    walletType: "EOA",
    status: "PROVISIONING",
    expiresAt: createdAt
  };
}

function assertPositiveDuration(value: number, name: string, maximum: number): void {
  if (!Number.isInteger(value) || value <= 0 || value > maximum) {
    throw new Error(`EOA worker ${name} is invalid`);
  }
}

async function delay(milliseconds: number): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, milliseconds));
}

function stripAelfAddress(value: string): string {
  const match = /^ELF_(?<address>[^_]+)_(?:AELF|tDVV)$/u.exec(value);
  return match?.groups?.address ?? value;
}

function resolveEnvironmentSecret(
  source: string,
  environment: Readonly<Record<string, string | undefined>>
): string {
  const match = /^env:(?<name>[A-Z_][A-Z0-9_]*)$/u.exec(source);
  const value = match?.groups?.name === undefined ? undefined : environment[match.groups.name];
  if (value === undefined || value.length === 0) {
    throw new WorkerRpcError("PROVIDER_UNAVAILABLE", true);
  }
  return value;
}

function readNodeTransactionId(value: unknown): string | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const candidate = value.TransactionId ?? value.transactionId ?? value.txId;
  return typeof candidate === "string" && digestPattern.test(candidate)
    ? candidate.toLowerCase()
    : undefined;
}

function isDuplicateNodeResponse(value: unknown, expectedTxId: string): boolean {
  const details = collectNodeErrorDetails(value);
  const explicitCode = details.codes.some((code) =>
    /^(?:alreadyexists|duplicate|duplicatetransaction|transactionalreadyexists|transactionalreadyknown)$/iu.test(
      code.replace(/[^a-z]/giu, "")
    )
  );
  const explicitMessage = details.messages.some((message) =>
    /\b(?:duplicate transaction|transaction(?:\s+(?:0x)?[a-f0-9]{64})? already (?:exists|known)|already known transaction)\b/iu.test(
      message
    )
  );
  if (!explicitCode && !explicitMessage) {
    return false;
  }
  const referencedTxIds = [...details.codes, ...details.messages]
    .flatMap((value) => value.match(/[a-f0-9]{64}/giu) ?? [])
    .map((value) => value.toLowerCase());
  return referencedTxIds.length === 0 || referencedTxIds.every((value) => value === expectedTxId.toLowerCase());
}

async function importRuntimeModule(specifier: string): Promise<unknown> {
  return await import(specifier);
}

function requireAelfConstructor(value: unknown): AelfConstructor {
  if (!isRecord(value) || typeof value.default !== "function") {
    throw new WorkerRpcError("PROVIDER_ERROR", false);
  }
  const constructor = value.default as AelfConstructor;
  if (
    !isRecord(constructor.providers) ||
    typeof constructor.providers.HttpProvider !== "function" ||
    !isRecord(constructor.wallet) ||
    typeof constructor.wallet.getWalletByPrivateKey !== "function" ||
    typeof constructor.wallet.createNewWallet !== "function" ||
    !isRecord(constructor.utils) ||
    !isRecord(constructor.utils.transaction) ||
    typeof constructor.utils.transaction.getTransactionId !== "function"
  ) {
    throw new WorkerRpcError("PROVIDER_ERROR", false);
  }
  return constructor;
}

function collectNodeErrorDetails(value: unknown): { codes: string[]; messages: string[] } {
  const codes: string[] = [];
  const messages: string[] = [];
  const visit = (current: unknown, depth: number): void => {
    if (depth > 2) {
      return;
    }
    if (typeof current === "string") {
      messages.push(current.slice(0, 512));
      return;
    }
    if (current instanceof Error) {
      messages.push(current.message.slice(0, 512));
      return;
    }
    if (!isRecord(current)) {
      return;
    }
    for (const key of ["Code", "code"] as const) {
      if (typeof current[key] === "string") {
        codes.push(current[key].slice(0, 128));
      }
    }
    for (const key of ["Message", "message"] as const) {
      if (typeof current[key] === "string") {
        messages.push(current[key].slice(0, 512));
      }
    }
    for (const key of ["TransactionId", "transactionId", "txId"] as const) {
      if (typeof current[key] === "string") {
        messages.push(current[key].slice(0, 128));
      }
    }
    visit(current.Error, depth + 1);
    visit(current.error, depth + 1);
    visit(current.Data, depth + 1);
    visit(current.data, depth + 1);
  };
  visit(value, 0);
  return { codes, messages };
}

async function ensureOwnerOnlyWalletStorage(
  walletDir: string,
  walletContextPath: string,
  production: boolean
): Promise<void> {
  const normalizedWalletDir = resolve(walletDir);
  const contextParent = dirname(resolve(walletContextPath));
  await ensureOwnerOnlyDirectory(normalizedWalletDir, production);
  await ensureOwnerOnlyDirectory(contextParent, production);

  for (const entry of await readdir(normalizedWalletDir)) {
    await ensureOwnerOnlyFile(resolve(normalizedWalletDir, entry), production);
  }
  await ensureOwnerOnlyFile(resolve(walletContextPath), production, true);
}

async function ensureOwnerOnlyDirectory(path: string, production: boolean): Promise<void> {
  await mkdir(path, { recursive: true, mode: 0o700 });
  const stat = await lstat(path);
  if (!stat.isDirectory() || (production && !isCurrentOwner(stat.uid))) {
    throw new WorkerRpcError("PROVIDER_UNAVAILABLE", true);
  }
  const mode = stat.mode & 0o777;
  if (production && mode !== 0o700) {
    throw new WorkerRpcError("PROVIDER_UNAVAILABLE", true);
  }
  if (!production && mode !== 0o700 && path !== "/tmp") {
    await chmod(path, 0o700);
  }
}

async function ensureOwnerOnlyFile(
  path: string,
  production: boolean,
  optional = false
): Promise<void> {
  let stat;
  try {
    stat = await lstat(path);
  } catch (error) {
    if (optional && isFileSystemError(error, "ENOENT")) {
      return;
    }
    throw new WorkerRpcError("PROVIDER_UNAVAILABLE", true);
  }
  if (!stat.isFile() || (production && !isCurrentOwner(stat.uid))) {
    throw new WorkerRpcError("PROVIDER_UNAVAILABLE", true);
  }
  const mode = stat.mode & 0o777;
  if (production && mode !== 0o600) {
    throw new WorkerRpcError("PROVIDER_UNAVAILABLE", true);
  }
  if (!production && mode !== 0o600) {
    await chmod(path, 0o600);
  }
}

function isCurrentOwner(uid: number): boolean {
  const currentUid = process.getuid?.();
  return currentUid !== undefined && currentUid === uid;
}

function isFileSystemError(error: unknown, code: string): boolean {
  return error !== null && typeof error === "object" && (error as { code?: unknown }).code === code;
}
