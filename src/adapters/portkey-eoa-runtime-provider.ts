import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fromRawAmount } from "../domain/amount.js";
import {
  AelfAddressError,
  formatAelfAddress,
  parseAelfAddress,
  resolveAelfAddressForChain
} from "../domain/address.js";
import { containsSecretMaterial } from "../domain/secret-redaction.js";
import type { EoaRuntimeConfig, EoaKeystoreConfig, EoaNetwork } from "../config/eoa-runtime.js";
import { GatewayHttpError } from "../schemas/errors.js";
import type {
  AelfTransferSigner,
  EstimatedTransferFee,
  PreparedTransferPayload,
  TransferFeeEstimator,
  TransferSendStatus
} from "../services/transfer-service.js";
import {
  PortkeyEoaAdapterError,
  type PortkeyEoaBalanceInput,
  type PortkeyEoaCreateWalletInput,
  type PortkeyEoaProvider,
  type PortkeyEoaWalletPublicMetadata
} from "./portkey-eoa-adapter.js";
import type { ContractViewProvider, ContractViewProviderInput } from "./contract-view-adapter.js";
import {
  PortfolioProviderUnavailableError,
  type PortfolioProvider,
  type PortfolioProviderInput
} from "./portfolio-adapter.js";
import {
  providerWorkerProtocolVersion,
  type ProviderWorkerRpc,
  type WorkerMethod,
  type WorkerPayloadFor,
  type WorkerResultFor
} from "./provider-worker-contract.js";

export type PortkeyEoaBridgeOperation =
  | "createWallet"
  | "getBalance"
  | "estimateTransferFee"
  | "signAndBroadcastTransfer";

export interface PortkeyEoaBridgeRequest {
  operation: PortkeyEoaBridgeOperation;
  network: EoaNetwork;
  payload: Record<string, unknown>;
}

export interface PortkeyEoaBridgeInvocation {
  command: string;
  args: readonly string[];
  env: NodeJS.ProcessEnv;
  timeoutMs: number;
  request: PortkeyEoaBridgeRequest;
}

export interface PortkeyEoaBridgeRunner {
  run(invocation: PortkeyEoaBridgeInvocation): Promise<unknown>;
}

export type PortkeyEoaRuntimeProviderErrorCode =
  | "PORTKEY_EOA_RUNTIME_NOT_CONFIGURED"
  | "PORTKEY_EOA_RUNTIME_PASSWORD_MISSING"
  | "PORTKEY_EOA_BRIDGE_UNAVAILABLE"
  | "PORTKEY_EOA_BRIDGE_INVALID_RESPONSE";

export class PortkeyEoaRuntimeProviderError extends Error {
  readonly code: PortkeyEoaRuntimeProviderErrorCode;
  readonly retriable: boolean;

  constructor(code: PortkeyEoaRuntimeProviderErrorCode, message: string, retriable: boolean) {
    super(message);
    this.name = "PortkeyEoaRuntimeProviderError";
    this.code = code;
    this.retriable = retriable;
  }
}

export interface PortkeyEoaRuntimeCompatibility {
  packageName: "@portkey/eoa-agent-skills";
  directImport: "available" | "unsupported";
  selectedBridge: "direct_sdk" | "json_process_bridge";
  reasonCode?: string;
  reason?: string;
  exportedKeys?: string[];
}

export type PortkeyEoaModuleImporter = (specifier: string) => Promise<unknown>;

export interface PortkeyEoaRuntimeProviderOptions {
  worker?: ProviderWorkerRpc;
  requestIdFactory?: () => string;
  traceIdFactory?: () => string;
  runner?: PortkeyEoaBridgeRunner;
  command?: string;
  args?: readonly string[];
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
}

const eoaPackageName = "@portkey/eoa-agent-skills";
const defaultBridgeCommand = "portkey-eoa-gateway-bridge";
const defaultBridgeTimeoutMs = 30_000;
const txIdPattern = /^[A-Fa-f0-9]{64}$/u;

class WorkerProviderCallError extends Error {
  constructor(
    readonly code: string,
    readonly retriable: boolean
  ) {
    super("Provider worker request failed");
    this.name = "WorkerProviderCallError";
  }
}

export async function probePortkeyEoaRuntimeCompatibility(
  importer: PortkeyEoaModuleImporter = defaultModuleImporter
): Promise<PortkeyEoaRuntimeCompatibility> {
  try {
    const imported = await importer(eoaPackageName);
    return {
      packageName: eoaPackageName,
      directImport: "available",
      selectedBridge: "direct_sdk",
      exportedKeys: Object.keys(asLooseRecord(imported)).sort()
    };
  } catch (error) {
    const compatibility: PortkeyEoaRuntimeCompatibility = {
      packageName: eoaPackageName,
      directImport: "unsupported",
      selectedBridge: "json_process_bridge",
      reason: "Package direct import is not NodeNext-safe in this service runtime"
    };
    const reasonCode = readErrorCode(error);
    if (reasonCode !== undefined) {
      compatibility.reasonCode = reasonCode;
    }

    return compatibility;
  }
}

export class JsonProcessPortkeyEoaBridgeRunner implements PortkeyEoaBridgeRunner {
  async run(invocation: PortkeyEoaBridgeInvocation): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const child = spawn(invocation.command, [...invocation.args], {
        env: invocation.env,
        stdio: ["pipe", "pipe", "pipe"]
      });
      let stdout = "";
      let stderr = "";
      let settled = false;
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        child.kill("SIGTERM");
      }, invocation.timeoutMs);

      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        stdout += chunk;
      });
      child.stderr.on("data", (chunk: string) => {
        stderr += chunk;
      });
      child.on("error", () => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        reject(bridgeUnavailable());
      });
      child.on("close", (code) => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        if (timedOut) {
          reject(bridgeUnavailable());
          return;
        }
        if (code !== 0) {
          reject(bridgeUnavailable(stderr));
          return;
        }
        try {
          resolve(JSON.parse(stdout));
        } catch {
          reject(bridgeInvalidResponse());
        }
      });
      child.stdin.end(JSON.stringify(invocation.request));
    });
  }
}

export class PortkeyEoaRuntimeProvider
  implements
    PortkeyEoaProvider,
    TransferFeeEstimator,
    AelfTransferSigner,
    PortfolioProvider,
    ContractViewProvider
{
  private readonly worker: ProviderWorkerRpc | undefined;
  private readonly requestIdFactory: () => string;
  private readonly traceIdFactory: () => string;
  private readonly runner: PortkeyEoaBridgeRunner;
  private readonly command: string;
  private readonly args: readonly string[];
  private readonly timeoutMs: number;
  private readonly sourceEnv: NodeJS.ProcessEnv;

  constructor(
    private readonly runtimeConfig: EoaRuntimeConfig,
    options: PortkeyEoaRuntimeProviderOptions = {}
  ) {
    this.worker = options.worker;
    this.requestIdFactory = options.requestIdFactory ?? (() => `request_${randomUUID()}`);
    this.traceIdFactory = options.traceIdFactory ?? (() => `eoa_worker_${randomUUID()}`);
    this.runner = options.runner ?? new JsonProcessPortkeyEoaBridgeRunner();
    this.command = options.command ?? defaultBridgeCommand;
    this.args = options.args ?? [];
    this.timeoutMs = options.timeoutMs ?? defaultBridgeTimeoutMs;
    this.sourceEnv = options.env ?? process.env;
  }

  async createWallet(input: PortkeyEoaCreateWalletInput): Promise<unknown> {
    try {
      if (this.worker !== undefined) {
        const response = await this.requestWorker("provisionWallet", {
          provisioningId: input.provisioningId ?? `provision_${randomUUID()}`,
          walletType: "EOA",
          ...(input.label === undefined ? {} : { label: input.label })
        });
        return normalizeWalletResponse(response);
      }
      const payload: Record<string, unknown> = {
        ownerNyxUserId: input.ownerNyxUserId
      };
      assignDefined(payload, "provisioningId", input.provisioningId);
      assignDefined(payload, "label", input.label);

      const response = await this.invokeBridge("createWallet", payload);
      return normalizeWalletResponse(response);
    } catch (error) {
      throw mapWalletOrBalanceError(error);
    }
  }

  async getBalance(input: PortkeyEoaBalanceInput): Promise<unknown> {
    try {
      if (this.worker !== undefined) {
        const response = await this.requestWorker("getBalance", { ...input });
        return normalizeBalanceResponse(response, input);
      }
      const response = await this.invokeBridge("getBalance", {
        chainId: input.chainId,
        address: input.address,
        symbol: input.symbol
      });
      return normalizeBalanceResponse(response, input);
    } catch (error) {
      throw mapWalletOrBalanceError(error);
    }
  }

  async estimateTransferFee(input: PreparedTransferPayload): Promise<EstimatedTransferFee> {
    try {
      if (this.worker !== undefined) {
        return normalizeFeeResponse(
          await this.requestWorker("estimateTransferFee", { ...input }),
          input.symbol
        );
      }
      const response = await this.invokeBridge("estimateTransferFee", {
        ownerNyxUserId: input.ownerNyxUserId,
        walletId: input.walletId,
        operation: input.operation,
        chainId: input.chainId,
        fromAddress: input.fromAddress,
        toAddress: input.toAddress,
        symbol: input.symbol,
        rawAmount: input.rawAmount,
        memo: input.memo
      });
      return normalizeFeeResponse(response, input.symbol);
    } catch (error) {
      if (error instanceof GatewayHttpError) {
        throw error;
      }
      throw new GatewayHttpError("Transfer fee provider unavailable", {
        code: "TRANSFER_FEE_ESTIMATE_UNAVAILABLE",
        statusCode: 503,
        retriable: true
      });
    }
  }

  async signAndBroadcastTransfer(
    input: PreparedTransferPayload & { storageRef: string; prepareId: string }
  ): Promise<{ txId: string; status?: TransferSendStatus }> {
    try {
      if (this.worker !== undefined) {
        throw new GatewayHttpError("Transfer dispatch must use the durable worker coordinator", {
          code: "TRANSFER_BROADCAST_UNAVAILABLE",
          statusCode: 503,
          retriable: true
        });
      }
      const signerAddress = resolveSignerAddress(input.storageRef, input.fromAddress, input.chainId);
      const response = await this.invokeBridge("signAndBroadcastTransfer", {
        prepareId: input.prepareId,
        ownerNyxUserId: input.ownerNyxUserId,
        walletId: input.walletId,
        operation: input.operation,
        chainId: input.chainId,
        fromAddress: input.fromAddress,
        toAddress: input.toAddress,
        symbol: input.symbol,
        rawAmount: input.rawAmount,
        memo: input.memo,
        storageRef: input.storageRef,
        signerAddress
      });
      return normalizeSignerResponse(response);
    } catch (error) {
      if (error instanceof GatewayHttpError) {
        throw error;
      }
      throw new GatewayHttpError("Transfer signer provider unavailable", {
        code: "TRANSFER_BROADCAST_UNAVAILABLE",
        statusCode: 503,
        retriable: true
      });
    }
  }

  async getPortfolio(input: PortfolioProviderInput): Promise<unknown> {
    if (this.worker === undefined) {
      throw new PortfolioProviderUnavailableError("Portfolio provider unavailable");
    }
    try {
      return await this.requestWorker("getPortfolio", { ...input });
    } catch {
      throw new PortfolioProviderUnavailableError("Portfolio provider unavailable");
    }
  }

  async viewContract(input: ContractViewProviderInput): Promise<unknown> {
    if (this.worker === undefined) {
      throw new GatewayHttpError("Contract view provider unavailable", {
        code: "CONTRACT_VIEW_PROVIDER_UNAVAILABLE",
        statusCode: 503,
        retriable: true
      });
    }
    const result = await this.requestWorker("viewContract", { ...input });
    return result.value;
  }

  private async requestWorker<M extends WorkerMethod>(
    method: M,
    payload: WorkerPayloadFor<M>
  ): Promise<WorkerResultFor<M>> {
    const worker = this.worker;
    if (worker === undefined) {
      throw new WorkerProviderCallError("WORKER_UNAVAILABLE", true);
    }
    let response;
    try {
      response = await worker.request({
        version: providerWorkerProtocolVersion,
        requestId: normalizeIdentifier(this.requestIdFactory()),
        traceId: normalizeIdentifier(this.traceIdFactory()),
        method,
        payload
      } as never);
    } catch {
      throw new WorkerProviderCallError("WORKER_UNAVAILABLE", true);
    }
    if (!response.ok) {
      throw new WorkerProviderCallError(response.error.code, response.error.retriable);
    }
    return response.result as WorkerResultFor<M>;
  }

  private async invokeBridge(
    operation: PortkeyEoaBridgeOperation,
    payload: Record<string, unknown>
  ): Promise<unknown> {
    const keystore = this.requireKeystore();
    const env = this.buildBridgeEnv(keystore);
    const response = await this.runner.run({
      command: this.command,
      args: this.args,
      env,
      timeoutMs: this.timeoutMs,
      request: {
        operation,
        network: keystore.network,
        payload
      }
    });

    return unwrapBridgeEnvelope(response);
  }

  private requireKeystore(): EoaKeystoreConfig {
    if (
      this.runtimeConfig.providerMode !== "real" ||
      !this.runtimeConfig.realModeConfigured ||
      this.runtimeConfig.keystore === undefined
    ) {
      throw new PortkeyEoaRuntimeProviderError(
        "PORTKEY_EOA_RUNTIME_NOT_CONFIGURED",
        "Portkey EOA real mode is not configured",
        true
      );
    }

    return this.runtimeConfig.keystore;
  }

  private buildBridgeEnv(keystore: EoaKeystoreConfig): NodeJS.ProcessEnv {
    const password = this.resolveWalletPassword(keystore.passwordSource);
    const bridgeEnv: NodeJS.ProcessEnv = {
      PATH: this.sourceEnv.PATH,
      HOME: this.sourceEnv.HOME,
      PORTKEY_NETWORK: keystore.network,
      PORTKEY_WALLET_DIR: keystore.walletDir,
      PORTKEY_SKILL_WALLET_CONTEXT_PATH: keystore.walletContextPath,
      PORTKEY_WALLET_PASSWORD: password
    };

    return bridgeEnv;
  }

  private resolveWalletPassword(passwordSource: string): string {
    const envName = /^env:(?<name>[A-Z_][A-Z0-9_]*)$/u.exec(passwordSource)?.groups?.name;
    const password = envName === undefined ? undefined : this.sourceEnv[envName]?.trim();
    if (password === undefined || password.length === 0) {
      throw new PortkeyEoaRuntimeProviderError(
        "PORTKEY_EOA_RUNTIME_PASSWORD_MISSING",
        "Portkey EOA wallet password source is unavailable",
        true
      );
    }

    return password;
  }
}

async function defaultModuleImporter(specifier: string): Promise<unknown> {
  return import(specifier);
}

function normalizeWalletResponse(response: unknown): PortkeyEoaWalletPublicMetadata {
  assertNoSecretMaterialForAdapter(response);
  const record = assertRecordForAdapter(response, "Wallet bridge response must be an object");
  const explicitBaseAddress = readOptionalString(record, "baseAddress", "base_address");
  const address = readOptionalString(record, "address");
  const baseAddress = explicitBaseAddress ?? readBaseAddress(address);
  if (baseAddress === undefined) {
    throw invalidAdapterResponse("Wallet bridge response is missing baseAddress");
  }

  const providerWalletId =
    readOptionalString(record, "providerWalletId", "providerRef", "walletId", "id") ?? baseAddress;
  const aelfAddress =
    readOptionalAddress(record, "aelfAddress", "AELF") ?? readAddressFromMap(record, "AELF") ?? formatAelfAddress(baseAddress, "AELF");
  const tdvvAddress =
    readOptionalAddress(record, "tdvvAddress", "tDVV") ?? readAddressFromMap(record, "tDVV") ?? formatAelfAddress(baseAddress, "tDVV");
  const storageRef =
    readOptionalString(record, "storageRef", "storage_ref") ??
    `portkey-eoa://wallets/${providerWalletId}`;

  return {
    providerWalletId,
    baseAddress,
    aelfAddress,
    tdvvAddress,
    storageRef
  };
}

function normalizeBalanceResponse(response: unknown, input: PortkeyEoaBalanceInput): Record<string, unknown> {
  assertNoSecretMaterialForAdapter(response);
  const record = assertRecordForAdapter(response, "Balance bridge response must be an object");
  const rawAmount = readOptionalString(record, "rawAmount", "raw_amount", "balance");
  const decimals = readOptionalInteger(record, "decimals");
  if (rawAmount === undefined) {
    throw invalidAdapterResponse("Balance bridge response is missing rawAmount");
  }
  if (decimals === undefined) {
    throw invalidAdapterResponse("Balance bridge response is missing decimals");
  }

  return {
    chainId: input.chainId,
    address: input.address,
    symbol: input.symbol,
    rawAmount,
    decimals
  };
}

function normalizeFeeResponse(response: unknown, fallbackSymbol: string): EstimatedTransferFee {
  assertNoSecretMaterialForGateway(
    response,
    "Transfer fee provider returned unsafe material",
    "TRANSFER_FEE_ESTIMATE_INVALID_RESPONSE",
    false
  );
  const record = assertRecordForGateway(
    response,
    "Transfer fee provider returned an invalid response",
    "TRANSFER_FEE_ESTIMATE_INVALID_RESPONSE"
  );
  const symbol = readOptionalString(record, "symbol") ?? fallbackSymbol;
  const decimals = readOptionalInteger(record, "decimals") ?? 8;
  const rawAmount =
    readOptionalString(record, "rawAmount", "raw_amount") ??
    readFeeRecordRawAmount(record, symbol) ??
    readIntegerLikeString(record.amount);

  if (rawAmount === undefined || !/^(0|[1-9][0-9]*)$/u.test(rawAmount)) {
    throw new GatewayHttpError("Transfer fee provider returned an invalid response", {
      code: "TRANSFER_FEE_ESTIMATE_INVALID_RESPONSE",
      statusCode: 502,
      retriable: true
    });
  }

  return {
    symbol,
    amount: fromRawAmount(rawAmount, decimals),
    rawAmount,
    decimals
  };
}

function normalizeSignerResponse(response: unknown): { txId: string; status?: TransferSendStatus } {
  assertNoSecretMaterialForGateway(
    stripKnownPublicTransactionFields(response),
    "Transfer signer returned unsafe material",
    "TRANSFER_SIGNER_INVALID_RESPONSE",
    false
  );
  const record = assertRecordForGateway(
    response,
    "Transfer signer returned an invalid response",
    "TRANSFER_SIGNER_INVALID_RESPONSE"
  );
  const txId = readOptionalString(record, "txId", "transactionId", "transaction_id");
  if (txId === undefined || !txIdPattern.test(txId)) {
    throw new GatewayHttpError("Transfer signer returned an invalid transaction id", {
      code: "TRANSFER_SIGNER_INVALID_RESPONSE",
      statusCode: 502,
      retriable: true
    });
  }

  const result: { txId: string; status?: TransferSendStatus } = { txId };
  const status = normalizeTransferStatus(readOptionalString(record, "status"));
  if (status !== undefined) {
    result.status = status;
  }

  return result;
}

function stripKnownPublicTransactionFields(response: unknown): unknown {
  if (!isRecord(response)) {
    return response;
  }

  const copy: Record<string, unknown> = { ...response };
  delete copy.txId;
  delete copy.transactionId;
  delete copy.transaction_id;
  return copy;
}

function unwrapBridgeEnvelope(response: unknown): unknown {
  if (!isRecord(response)) {
    return response;
  }

  if (response.status === "success" && "data" in response) {
    return response.data;
  }

  return response;
}

function resolveSignerAddress(
  storageRef: string,
  fromAddress: string,
  chainId: PreparedTransferPayload["chainId"]
): string {
  const parsedFromAddress = resolveAelfAddressForChain(fromAddress, chainId).baseAddress;
  try {
    const url = new URL(storageRef);
    if (url.protocol !== "portkey-eoa:") {
      return parsedFromAddress;
    }
    const fromHost = url.host === "wallets" ? url.pathname.replace(/^\/+/u, "") : "";
    const fromPath = /^\/wallets\/(?<address>[^/]+)$/u.exec(url.pathname)?.groups?.address;
    const candidate = fromHost.length > 0 ? fromHost : fromPath;
    if (candidate !== undefined && candidate.length > 0) {
      return parseAelfAddress(candidate).baseAddress;
    }
  } catch {
    return parsedFromAddress;
  }

  return parsedFromAddress;
}

function readBaseAddress(address: string | undefined): string | undefined {
  if (address === undefined) {
    return undefined;
  }

  return parseAelfAddress(address).baseAddress;
}

function readAddressFromMap(record: Record<string, unknown>, chainId: "AELF" | "tDVV"): string | undefined {
  const addresses = record.addresses;
  if (!isRecord(addresses)) {
    return undefined;
  }

  const value = addresses[chainId];
  if (typeof value !== "string" || value.trim().length === 0) {
    return undefined;
  }

  return resolveAelfAddressForChain(value, chainId).address;
}

function readOptionalAddress(
  record: Record<string, unknown>,
  key: string,
  chainId: "AELF" | "tDVV"
): string | undefined {
  const value = readOptionalString(record, key);
  if (value === undefined) {
    return undefined;
  }

  return resolveAelfAddressForChain(value, chainId).address;
}

function readFeeRecordRawAmount(record: Record<string, unknown>, symbol: string): string | undefined {
  const fee = record.fee;
  if (!isRecord(fee)) {
    return undefined;
  }

  return readIntegerLikeString(fee[symbol] ?? fee.ELF);
}

function normalizeTransferStatus(value: string | undefined): TransferSendStatus | undefined {
  switch (value?.trim().toUpperCase()) {
    case "CONFIRMED":
    case "MINED":
      return "CONFIRMED";
    case "TX_PENDING":
    case "PENDING":
      return "TX_PENDING";
    case "FAILED":
      return "FAILED";
    case "SENT":
      return "SENT";
    default:
      return undefined;
  }
}

function mapWalletOrBalanceError(error: unknown): PortkeyEoaAdapterError {
  if (error instanceof PortkeyEoaAdapterError) {
    return error;
  }
  if (error instanceof AelfAddressError) {
    return invalidAdapterResponse(error.message);
  }
  if (error instanceof PortkeyEoaRuntimeProviderError) {
    return new PortkeyEoaAdapterError("PORTKEY_EOA_PROVIDER_UNAVAILABLE", "Portkey EOA bridge unavailable", true);
  }
  if (error instanceof WorkerProviderCallError) {
    return new PortkeyEoaAdapterError(
      error.code === "PROVIDER_ERROR"
        ? "PORTKEY_EOA_INVALID_RESPONSE"
        : "PORTKEY_EOA_PROVIDER_UNAVAILABLE",
      error.code === "PROVIDER_ERROR"
        ? "Portkey EOA worker response is invalid"
        : "Portkey EOA worker unavailable",
      error.retriable
    );
  }

  return new PortkeyEoaAdapterError("PORTKEY_EOA_PROVIDER_UNAVAILABLE", "Portkey EOA bridge failed", true);
}

function assertNoSecretMaterialForAdapter(response: unknown): void {
  if (containsSecretMaterial(response)) {
    throw new PortkeyEoaAdapterError("PORTKEY_EOA_SECRET_RESPONSE", "Provider response contains secret material", false);
  }
}

function assertNoSecretMaterialForGateway(
  response: unknown,
  message: string,
  code: string,
  retriable: boolean
): void {
  if (containsSecretMaterial(response)) {
    throw new GatewayHttpError(message, {
      code,
      statusCode: 502,
      retriable
    });
  }
}

function assertRecordForAdapter(value: unknown, message: string): Record<string, unknown> {
  if (!isRecord(value)) {
    throw invalidAdapterResponse(message);
  }

  return value;
}

function assertRecordForGateway(value: unknown, message: string, code: string): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new GatewayHttpError(message, {
      code,
      statusCode: 502,
      retriable: true
    });
  }

  return value;
}

function invalidAdapterResponse(message: string): PortkeyEoaAdapterError {
  return new PortkeyEoaAdapterError("PORTKEY_EOA_INVALID_RESPONSE", message, false);
}

function bridgeUnavailable(_stderr = ""): PortkeyEoaRuntimeProviderError {
  return new PortkeyEoaRuntimeProviderError("PORTKEY_EOA_BRIDGE_UNAVAILABLE", "Portkey EOA bridge unavailable", true);
}

function bridgeInvalidResponse(): PortkeyEoaRuntimeProviderError {
  return new PortkeyEoaRuntimeProviderError("PORTKEY_EOA_BRIDGE_INVALID_RESPONSE", "Portkey EOA bridge response is invalid", true);
}

function readOptionalString(record: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }

  return undefined;
}

function readOptionalInteger(record: Record<string, unknown>, key: string): number | undefined {
  const raw = record[key];
  if (typeof raw === "number" && Number.isInteger(raw)) {
    return raw;
  }
  if (typeof raw === "string" && /^(0|[1-9][0-9]*)$/u.test(raw.trim())) {
    return Number(raw.trim());
  }

  return undefined;
}

function readIntegerLikeString(value: unknown): string | undefined {
  if (typeof value === "string" && /^(0|[1-9][0-9]*)$/u.test(value.trim())) {
    return value.trim();
  }
  if (typeof value === "number" && Number.isInteger(value) && value >= 0) {
    return String(value);
  }

  return undefined;
}

function assignDefined(target: Record<string, unknown>, key: string, value: unknown): void {
  if (value !== undefined) {
    target[key] = value;
  }
}

function readErrorCode(error: unknown): string | undefined {
  if (!isRecord(error) || typeof error.code !== "string") {
    return undefined;
  }

  return error.code;
}

function asLooseRecord(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function normalizeIdentifier(value: string): string {
  const normalized = value.replace(/[^A-Za-z0-9._:-]/gu, "_").slice(0, 128);
  return /^[A-Za-z0-9]/u.test(normalized) ? normalized : `id_${normalized}`.slice(0, 128);
}
