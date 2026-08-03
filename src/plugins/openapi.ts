import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import type { FastifyInstance, FastifyPluginCallback } from "fastify";
import { approvalDecisionBodySchema, approvalSummarySchema } from "../schemas/approval.js";
import { auditEventPublicOpenApiSchema } from "../schemas/audit.js";
import { balanceResponseSchema } from "../schemas/balance.js";
import { chainIdValues, gatewayVersion } from "../schemas/common.js";
import { errorEnvelopeSchema } from "../schemas/errors.js";
import {
  transferIntentResponseSchema,
  transferPrepareBodySchema,
  transferSendResultSchema
} from "../schemas/transfer.js";
import { walletPublicSchema, walletTypeJsonSchema } from "../schemas/wallet.js";

type SwaggerOptions = NonNullable<Parameters<typeof swagger>[1]>;
type DynamicSwaggerOptions = Extract<SwaggerOptions, { openapi?: unknown }>;
type OpenApiSchemaOrReference = NonNullable<
  NonNullable<NonNullable<DynamicSwaggerOptions["openapi"]>["components"]>["schemas"]
>[string];
type OpenApiSchemaObject = Exclude<OpenApiSchemaOrReference, { $ref: string }>;

const swaggerPlugin = swagger as unknown as FastifyPluginCallback<SwaggerOptions>;

export async function registerOpenApiPlugin(app: FastifyInstance): Promise<void> {
  const swaggerOptions: DynamicSwaggerOptions = {
    openapi: {
      openapi: "3.1.0",
      info: {
        title: "NyxID aelf Wallet Gateway",
        version: gatewayVersion,
        description:
          "Local aelf wallet gateway exposed to NyxID as typed MCP tools. Agent-facing operations never return wallet secrets."
      },
      servers: [{ url: "http://localhost:8787" }],
      tags: [
        { name: "health" },
        { name: "chains" },
        { name: "wallets" },
        { name: "balances" },
        { name: "transfers" },
        { name: "approvals" },
        { name: "transactions" },
        { name: "explorer" },
        { name: "admin" }
      ],
      components: {
        securitySchemes: {
          GatewayBearerAuth: {
            type: "http",
            scheme: "bearer"
          }
        },
        schemas: {
          ErrorEnvelope: errorEnvelopeSchema as unknown as OpenApiSchemaObject,
          ChainId: {
            type: "string",
            enum: [...chainIdValues]
          },
          WalletType: walletTypeJsonSchema as unknown as OpenApiSchemaObject,
          WalletPublic: walletPublicSchema as unknown as OpenApiSchemaObject,
          Balance: balanceResponseSchema as unknown as OpenApiSchemaObject,
          TransferPrepareRequest: transferPrepareBodySchema as unknown as OpenApiSchemaObject,
          TransferIntent: transferIntentResponseSchema as unknown as OpenApiSchemaObject,
          TransferSendResult: transferSendResultSchema as unknown as OpenApiSchemaObject,
          ApprovalDecisionRequest: approvalDecisionBodySchema as unknown as OpenApiSchemaObject,
          ApprovalSummary: approvalSummarySchema as unknown as OpenApiSchemaObject,
          RiskLevel: {
            type: "string",
            enum: ["LOW", "MEDIUM", "HIGH", "CRITICAL", "FORBIDDEN"]
          },
          AuditEventPublic: auditEventPublicOpenApiSchema as unknown as OpenApiSchemaObject
        }
      }
    }
  };

  await app.register(swaggerPlugin, swaggerOptions);

  await app.register(swaggerUi, {
    routePrefix: "/docs",
    staticCSP: true,
    transformStaticCSP: removeHttpAssetUpgrade
  });

  app.get(
    "/openapi.json",
    {
      schema: {
        hide: true
      }
    },
    async (_request, reply) => {
      const document = app.swagger();
      normalizeNyxIdOpenApiContract(document);
      reply.type("application/json").send(document);
    }
  );
}

function removeHttpAssetUpgrade(header: string): string {
  return `${header
    .split(";")
    .map((directive) => directive.trim())
    .filter((directive) => directive.length > 0 && directive !== "upgrade-insecure-requests")
    .join("; ")};`;
}

function normalizeNyxIdOpenApiContract(document: unknown): void {
  if (document === null || typeof document !== "object") {
    return;
  }

  const openApiDocument = document as {
    paths?: {
      "/admin/audit-events"?: {
        get?: {
          parameters?: Array<{
            name?: string;
            in?: string;
            schema?: unknown;
          }>;
          responses?: Record<string, unknown>;
        };
      };
    };
  };
  const auditRoute = openApiDocument.paths?.["/admin/audit-events"]?.get;

  const auditLimitParameter = auditRoute?.parameters?.find(
    (parameter) => parameter.name === "limit" && parameter.in === "query"
  );
  if (auditLimitParameter !== undefined) {
    auditLimitParameter.schema = {
      type: "integer",
      default: 50
    };
  }

  if (auditRoute?.responses?.["200"] !== undefined) {
    auditRoute.responses["200"] = {
      description: "Redacted audit events.",
      content: {
        "application/json": {
          schema: {
            type: "array",
            items: {
              $ref: "#/components/schemas/AuditEventPublic"
            }
          }
        }
      }
    };
  }
}
