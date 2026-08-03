import { z } from "zod";

export const gatewayServiceName = "aelf-wallet-gateway";
export const gatewayVersion = "0.2.0";

export const chainIdValues = ["AELF", "tDVV"] as const;

export type ChainId = (typeof chainIdValues)[number];

export interface GatewayConfig {
  host: string;
  port: number;
  logLevel: "fatal" | "error" | "warn" | "info" | "debug" | "trace" | "silent";
  nodeEnv: "development" | "test" | "production";
  gatewayBearerToken?: string;
  nyxIdCredentialNodeUrl?: string;
}

const optionalUrlSchema = z
  .string()
  .trim()
  .url()
  .optional()
  .or(z.literal("").transform(() => undefined));

export const GatewayConfigSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  GATEWAY_HOST: z.string().trim().min(1).default("127.0.0.1"),
  GATEWAY_PORT: z.coerce.number().int().min(1).max(65_535).default(8_787),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  GATEWAY_BEARER_TOKEN: z.string().trim().min(1).optional().or(z.literal("").transform(() => undefined)),
  NYXID_CREDENTIAL_NODE_URL: optionalUrlSchema
});

export const chainIdSchema = {
  type: "string",
  enum: chainIdValues
} as const;

export const idempotencyKeySchema = {
  type: "string",
  minLength: 8,
  maxLength: 128,
  pattern: "^[\\x21-\\x7e]+$"
} as const;

export function loadGatewayConfig(input: Record<string, string | undefined> = process.env): GatewayConfig {
  const parsed = GatewayConfigSchema.safeParse(input);

  if (!parsed.success) {
    const reasons = parsed.error.issues
      .map((issue) => {
        const path = issue.path.length > 0 ? issue.path.join(".") : "environment";
        return `${path}: ${issue.message}`;
      })
      .join("; ");

    throw new Error(`Invalid gateway configuration: ${reasons}`);
  }

  const config: GatewayConfig = {
    host: parsed.data.GATEWAY_HOST,
    port: parsed.data.GATEWAY_PORT,
    logLevel: parsed.data.LOG_LEVEL,
    nodeEnv: parsed.data.NODE_ENV
  };

  if (parsed.data.NYXID_CREDENTIAL_NODE_URL !== undefined) {
    config.nyxIdCredentialNodeUrl = parsed.data.NYXID_CREDENTIAL_NODE_URL;
  }
  if (parsed.data.GATEWAY_BEARER_TOKEN !== undefined) {
    config.gatewayBearerToken = parsed.data.GATEWAY_BEARER_TOKEN;
  }

  return config;
}
