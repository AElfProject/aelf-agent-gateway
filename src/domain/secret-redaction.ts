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
  "password",
  "accesstoken",
  "refreshtoken",
  "devicetoken",
  "profilecontent",
  "providerpayload",
  "providersnapshot",
  "rawbody",
  "signedbytes",
  "signedtransaction"
] as const;

const suspiciousValuePatterns = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/u,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/u,
  /\bnyx[_-]?[A-Za-z0-9._-]{8,}/iu,
  /\b[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/u,
  /https?:\/\/[^\s/@]+:[^\s/@]+@/iu,
  /https?:\/\/[^\s?#]+[^\s#]*[?&](?:access_token|refresh_token|token|secret|password|api_key)=/iu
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
  return redactValue(value, new WeakSet<object>(), 0, { remaining: 10_000 });
}

export function redactApprovalTelemetry(value: unknown): unknown {
  return (redactSecrets({ providerPayload: value }) as { providerPayload: unknown }).providerPayload;
}

export function containsSecretMaterial(value: unknown): boolean {
  return findSecretMaterial(value).length > 0;
}

export function findSecretMaterial(value: unknown): SecretMaterialFinding[] {
  const findings: SecretMaterialFinding[] = [];
  inspectSecretMaterial(value, "", findings, new WeakSet<object>(), 0, { remaining: 10_000 });
  return findings;
}

export function hashRedactedPayload(value: unknown): string {
  const redacted = redactSecrets(value);
  return createHash("sha256").update(stableStringify(redacted)).digest("hex");
}

function redactValue(
  value: unknown,
  seen: WeakSet<object>,
  depth: number,
  budget: { remaining: number }
): unknown {
  if (depth > 24 || budget.remaining <= 0) {
    return redactedValue;
  }
  budget.remaining -= 1;

  if (Buffer.isBuffer(value) || ArrayBuffer.isView(value) || value instanceof ArrayBuffer) {
    return redactedValue;
  }

  if (Array.isArray(value)) {
    if (seen.has(value)) return redactedValue;
    seen.add(value);
    return value.slice(0, 1_000).map((item) => redactValue(item, seen, depth + 1, budget));
  }

  if (value !== null && typeof value === "object") {
    if (seen.has(value)) return redactedValue;
    seen.add(value);
    if (value instanceof Map || value instanceof Set) return redactedValue;
    if (value instanceof Date) return value.toISOString();
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).slice(0, 1_000).map(([key, entry]) => [
        key,
        isForbiddenKey(key) ? redactedValue : redactValue(entry, seen, depth + 1, budget)
      ])
    );
  }

  if (typeof value === "string" && suspiciousValuePatterns.some((pattern) => pattern.test(value))) {
    return redactedValue;
  }

  return value;
}

function inspectSecretMaterial(
  value: unknown,
  path: string,
  findings: SecretMaterialFinding[],
  seen: WeakSet<object>,
  depth: number,
  budget: { remaining: number }
): void {
  if (depth > 24 || budget.remaining <= 0) {
    findings.push({ path: path.length > 0 ? path : "value", reason: "secret-looking value" });
    return;
  }
  budget.remaining -= 1;

  if (Buffer.isBuffer(value) || ArrayBuffer.isView(value) || value instanceof ArrayBuffer) {
    findings.push({ path: path.length > 0 ? path : "value", reason: "secret-looking value" });
    return;
  }

  if (Array.isArray(value)) {
    if (seen.has(value)) {
      findings.push({ path: path.length > 0 ? path : "value", reason: "secret-looking value" });
      return;
    }
    seen.add(value);
    value.slice(0, 1_000).forEach((item, index) => {
      inspectSecretMaterial(item, `${path}[${index}]`, findings, seen, depth + 1, budget);
    });
    return;
  }

  if (value !== null && typeof value === "object") {
    if (seen.has(value) || value instanceof Map || value instanceof Set) {
      findings.push({ path: path.length > 0 ? path : "value", reason: "secret-looking value" });
      return;
    }
    seen.add(value);
    for (const [key, entry] of Object.entries(value as Record<string, unknown>).slice(0, 1_000)) {
      const entryPath = path.length > 0 ? `${path}.${key}` : key;
      if (isForbiddenKey(key)) {
        findings.push({ path: entryPath, reason: "forbidden key" });
        continue;
      }

      inspectSecretMaterial(entry, entryPath, findings, seen, depth + 1, budget);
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
