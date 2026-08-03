import type { FastifyInstance } from "fastify";
import { chainIdSchema } from "../schemas/common.js";
import { errorEnvelopeSchema } from "../schemas/errors.js";

const supportedChains = [
  {
    chainId: "AELF",
    name: "aelf MainChain",
    network: "mainnet",
    explorer: "AelfScan",
    nativeSymbol: "ELF",
    decimals: 8,
    enabled: true
  },
  {
    chainId: "tDVV",
    name: "aelf Testnet tDVV",
    network: "testnet",
    explorer: "AelfScan",
    nativeSymbol: "ELF",
    decimals: 8,
    enabled: true
  }
] as const;

const chainSchema = {
  type: "object",
  required: ["chainId", "name", "network", "explorer", "nativeSymbol", "decimals", "enabled"],
  properties: {
    chainId: chainIdSchema,
    name: { type: "string" },
    network: { type: "string", enum: ["mainnet", "testnet"] },
    explorer: { type: "string" },
    nativeSymbol: { type: "string" },
    decimals: { type: "integer", minimum: 0 },
    enabled: { type: "boolean" }
  },
  additionalProperties: false
} as const;

const chainsResponseSchema = {
  type: "object",
  required: ["ok", "traceId", "chains"],
  properties: {
    ok: { type: "boolean", const: true },
    traceId: { type: "string" },
    chains: {
      type: "array",
      items: chainSchema
    }
  },
  additionalProperties: false
} as const;

export async function registerChainRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    "/chains",
    {
      schema: {
        tags: ["chains"],
        operationId: "getAelfChains",
        summary: "List supported aelf chains.",
        security: [{ GatewayBearerAuth: [] }],
        response: {
          200: chainsResponseSchema,
          default: errorEnvelopeSchema
        }
      }
    },
    async (request) => ({
      ok: true,
      traceId: request.traceId,
      chains: supportedChains
    })
  );
}
