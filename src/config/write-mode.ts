export const gatewayWriteModeValues = ["enabled", "disabled"] as const;
export type GatewayWriteMode = (typeof gatewayWriteModeValues)[number];

export const gatewayWriteDomainValues = ["CORE", "AWAKEN", "DAO", "EFOREST"] as const;
export type GatewayWriteDomain = (typeof gatewayWriteDomainValues)[number];

interface WriteDomainProviderConfig {
  readonly awaken: { readonly chains: Record<string, { readonly writeEnabled: boolean }> };
  readonly tomorrowDao: { readonly chains: Record<string, { readonly writeEnabled: boolean }> };
  readonly eforest: {
    readonly chains: Record<string, { readonly writeEnabled: boolean }>;
    readonly token?: {
      readonly chains: Record<string, { readonly writeEnabled: boolean }>;
    } | undefined;
  };
}

const gatewayWriteModeSet = new Set<string>(gatewayWriteModeValues);

export function loadGatewayWriteMode(
  input: Record<string, string | undefined> = process.env
): GatewayWriteMode {
  const nodeEnv = input.NODE_ENV?.trim() ?? "development";
  if (nodeEnv !== "development" && nodeEnv !== "test" && nodeEnv !== "production") {
    throw new Error("Invalid gateway write configuration: NODE_ENV must be development, test, or production");
  }

  const defaultMode: GatewayWriteMode = nodeEnv === "production" ? "disabled" : "enabled";
  const mode = input.GATEWAY_WRITE_MODE?.trim() ?? defaultMode;
  if (!gatewayWriteModeSet.has(mode)) {
    throw new Error(
      "Invalid gateway write configuration: GATEWAY_WRITE_MODE must be enabled or disabled"
    );
  }

  return mode as GatewayWriteMode;
}

export function resolveGatewayWriteDomain(
  mode: GatewayWriteMode,
  providers: WriteDomainProviderConfig
): GatewayWriteDomain | null {
  if (mode === "disabled") return null;
  const providerDomains: GatewayWriteDomain[] = [];
  if (hasEnabledWrite(providers.awaken.chains)) providerDomains.push("AWAKEN");
  if (hasEnabledWrite(providers.tomorrowDao.chains)) providerDomains.push("DAO");
  if (
    hasEnabledWrite(providers.eforest.chains) ||
    (providers.eforest.token !== undefined && hasEnabledWrite(providers.eforest.token.chains))
  ) {
    providerDomains.push("EFOREST");
  }
  if (providerDomains.length > 1) {
    throw new Error("Invalid gateway write configuration: only one provider write domain may be enabled");
  }
  return providerDomains[0] ?? "CORE";
}

function hasEnabledWrite(chains: Record<string, { readonly writeEnabled: boolean }>): boolean {
  return Object.values(chains).some(({ writeEnabled }) => writeEnabled);
}
