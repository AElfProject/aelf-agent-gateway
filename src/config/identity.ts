import { isIP } from "node:net";

export const nyxIdIdentityModeValues = ["jwt", "trusted_headers"] as const;
export type NyxIdIdentityMode = (typeof nyxIdIdentityModeValues)[number];

export interface NyxIdIdentityConfig {
  mode: NyxIdIdentityMode;
  jwksUrl?: string;
  issuer?: string;
  audience?: string;
  requiredDelegationScope?: string;
  adminSubjectIds: ReadonlySet<string>;
}

type RuntimeEnvironment = "development" | "test" | "production";

const identityModeSet = new Set<string>(nyxIdIdentityModeValues);

export function loadNyxIdIdentityConfig(
  input: Record<string, string | undefined> = process.env
): NyxIdIdentityConfig {
  const nodeEnv = readRuntimeEnvironment(input.NODE_ENV);
  const mode = readIdentityMode(input.NYXID_IDENTITY_MODE, nodeEnv);
  const adminSubjectIds = parseAdminSubjectIds(input.GATEWAY_ADMIN_NYX_USER_IDS);

  if (mode === "trusted_headers") {
    const config = { mode, adminSubjectIds } as const;
    assertNyxIdIdentityRuntimeAllowed(config, {
      nodeEnv,
      host: input.GATEWAY_HOST ?? "127.0.0.1"
    });
    return config;
  }

  const errors: string[] = [];
  const jwksUrl = readRequiredSetting("NYXID_JWKS_URL", input.NYXID_JWKS_URL, errors);
  const issuer = readRequiredSetting("NYXID_ISSUER", input.NYXID_ISSUER, errors);
  const audience = readRequiredSetting("NYXID_AUDIENCE", input.NYXID_AUDIENCE, errors);
  const requiredDelegationScope = readRequiredSetting(
    "NYXID_REQUIRED_DELEGATION_SCOPE",
    input.NYXID_REQUIRED_DELEGATION_SCOPE,
    errors
  );

  if (jwksUrl !== undefined) {
    validateJwksUrl(jwksUrl, errors);
  }

  if (errors.length > 0) {
    throw new Error(`Invalid NyxID identity configuration: ${errors.join("; ")}`);
  }

  return {
    mode,
    jwksUrl: jwksUrl as string,
    issuer: issuer as string,
    audience: audience as string,
    requiredDelegationScope: requiredDelegationScope as string,
    adminSubjectIds
  };
}

export function assertNyxIdIdentityRuntimeAllowed(
  config: NyxIdIdentityConfig,
  runtime: { nodeEnv: RuntimeEnvironment; host: string }
): void {
  if (config.mode === "trusted_headers") {
    assertTrustedHeadersAllowed(runtime.nodeEnv, runtime.host);
  }
}

function readRuntimeEnvironment(value: string | undefined): RuntimeEnvironment {
  const normalized = value?.trim() ?? "development";
  if (normalized === "development" || normalized === "test" || normalized === "production") {
    return normalized;
  }

  throw new Error("Invalid NyxID identity configuration: NODE_ENV must be development, test, or production");
}

function readIdentityMode(
  value: string | undefined,
  nodeEnv: RuntimeEnvironment
): NyxIdIdentityMode {
  const normalized = value?.trim() ?? (nodeEnv === "production" ? "jwt" : "trusted_headers");
  if (identityModeSet.has(normalized)) {
    return normalized as NyxIdIdentityMode;
  }

  throw new Error(
    "Invalid NyxID identity configuration: NYXID_IDENTITY_MODE must be jwt or trusted_headers"
  );
}

function assertTrustedHeadersAllowed(nodeEnv: RuntimeEnvironment, host: string): void {
  if (nodeEnv === "production") {
    throw new Error(
      "Invalid NyxID identity configuration: trusted_headers is allowed only in non-production loopback development"
    );
  }

  if (!isLoopbackHost(host)) {
    throw new Error(
      "Invalid NyxID identity configuration: trusted_headers requires a loopback GATEWAY_HOST"
    );
  }
}

function isLoopbackHost(value: string): boolean {
  const host = value.trim().toLowerCase().replace(/^\[/u, "").replace(/\]$/u, "");
  if (host === "localhost" || host === "::1" || host === "0:0:0:0:0:0:0:1") {
    return true;
  }

  if (isIP(host) === 4) {
    return host.split(".")[0] === "127";
  }

  return /^::ffff:127\./u.test(host);
}

function readRequiredSetting(
  name: string,
  value: string | undefined,
  errors: string[]
): string | undefined {
  const trimmed = value?.trim();
  if (trimmed === undefined || trimmed.length === 0) {
    errors.push(`${name} is required when NYXID_IDENTITY_MODE=jwt`);
    return undefined;
  }
  if (trimmed.length > 2_048 || /[\u0000-\u001f\u007f]/u.test(trimmed)) {
    errors.push(`${name} contains invalid characters or exceeds its maximum length`);
    return undefined;
  }

  return trimmed;
}

function validateJwksUrl(value: string, errors: string[]): void {
  try {
    const url = new URL(value);
    if (
      (url.protocol !== "https:" && url.protocol !== "http:") ||
      url.hostname.length === 0 ||
      url.username.length > 0 ||
      url.password.length > 0 ||
      url.hash.length > 0
    ) {
      throw new Error("invalid JWKS URL");
    }
  } catch {
    errors.push("NYXID_JWKS_URL must be an absolute http(s) URL without credentials or a fragment");
  }
}

function parseAdminSubjectIds(value: string | undefined): ReadonlySet<string> {
  if (value === undefined || value.trim().length === 0) {
    return new Set<string>();
  }

  const entries = value
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);

  if (
    entries.some(
      (entry) => entry.length > 256 || /[\u0000-\u001f\u007f]/u.test(entry)
    )
  ) {
    throw new Error(
      "Invalid NyxID identity configuration: GATEWAY_ADMIN_NYX_USER_IDS contains an invalid subject ID"
    );
  }

  return new Set(entries);
}
