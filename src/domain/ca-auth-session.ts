import { createHash } from "node:crypto";
import type { CaAuthSession } from "../db/repositories/ca-auth-session-repository.js";
import {
  parseCaAuthSessionPublic,
  type CaAuthPurpose,
  type CaAuthSessionPublic,
  type CaGuardianPublic
} from "../services/production-closure-types.js";

export interface StartCaAuthorizationInput {
  purpose: CaAuthPurpose;
  targetId: string;
  chainId: "AELF" | "tDVV";
  idempotencyKey: string;
}

export interface SendCaChallengeInput {
  guardianRef: string;
  verifierId: string;
  idempotencyKey: string;
}

export interface SubmitCaGuardianProofInput extends SendCaChallengeInput {
  verificationCode: string;
}

export interface CaChallengePublic {
  sessionId: string;
  guardianRef: string;
  status: "CODE_SENT";
  expiresAt: string;
}

const identifierPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
const visibleIdempotencyKeyPattern = /^[\x21-\x7e]{8,128}$/u;
const verificationCodePattern = /^[\x21-\x7e]{4,32}$/u;

export function normalizeStartCaAuthorizationInput(
  input: StartCaAuthorizationInput
): StartCaAuthorizationInput {
  if (input.purpose !== "WALLET_CREATE" && input.purpose !== "INTENT_SEND") {
    throw new Error("CA authorization purpose is invalid");
  }
  if (input.chainId !== "AELF" && input.chainId !== "tDVV") {
    throw new Error("CA authorization chainId is invalid");
  }
  return {
    purpose: input.purpose,
    targetId: normalizeIdentifier("targetId", input.targetId),
    chainId: input.chainId,
    idempotencyKey: normalizeIdempotencyKey(input.idempotencyKey)
  };
}

export function normalizeSendCaChallengeInput(
  input: SendCaChallengeInput
): SendCaChallengeInput {
  return {
    guardianRef: normalizeIdentifier("guardianRef", input.guardianRef),
    verifierId: normalizeIdentifier("verifierId", input.verifierId),
    idempotencyKey: normalizeIdempotencyKey(input.idempotencyKey)
  };
}

export function normalizeSubmitCaGuardianProofInput(
  input: SubmitCaGuardianProofInput
): SubmitCaGuardianProofInput {
  const challenge = normalizeSendCaChallengeInput(input);
  if (!verificationCodePattern.test(input.verificationCode)) {
    throw new Error("verificationCode must contain 4-32 visible characters");
  }
  return { ...challenge, verificationCode: input.verificationCode };
}

export function createCaAuthSessionId(ownerNyxUserId: string, idempotencyKey: string): string {
  return `cauth_${createHash("sha256")
    .update(`${ownerNyxUserId}\0${idempotencyKey}`)
    .digest("hex")
    .slice(0, 32)}`;
}

export function toCaAuthSessionPublic(session: CaAuthSession): CaAuthSessionPublic {
  const guardians = parseMaskedGuardians(session.maskedGuardiansJson);
  return parseCaAuthSessionPublic({
    sessionId: session.id,
    purpose: session.purpose,
    targetId: session.targetId,
    chainId: session.chainId,
    status: session.status,
    requiredProofs: session.requiredProofs,
    acceptedProofs: session.acceptedProofs,
    ready: session.status === "READY",
    guardians,
    expiresAt: session.expiresAt
  });
}

export function assertWorkerCaAuthSessionMatches(
  value: unknown,
  expected: {
    sessionId: string;
    purpose: CaAuthPurpose;
    targetId: string;
    chainId: "AELF" | "tDVV";
  }
): CaAuthSessionPublic {
  const session = parseCaAuthSessionPublic(value);
  if (
    session.sessionId !== expected.sessionId ||
    session.purpose !== expected.purpose ||
    session.targetId !== expected.targetId ||
    session.chainId !== expected.chainId
  ) {
    throw new Error("Worker CA authorization result does not match its bound target");
  }
  return session;
}

export function parseCaChallengePublic(
  value: unknown,
  expectedSessionId: string,
  expectedGuardianRef: string
): CaChallengePublic {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Worker CA challenge result must be an object");
  }
  const record = value as Record<string, unknown>;
  const allowed = new Set(["sessionId", "guardianRef", "status", "expiresAt"]);
  if (Object.keys(record).some((field) => !allowed.has(field))) {
    throw new Error("Worker CA challenge result contains unsupported fields");
  }
  if (
    record.sessionId !== expectedSessionId ||
    record.guardianRef !== expectedGuardianRef ||
    record.status !== "CODE_SENT" ||
    typeof record.expiresAt !== "string" ||
    Number.isNaN(Date.parse(record.expiresAt))
  ) {
    throw new Error("Worker CA challenge result does not match its request");
  }
  return {
    sessionId: expectedSessionId,
    guardianRef: expectedGuardianRef,
    status: "CODE_SENT",
    expiresAt: record.expiresAt
  };
}

export function assertGuardianSelection(
  session: CaAuthSession,
  guardianRef: string,
  verifierId: string
): void {
  const guardians = parseMaskedGuardians(session.maskedGuardiansJson);
  const guardian = guardians.find((candidate) => candidate.guardianRef === guardianRef);
  if (
    guardian === undefined ||
    !guardian.verifierOptions.some((candidate) => candidate.verifierId === verifierId)
  ) {
    throw new Error("Guardian or verifier is not available for this CA authorization session");
  }
}

export function isCaAuthSessionExpired(session: CaAuthSession, now: Date): boolean {
  return new Date(session.expiresAt).getTime() <= now.getTime();
}

export function toWorkerWalletRef(storageRef: string): string {
  try {
    const url = new URL(storageRef);
    const value = url.pathname.replace(/^\/+/, "");
    if (
      url.protocol !== "portkey-ca:" ||
      url.host !== "wallets" ||
      url.username !== "" ||
      url.password !== "" ||
      url.port !== "" ||
      url.search !== "" ||
      url.hash !== "" ||
      !identifierPattern.test(value)
    ) {
      throw new Error("invalid CA storage reference");
    }
    return value;
  } catch {
    throw new Error("CA wallet storage reference is invalid");
  }
}

function parseMaskedGuardians(value: string): CaGuardianPublic[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new Error("Persisted CA guardians are invalid");
  }
  if (!Array.isArray(parsed)) {
    throw new Error("Persisted CA guardians are invalid");
  }
  return parsed as CaGuardianPublic[];
}

function normalizeIdentifier(field: string, value: string): string {
  const normalized = value?.trim();
  if (normalized === undefined || !identifierPattern.test(normalized)) {
    throw new Error(`${field} is invalid`);
  }
  return normalized;
}

function normalizeIdempotencyKey(value: string): string {
  const normalized = value?.trim();
  if (normalized === undefined || !visibleIdempotencyKeyPattern.test(normalized)) {
    throw new Error("idempotencyKey must contain 8-128 visible ASCII characters");
  }
  return normalized;
}
