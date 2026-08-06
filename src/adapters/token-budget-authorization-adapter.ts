import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import {
  assertTokenBudgetAuthorizationOutsideRepository,
  type TokenBudgetAuthorizationConfig
} from "../config/token-budget-authorization.js";
import type {
  TokenBudgetAuthorization,
  TokenBudgetAuthorizer
} from "../services/token-lifecycle-service.js";

export type TokenBudgetAuthorizationUnavailableCode =
  | "TOKEN_BUDGET_FILE_UNAVAILABLE"
  | "TOKEN_BUDGET_FILE_UNSAFE"
  | "TOKEN_BUDGET_FILE_PERMISSIONS"
  | "TOKEN_BUDGET_FILE_TOO_LARGE"
  | "TOKEN_BUDGET_FILE_INVALID";

export class TokenBudgetAuthorizationUnavailableError extends Error {
  constructor(readonly code: TokenBudgetAuthorizationUnavailableCode) {
    super("External Token budget authorization is unavailable");
    this.name = "TokenBudgetAuthorizationUnavailableError";
  }
}

interface AuthorizationDocument {
  readonly schemaVersion: 1;
  readonly authorizations: readonly TokenBudgetAuthorization[];
}

const noFollow = constants.O_NOFOLLOW ?? 0;
const identifierPattern = /^[A-Za-z0-9._:-]{1,128}$/u;
const digestPattern = /^[a-f0-9]{64}$/u;
const positiveDecimalPattern = /^(?:[1-9][0-9]*|0\.[0-9]*[1-9]|[1-9][0-9]*\.[0-9]*[1-9])$/u;
const documentFields = new Set(["schemaVersion", "authorizations"]);
const authorizationFields = new Set([
  "authorizationId",
  "ownerNyxUserId",
  "walletId",
  "status",
  "quoteId",
  "contractSetHash",
  "paymentAmount",
  "approvedCap",
  "projectedExposure",
  "expectedFee",
  "reserve",
  "expectedPrerequisiteCount",
  "expiresAt"
]);

export class FileTokenBudgetAuthorizationAdapter implements TokenBudgetAuthorizer {
  constructor(private readonly config: TokenBudgetAuthorizationConfig) {}

  async getAuthorization(input: {
    ownerNyxUserId: string;
    walletId: string;
    authorizationId: string;
  }): Promise<TokenBudgetAuthorization | undefined> {
    if (this.config.filePath === undefined) return undefined;
    if (
      !identifierPattern.test(input.ownerNyxUserId) ||
      !identifierPattern.test(input.walletId) ||
      !identifierPattern.test(input.authorizationId)
    ) {
      return undefined;
    }

    const document = await this.readDocument();
    return document.authorizations.find(
      (authorization) =>
        authorization.authorizationId === input.authorizationId &&
        authorization.ownerNyxUserId === input.ownerNyxUserId &&
        authorization.walletId === input.walletId
    );
  }

  private async readDocument(): Promise<AuthorizationDocument> {
    const filePath = this.config.filePath;
    if (filePath === undefined) {
      return { schemaVersion: 1, authorizations: [] };
    }

    let canonicalPath: string;
    try {
      const configuredStat = await lstat(filePath);
      if (configuredStat.isSymbolicLink()) {
        throw unavailable("TOKEN_BUDGET_FILE_UNSAFE");
      }
      canonicalPath = await realpath(filePath);
      assertTokenBudgetAuthorizationOutsideRepository(canonicalPath);
    } catch (error) {
      if (error instanceof TokenBudgetAuthorizationUnavailableError) throw error;
      throw mapOpenError(error);
    }

    let handle;
    try {
      handle = await open(canonicalPath, constants.O_RDONLY | noFollow);
    } catch (error) {
      throw mapOpenError(error);
    }

    let operationFailed = false;
    try {
      const stat = await handle.stat();
      const effectiveUid = process.geteuid?.();
      if (!stat.isFile() || stat.nlink !== 1 || (effectiveUid !== undefined && stat.uid !== effectiveUid)) {
        throw unavailable("TOKEN_BUDGET_FILE_UNSAFE");
      }
      if ((stat.mode & 0o777) !== 0o600) {
        throw unavailable("TOKEN_BUDGET_FILE_PERMISSIONS");
      }
      if (stat.size > this.config.maxFileBytes) {
        throw unavailable("TOKEN_BUDGET_FILE_TOO_LARGE");
      }
      const contents = await handle.readFile();
      if (contents.byteLength > this.config.maxFileBytes) {
        throw unavailable("TOKEN_BUDGET_FILE_TOO_LARGE");
      }
      return parseDocument(contents.toString("utf8"));
    } catch (error) {
      operationFailed = true;
      if (error instanceof TokenBudgetAuthorizationUnavailableError) throw error;
      throw unavailable("TOKEN_BUDGET_FILE_UNAVAILABLE");
    } finally {
      try {
        await handle.close();
      } catch {
        if (!operationFailed) {
          throw unavailable("TOKEN_BUDGET_FILE_UNAVAILABLE");
        }
      }
    }
  }
}

function parseDocument(contents: string): AuthorizationDocument {
  let value: unknown;
  try {
    value = JSON.parse(contents);
  } catch {
    throw unavailable("TOKEN_BUDGET_FILE_INVALID");
  }
  if (
    !isRecord(value) ||
    !hasExactFields(value, documentFields) ||
    value.schemaVersion !== 1 ||
    !Array.isArray(value.authorizations) ||
    value.authorizations.length > 1_000
  ) {
    throw unavailable("TOKEN_BUDGET_FILE_INVALID");
  }

  const authorizations = value.authorizations.map(parseAuthorization);
  const ids = new Set<string>();
  for (const authorization of authorizations) {
    if (ids.has(authorization.authorizationId)) {
      throw unavailable("TOKEN_BUDGET_FILE_INVALID");
    }
    ids.add(authorization.authorizationId);
  }
  return Object.freeze({
    schemaVersion: 1,
    authorizations: Object.freeze(authorizations)
  });
}

function parseAuthorization(value: unknown): TokenBudgetAuthorization {
  if (!isRecord(value) || !hasExactFields(value, authorizationFields)) {
    throw unavailable("TOKEN_BUDGET_FILE_INVALID");
  }
  const status = value.status;
  if (
    !isIdentifier(value.authorizationId) ||
    !isIdentifier(value.ownerNyxUserId) ||
    !isIdentifier(value.walletId) ||
    (status !== "PENDING" && status !== "APPROVED" && status !== "DENIED" && status !== "EXPIRED") ||
    !isDigest(value.quoteId) ||
    !isDigest(value.contractSetHash) ||
    !isPositiveDecimal(value.paymentAmount) ||
    !isPositiveDecimal(value.approvedCap) ||
    !isPositiveDecimal(value.projectedExposure) ||
    !isPositiveDecimal(value.expectedFee) ||
    !isPositiveDecimal(value.reserve) ||
    !Number.isInteger(value.expectedPrerequisiteCount) ||
    (value.expectedPrerequisiteCount as number) < 0 ||
    (value.expectedPrerequisiteCount as number) > 4 ||
    !isCanonicalTimestamp(value.expiresAt)
  ) {
    throw unavailable("TOKEN_BUDGET_FILE_INVALID");
  }

  return Object.freeze({
    authorizationId: value.authorizationId,
    ownerNyxUserId: value.ownerNyxUserId,
    walletId: value.walletId,
    status,
    quoteId: value.quoteId,
    contractSetHash: value.contractSetHash,
    paymentAmount: value.paymentAmount,
    approvedCap: value.approvedCap,
    projectedExposure: value.projectedExposure,
    expectedFee: value.expectedFee,
    reserve: value.reserve,
    expectedPrerequisiteCount: value.expectedPrerequisiteCount as number,
    expiresAt: value.expiresAt
  });
}

function mapOpenError(error: unknown): TokenBudgetAuthorizationUnavailableError {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return unavailable(code === "ELOOP" ? "TOKEN_BUDGET_FILE_UNSAFE" : "TOKEN_BUDGET_FILE_UNAVAILABLE");
}

function unavailable(
  code: TokenBudgetAuthorizationUnavailableCode
): TokenBudgetAuthorizationUnavailableError {
  return new TokenBudgetAuthorizationUnavailableError(code);
}

function hasExactFields(value: Record<string, unknown>, expected: ReadonlySet<string>): boolean {
  const keys = Object.keys(value);
  return keys.length === expected.size && keys.every((key) => expected.has(key));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isIdentifier(value: unknown): value is string {
  return typeof value === "string" && identifierPattern.test(value);
}

function isDigest(value: unknown): value is string {
  return typeof value === "string" && digestPattern.test(value);
}

function isPositiveDecimal(value: unknown): value is string {
  return typeof value === "string" && value.length <= 80 && positiveDecimalPattern.test(value);
}

function isCanonicalTimestamp(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && new Date(parsed).toISOString() === value;
}
