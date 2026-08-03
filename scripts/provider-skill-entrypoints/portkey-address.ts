export function getAelfAddress(value: string): string {
  return value.replace(/^ELF_/u, "").split("_")[0] ?? value;
}

export function getChainIdFromAddress(value: string): string | undefined {
  const parts = value.split("_");
  return parts.length === 3 ? parts[2] : undefined;
}
