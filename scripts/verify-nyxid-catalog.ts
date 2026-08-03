import { fileURLToPath } from "node:url";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import type { EoaRuntimeConfig } from "../src/config/eoa-runtime.js";
import type { GatewayPolicyConfig } from "../src/config/policy.js";
import {
  nyxIdRequiredOperationIds,
  validateNyxIdCatalogContract
} from "../src/domain/nyxid-catalog-contract.js";
import type { GatewayConfig } from "../src/schemas/common.js";

const catalogBoundarySampleOperationIds = [
  "getAelfPortfolio",
  "setAelfActiveWallet",
  "getAelfTokenList",
  "getAelfscanBlockDetail",
  "exportAelfAuditEvents",
  "prepareAelfCaRecover",
  "sendAelfGuardianMutation",
  "prepareAelfAwakenSwap",
  "sendAelfDaoVote",
  "sendAelfNftPurchase"
] as const;

export const catalogVerifierGatewayConfig: GatewayConfig = {
  host: "127.0.0.1",
  port: 8_787,
  logLevel: "silent",
  nodeEnv: "test"
};

const catalogVerifierPolicy: GatewayPolicyConfig = {
  requireGatewayBearerToken: false,
  portkeyCaEnabled: false,
  portkeyCaRecoveryEnabled: false,
  portkeyCaGuardianMutationEnabled: false,
  contractWriteEnabled: false,
  contractWriteAllowlist: [],
  storageBackend: "sqlite"
};

const catalogVerifierEoaRuntimeConfig: EoaRuntimeConfig = {
  providerMode: "mock",
  network: "mainnet",
  realModeConfigured: false
};

async function main(): Promise<void> {
  const app = await buildCatalogVerifierApp();

  try {
    await app.ready();
    const response = await app.inject({ method: "GET", url: "/openapi.json" });

    if (response.statusCode !== 200) {
      console.error(`nyxid-catalog: OpenAPI request failed with status ${response.statusCode}`);
      process.exitCode = 1;
      return;
    }

    const result = validateNyxIdCatalogContract(response.json());

    if (result.valid) {
      console.log(
        `nyxid-catalog: validated ${nyxIdRequiredOperationIds.length} required operationIds including ${catalogBoundarySampleOperationIds.join(", ")}; no forbidden operationIds or local UI tools found`
      );
      return;
    }

    for (const line of formatValidationFailures(result)) {
      console.error(line);
    }
    process.exitCode = 1;
  } finally {
    await app.close();
  }
}

export async function buildCatalogVerifierApp(): Promise<FastifyInstance> {
  return withTemporaryVerifierEnv(() =>
    buildApp({
      config: catalogVerifierGatewayConfig,
      policy: catalogVerifierPolicy,
      eoaRuntimeConfig: catalogVerifierEoaRuntimeConfig
    })
  );
}

export function formatValidationFailures(result: ReturnType<typeof validateNyxIdCatalogContract>): string[] {
  const lines: string[] = [];

  if (result.missingRequiredOperationIds.length > 0) {
    lines.push(`nyxid-catalog: missing required operationIds: ${result.missingRequiredOperationIds.join(", ")}`);
  }
  if (result.unexpectedOperationIds.length > 0) {
    lines.push(`nyxid-catalog: unexpected operationIds: ${result.unexpectedOperationIds.join(", ")}`);
  }
  if (result.unexpectedForbiddenOperationIds.length > 0) {
    lines.push(
      `nyxid-catalog: forbidden operationIds exposed: ${result.unexpectedForbiddenOperationIds.join(", ")}`
    );
  }
  if (result.duplicateOperationIds.length > 0) {
    lines.push(`nyxid-catalog: duplicate operationIds: ${result.duplicateOperationIds.join(", ")}`);
  }
  for (const reason of result.unsafeSendAelfTransferReasons) {
    lines.push(`nyxid-catalog: ${reason}`);
  }
  for (const reason of result.unsafeSendAelfContractWriteReasons) {
    lines.push(`nyxid-catalog: ${reason}`);
  }
  for (const reason of result.unsafeSendAelfCaRecoverReasons) {
    lines.push(`nyxid-catalog: ${reason}`);
  }
  for (const reason of result.unsafeSendAelfGuardianMutationReasons) {
    lines.push(`nyxid-catalog: ${reason}`);
  }
  for (const reason of result.unsafeDomainSendReasons) {
    lines.push(`nyxid-catalog: ${reason}`);
  }

  return lines;
}

async function withTemporaryVerifierEnv<T>(callback: () => Promise<T>): Promise<T> {
  const overrides = {
    NODE_ENV: "test",
    EOA_PROVIDER_MODE: "mock",
    PORTKEY_EOA_NETWORK: "mainnet",
    GATEWAY_REQUIRE_BEARER_TOKEN: "false"
  } as const;
  const previousValues = new Map<keyof typeof overrides, string | undefined>();

  for (const [name, value] of Object.entries(overrides) as Array<[keyof typeof overrides, string]>) {
    previousValues.set(name, process.env[name]);
    process.env[name] = value;
  }

  try {
    return await callback();
  } finally {
    for (const [name, previousValue] of previousValues) {
      if (previousValue === undefined) {
        delete process.env[name];
        continue;
      }

      process.env[name] = previousValue;
    }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  void main();
}
