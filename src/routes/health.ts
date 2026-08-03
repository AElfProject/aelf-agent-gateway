import type { FastifyInstance } from "fastify";
import { loadEoaRuntimeConfig, toSafeEoaRuntimeDiagnostics } from "../config/eoa-runtime.js";
import type { GatewayConfig } from "../schemas/common.js";
import { gatewayServiceName, gatewayVersion } from "../schemas/common.js";
import { errorEnvelopeSchema } from "../schemas/errors.js";

const healthResponseSchema = {
  type: "object",
  required: ["ok", "traceId", "service", "version", "status", "host", "eoa"],
  properties: {
    ok: { type: "boolean", const: true },
    traceId: { type: "string" },
    service: { type: "string" },
    version: { type: "string" },
    status: { type: "string", enum: ["ok"] },
    host: { type: "string" },
    eoa: {
      type: "object",
      required: ["providerMode", "network", "realModeConfigured"],
      properties: {
        providerMode: { type: "string", enum: ["mock", "real"] },
        network: { type: "string", enum: ["mainnet", "testnet"] },
        realModeConfigured: { type: "boolean" }
      },
      additionalProperties: false
    },
    uptimeSeconds: { type: "number" }
  },
  additionalProperties: false
} as const;

export async function registerHealthRoutes(app: FastifyInstance, config: GatewayConfig): Promise<void> {
  const eoaDiagnostics = toSafeEoaRuntimeDiagnostics(loadEoaRuntimeConfig(process.env));

  app.get(
    "/health",
    {
      schema: {
        tags: ["health"],
        operationId: "getAelfGatewayHealth",
        summary: "Check aelf wallet gateway health.",
        response: {
          200: healthResponseSchema,
          default: errorEnvelopeSchema
        }
      }
    },
    async (request) => ({
      ok: true,
      traceId: request.traceId,
      service: gatewayServiceName,
      version: gatewayVersion,
      status: "ok",
      host: config.host,
      eoa: eoaDiagnostics,
      uptimeSeconds: Math.round(process.uptime())
    })
  );
}
