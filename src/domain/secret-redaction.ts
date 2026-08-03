import { createHash } from "node:crypto";

const redactedValue = "[REDACTED]";

const forbiddenKeyFragments = [
  "authorization",
  "privatekey",
  "mnemonic",
  "walletpassword",
  "rawkeystore",
  "rawsignedtransaction",
  "keystore",
  "managerkey",
  "managerprivate",
  "verificationcode",
  "verificationdoc",
  "verificationdocument",
  "guardianproof",
  "guardiansapproved",
  "signature",
  "providertoken",
  "xnyxiddelegationtoken",
  "delegationtoken",
  "identitytoken",
  "bearertoken",
  "apikey",
  "secret",
  "password"
] as const;

const suspiciousValuePatterns = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/u,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/u,
  /\bnyx[_-]?[A-Za-z0-9._-]{8,}/iu
] as const;

const secretDetectionValuePatterns = [
  ...suspiciousValuePatterns,
  /^(?:0x)?[a-f0-9]{64}$/iu
] as const;

export interface SecretMaterialFinding {
  path: string;
  reason: "forbidden key" | "secret-looking value";
}

export function redactSecrets(value: unknown): unknown {
  return redactValue(value);
}

export function containsSecretMaterial(value: unknown): boolean {
  return findSecretMaterial(value).length > 0;
}

export function findSecretMaterial(value: unknown): SecretMaterialFinding[] {
  const findings: SecretMaterialFinding[] = [];
  inspectSecretMaterial(value, "", findings);
  return findings;
}

export function hashRedactedPayload(value: unknown): string {
  const redacted = redactSecrets(value);
  return createHash("sha256").update(stableStringify(redacted)).digest("hex");
}

function redactValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item));
  }

  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, entry]) => [
        key,
        isForbiddenKey(key) ? redactedValue : redactValue(entry)
      ])
    );
  }

  if (typeof value === "string" && suspiciousValuePatterns.some((pattern) => pattern.test(value))) {
    return redactedValue;
  }

  return value;
}

function inspectSecretMaterial(value: unknown, path: string, findings: SecretMaterialFinding[]): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => {
      inspectSecretMaterial(item, `${path}[${index}]`, findings);
    });
    return;
  }

  if (value !== null && typeof value === "object") {
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      const entryPath = path.length > 0 ? `${path}.${key}` : key;
      if (isForbiddenKey(key)) {
        findings.push({ path: entryPath, reason: "forbidden key" });
        continue;
      }

      inspectSecretMaterial(entry, entryPath, findings);
    }
    return;
  }

  if (typeof value === "string" && secretDetectionValuePatterns.some((pattern) => pattern.test(value))) {
    findings.push({ path: path.length > 0 ? path : "value", reason: "secret-looking value" });
  }
}

function isForbiddenKey(key: string | undefined): boolean {
  if (key === undefined) {
    return false;
  }

  const normalized = key.replace(/[^a-z0-9]/giu, "").toLowerCase();
  return forbiddenKeyFragments.some((fragment) => normalized.includes(fragment));
}

function stableStringify(value: unknown): string {
  return JSON.stringify(sortForStableHash(value));
}

function sortForStableHash(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => sortForStableHash(item));
  }

  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, entry]) => [key, sortForStableHash(entry)])
    );
  }

  return value;
}
