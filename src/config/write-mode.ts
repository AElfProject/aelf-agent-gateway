export const gatewayWriteModeValues = ["enabled", "disabled"] as const;
export type GatewayWriteMode = (typeof gatewayWriteModeValues)[number];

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
