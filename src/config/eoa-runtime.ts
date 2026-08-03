import { isAbsolute, parse as parsePath } from "node:path";
import { z } from "zod";

export type EoaProviderMode = "mock" | "real";
export type EoaNetwork = "mainnet" | "testnet";

export interface EoaKeystoreConfig {
  network: EoaNetwork;
  walletDir: string;
  walletContextPath: string;
  passwordSource: string;
}

export interface EoaRuntimeConfig {
  providerMode: EoaProviderMode;
  network: EoaNetwork;
  realModeConfigured: boolean;
  keystore?: EoaKeystoreConfig;
}

export interface EoaRuntimeDiagnostics {
  providerMode: EoaProviderMode;
  network: EoaNetwork;
  realModeConfigured: boolean;
}

const eoaRuntimeEnvSchema = z.object({
  EOA_PROVIDER_MODE: z.enum(["mock", "real"]).default("mock"),
  PORTKEY_EOA_NETWORK: z.enum(["mainnet", "testnet"]).default("mainnet"),
  PORTKEY_EOA_WALLET_DIR: z.string().optional(),
  PORTKEY_EOA_WALLET_CONTEXT_PATH: z.string().optional(),
  PORTKEY_EOA_WALLET_PASSWORD_SOURCE: z.string().optional()
});

const envPasswordSourcePattern = /^env:[A-Z_][A-Z0-9_]*$/u;

export function loadEoaRuntimeConfig(
  input: Record<string, string | undefined> = process.env
): EoaRuntimeConfig {
  const parsed = eoaRuntimeEnvSchema.safeParse(input);

  if (!parsed.success) {
    throw new Error(`Invalid EOA runtime configuration: ${formatZodIssues(parsed.error)}`);
  }

  const providerMode = parsed.data.EOA_PROVIDER_MODE;
  const network = parsed.data.PORTKEY_EOA_NETWORK;

  if (providerMode === "mock") {
    return {
      providerMode,
      network,
      realModeConfigured: false
    };
  }

  const validationErrors: string[] = [];
  if (network !== "mainnet") {
    validationErrors.push("PORTKEY_EOA_NETWORK must be mainnet in real mode because the pinned EOA SDK supports mainnet only");
  }
  const walletDir = readRequiredSetting(
    "PORTKEY_EOA_WALLET_DIR",
    parsed.data.PORTKEY_EOA_WALLET_DIR,
    validationErrors
  );
  const walletContextPath = readRequiredSetting(
    "PORTKEY_EOA_WALLET_CONTEXT_PATH",
    parsed.data.PORTKEY_EOA_WALLET_CONTEXT_PATH,
    validationErrors
  );
  const passwordSource = readRequiredSetting(
    "PORTKEY_EOA_WALLET_PASSWORD_SOURCE",
    parsed.data.PORTKEY_EOA_WALLET_PASSWORD_SOURCE,
    validationErrors
  );

  if (walletDir !== undefined) {
    validateAbsoluteLocalPath("PORTKEY_EOA_WALLET_DIR", walletDir, validationErrors);
  }
  if (walletContextPath !== undefined) {
    validateAbsoluteLocalPath("PORTKEY_EOA_WALLET_CONTEXT_PATH", walletContextPath, validationErrors);
  }
  if (passwordSource !== undefined && !envPasswordSourcePattern.test(passwordSource)) {
    validationErrors.push("PORTKEY_EOA_WALLET_PASSWORD_SOURCE must use env:<ENV_VAR_NAME>");
  }

  if (validationErrors.length > 0) {
    throw new Error(`Invalid EOA runtime configuration: ${validationErrors.join("; ")}`);
  }

  return {
    providerMode,
    network,
    realModeConfigured: true,
    keystore: {
      network,
      walletDir: walletDir as string,
      walletContextPath: walletContextPath as string,
      passwordSource: passwordSource as string
    }
  };
}

export function toSafeEoaRuntimeDiagnostics(config: EoaRuntimeConfig): EoaRuntimeDiagnostics {
  return {
    providerMode: config.providerMode,
    network: config.network,
    realModeConfigured: config.realModeConfigured
  };
}

function readRequiredSetting(
  name: string,
  value: string | undefined,
  errors: string[]
): string | undefined {
  const trimmed = value?.trim();
  if (trimmed === undefined || trimmed.length === 0) {
    errors.push(`${name} is required when EOA_PROVIDER_MODE=real`);
    return undefined;
  }

  return trimmed;
}

function validateAbsoluteLocalPath(name: string, value: string, errors: string[]): void {
  if (value.includes("\0")) {
    errors.push(`${name} must not contain null bytes`);
    return;
  }

  if (!isAbsolute(value)) {
    errors.push(`${name} must be an absolute path`);
    return;
  }

  if (value === parsePath(value).root) {
    errors.push(`${name} must not point at the filesystem root`);
  }
}

function formatZodIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => {
      const path = issue.path.length > 0 ? issue.path.join(".") : "environment";
      return `${path}: ${issue.message}`;
    })
    .join("; ");
}
