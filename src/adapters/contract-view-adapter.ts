import {
  createAelfNodeRoutingConfig,
  loadReadProviderEndpointConfig,
  resolveAelfNodeRpcUrl,
  toSanitizedChainReadiness,
  type AelfNodeRoutingConfig,
  type SanitizedChainReadiness
} from "../config/provider-endpoints.js";
import { resolveAelfAddressForChain } from "../domain/address.js";
import type { ChainId } from "../schemas/common.js";
import { GatewayHttpError } from "../schemas/errors.js";
import {
  getOfficialSkillRuntimeReadiness,
  injectedRuntimeReadiness,
  loadOfficialSkillBundle,
  runOfficialSkillWithSignal,
  type ReadProviderRuntimeReadiness
} from "./official-skill-runtime.js";
import { ProviderCircuitBreaker, providerCircuitKey } from "./provider-circuit-breaker.js";

export interface ContractViewProviderInput {
  chainId: ChainId;
  contractAddress: string;
  methodName: string;
  params: Record<string, unknown>;
}

export interface ContractViewProvider {
  viewContract(input: ContractViewProviderInput): Promise<unknown>;
  dispose?(): void;
}

interface AelfNodeSkillResponse {
  ok: boolean;
  data?: unknown;
  error?: { code?: string; httpStatus?: number };
  traceId: string;
}

export interface AelfNodeContractViewSdk {
  callContractView(input: {
    chainId: ChainId;
    rpcUrl: string;
    contractAddress: string;
    methodName: string;
    params: Record<string, unknown>;
  }): Promise<AelfNodeSkillResponse>;
}

export interface OfficialAelfNodeContractViewProviderOptions {
  aelfRpcUrl?: string;
  tdvvRpcUrl?: string;
  routingConfig?: AelfNodeRoutingConfig;
  sdk?: AelfNodeContractViewSdk;
  timeoutMs?: number;
  circuitBreaker?: ProviderCircuitBreaker;
  circuitFailureThreshold?: number;
  circuitOpenDurationMs?: number;
}

export class ContractViewProviderUnavailableError extends Error {
  readonly details?: Record<string, unknown>;

  constructor(message = "Contract view provider unavailable", details?: Record<string, unknown>) {
    super(message);
    this.name = "ContractViewProviderUnavailableError";
    if (details !== undefined) {
      this.details = details;
    }
  }
}

let officialAelfNodeSdkPromise: Promise<AelfNodeContractViewSdk> | undefined;

const officialAelfNodeSdk: AelfNodeContractViewSdk = {
  async callContractView(input) {
    const sdk = await loadOfficialAelfNodeSdk();
    return await sdk.callContractView(input);
  }
};

async function loadOfficialAelfNodeSdk(): Promise<AelfNodeContractViewSdk> {
  officialAelfNodeSdkPromise ??= loadOfficialSkillBundle("aelf-node")
    .then((module) => {
      if (typeof module.callContractView !== "function") {
        throw new Error("Official aelf node SDK is missing callContractView");
      }
      return {
        callContractView: module.callContractView as AelfNodeContractViewSdk["callContractView"]
      };
    });
  return await officialAelfNodeSdkPromise;
}

export class OfficialAelfNodeContractViewProvider implements ContractViewProvider {
  private readonly routingConfig: AelfNodeRoutingConfig;
  private readonly sdk: AelfNodeContractViewSdk;
  private readonly circuitBreaker: ProviderCircuitBreaker;
  private readonly ownsCircuitBreaker: boolean;
  private readonly runtimeReadiness: ReadProviderRuntimeReadiness;

  constructor(options: OfficialAelfNodeContractViewProviderOptions = {}) {
    this.routingConfig =
      options.routingConfig ??
      createAelfNodeRoutingConfig({
        ...(options.aelfRpcUrl === undefined ? {} : { aelfRpcUrl: options.aelfRpcUrl }),
        ...(options.tdvvRpcUrl === undefined ? {} : { tdvvRpcUrl: options.tdvvRpcUrl })
      });
    this.sdk = options.sdk ?? officialAelfNodeSdk;
    this.runtimeReadiness =
      options.sdk === undefined ? getOfficialSkillRuntimeReadiness("aelf-node") : injectedRuntimeReadiness();
    this.ownsCircuitBreaker = options.circuitBreaker === undefined;
    this.circuitBreaker =
      options.circuitBreaker ??
      new ProviderCircuitBreaker({
        timeoutMs: options.timeoutMs ?? 5_000,
        failureThreshold: options.circuitFailureThreshold ?? 3,
        openDurationMs: options.circuitOpenDurationMs ?? 30_000
      });
  }

  async viewContract(input: ContractViewProviderInput): Promise<unknown> {
    const rpcUrl = resolveAelfNodeRpcUrl(this.routingConfig, input.chainId);
    if (rpcUrl === undefined) {
      throw new ContractViewProviderUnavailableError();
    }

    try {
      return await this.circuitBreaker.execute(
        providerCircuitKey("aelf-node", "contract-view", input.chainId),
        async (signal) => {
          const result = await runOfficialSkillWithSignal(
            signal,
            async () =>
              await this.sdk.callContractView({
                chainId: input.chainId,
                rpcUrl,
                contractAddress: input.contractAddress,
                methodName: input.methodName,
                params: input.params
              })
          );
          if (result.ok !== true || result.data === undefined) {
            throw new ContractViewProviderUnavailableError("Contract view provider unavailable", {
              providerCode: result.error?.code ?? "CALL_CONTRACT_VIEW_FAILED"
            });
          }
          return result.data;
        }
      );
    } catch (error) {
      if (error instanceof ContractViewProviderUnavailableError) {
        throw error;
      }
      throw new ContractViewProviderUnavailableError("Contract view provider unavailable", safeErrorDetails(error));
    }
  }

  getReadiness(): SanitizedChainReadiness & { runtime: ReadProviderRuntimeReadiness } {
    const readiness = toSanitizedChainReadiness(this.routingConfig);
    if (this.runtimeReadiness.status === "unavailable") {
      for (const chain of Object.values(readiness.chains)) {
        if (chain.configured) {
          chain.status = "degraded";
        }
      }
    }
    return {
      ...readiness,
      runtime: this.runtimeReadiness
    };
  }

  dispose(): void {
    if (this.ownsCircuitBreaker) {
      this.circuitBreaker.dispose();
    }
  }
}

export function createOfficialAelfNodeContractViewProviderFromEnv(
  env: Record<string, string | undefined> = process.env
): OfficialAelfNodeContractViewProvider | undefined {
  const config = loadReadProviderEndpointConfig(env);
  const hasConfiguredNode =
    resolveAelfNodeRpcUrl(config.node, "AELF") !== undefined ||
    resolveAelfNodeRpcUrl(config.node, "tDVV") !== undefined;
  if (!hasConfiguredNode) {
    return undefined;
  }
  return new OfficialAelfNodeContractViewProvider({
    routingConfig: config.node,
    timeoutMs: config.circuit.timeoutMs,
    circuitFailureThreshold: config.circuit.failureThreshold,
    circuitOpenDurationMs: config.circuit.openDurationMs
  });
}

export class ContractViewAdapter {
  private readonly provider: ContractViewProvider | undefined;
  private readonly ownsProvider: boolean;

  constructor(provider?: ContractViewProvider) {
    this.ownsProvider = provider === undefined;
    this.provider = provider ?? createOfficialAelfNodeContractViewProviderFromEnv();
  }

  async viewContract(input: ContractViewProviderInput): Promise<unknown> {
    if (this.provider === undefined) {
      throw providerUnavailableError();
    }

    try {
      const contractAddress = resolveAelfAddressForChain(input.contractAddress, input.chainId).baseAddress;
      return await this.provider.viewContract({ ...input, contractAddress });
    } catch {
      throw providerUnavailableError();
    }
  }

  dispose(): void {
    if (this.ownsProvider) {
      this.provider?.dispose?.();
    }
  }
}

function providerUnavailableError(): GatewayHttpError {
  return new GatewayHttpError("Contract view provider unavailable", {
    code: "CONTRACT_PROVIDER_UNAVAILABLE",
    statusCode: 503,
    retriable: true
  });
}

function safeErrorDetails(error: unknown): Record<string, unknown> | undefined {
  return error instanceof Error ? { cause: error.name } : undefined;
}
