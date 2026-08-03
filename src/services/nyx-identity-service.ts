import type { IncomingHttpHeaders } from "node:http";
import {
  createRemoteJWKSet,
  jwtVerify,
  type JWTPayload,
  type JWTVerifyGetKey
} from "jose";
import type { NyxIdIdentityConfig } from "../config/identity.js";
import { GatewayHttpError } from "../schemas/errors.js";

export interface NyxIdentityContext {
  userId?: string;
  email?: string;
  name?: string;
  agentId?: string;
  sessionId?: string;
  scopes: string[];
  roles: string[];
  isAdmin: boolean;
  hasIdentityToken: boolean;
  hasDelegationToken: boolean;
}

export interface NyxIdentityReadiness {
  mode: NyxIdIdentityConfig["mode"];
  configured: boolean;
  jwksConfigured: boolean;
  status: "ready" | "degraded";
}

export interface NyxIdentityServiceOptions {
  verificationKey?: JWTVerifyGetKey;
}

interface DelegationClaims extends JWTPayload {
  delegated?: unknown;
  scope?: unknown;
  act?: unknown;
}

const defaultTrustedHeadersConfig: NyxIdIdentityConfig = {
  mode: "trusted_headers",
  adminSubjectIds: new Set<string>()
};
const maximumClaimLength = 512;

export class NyxIdentityService {
  private readonly verificationKey: JWTVerifyGetKey | undefined;

  constructor(
    private readonly config: NyxIdIdentityConfig = defaultTrustedHeadersConfig,
    options: NyxIdentityServiceOptions = {}
  ) {
    if (config.mode === "jwt") {
      assertJwtConfiguration(config);
      this.verificationKey =
        options.verificationKey ??
        createRemoteJWKSet(new URL(config.jwksUrl), {
          timeoutDuration: 5_000,
          cooldownDuration: 30_000,
          cacheMaxAge: 600_000
        });
      return;
    }

    this.verificationKey = undefined;
  }

  async authenticate(headers: IncomingHttpHeaders): Promise<NyxIdentityContext> {
    if (this.config.mode === "trusted_headers") {
      return this.fromHeaders(headers);
    }

    const identityToken = readHeader(headers, "x-nyxid-identity-token");
    const delegationToken = readHeader(headers, "x-nyxid-delegation-token");
    if (identityToken === undefined || delegationToken === undefined) {
      throw identityRequired();
    }

    try {
      const identityClaims = await this.verify(identityToken);
      const delegationClaims = (await this.verify(delegationToken)) as DelegationClaims;
      return deriveVerifiedIdentity(identityClaims, delegationClaims, this.config);
    } catch (error) {
      if (error instanceof GatewayHttpError) {
        throw error;
      }
      throw identityInvalid();
    }
  }

  fromHeaders(headers: IncomingHttpHeaders): NyxIdentityContext {
    if (this.config.mode !== "trusted_headers") {
      throw new Error("Trusted NyxID headers are disabled in JWT mode");
    }

    const userId = readHeader(headers, "x-nyxid-user-id");
    const context: NyxIdentityContext = {
      scopes: parseListHeader(readHeader(headers, "x-nyxid-scopes")),
      roles: parseListHeader(readHeader(headers, "x-nyxid-user-roles")),
      isAdmin: userId !== undefined && this.config.adminSubjectIds.has(userId),
      hasIdentityToken: readHeader(headers, "x-nyxid-identity-token") !== undefined,
      hasDelegationToken: readHeader(headers, "x-nyxid-delegation-token") !== undefined
    };

    assignIfPresent(context, "userId", userId);
    assignIfPresent(context, "email", readHeader(headers, "x-nyxid-user-email"));
    assignIfPresent(context, "name", readHeader(headers, "x-nyxid-user-name"));
    assignIfPresent(context, "agentId", readHeader(headers, "x-nyxid-agent-id"));
    assignIfPresent(context, "sessionId", readHeader(headers, "x-nyxid-session-id"));

    return context;
  }

  anonymous(): NyxIdentityContext {
    return {
      scopes: [],
      roles: [],
      isAdmin: false,
      hasIdentityToken: false,
      hasDelegationToken: false
    };
  }

  getReadiness(): NyxIdentityReadiness {
    const jwksConfigured = this.config.mode === "jwt" && this.verificationKey !== undefined;
    const configured = this.config.mode === "trusted_headers" || jwksConfigured;
    return {
      mode: this.config.mode,
      configured,
      jwksConfigured,
      status: configured ? "ready" : "degraded"
    };
  }

  private async verify(token: string): Promise<JWTPayload> {
    if (
      this.verificationKey === undefined ||
      this.config.issuer === undefined ||
      this.config.audience === undefined
    ) {
      throw identityInvalid();
    }

    const result = await jwtVerify(token, this.verificationKey, {
      algorithms: ["RS256"],
      issuer: this.config.issuer,
      audience: this.config.audience,
      requiredClaims: ["sub", "exp"],
      clockTolerance: 5
    });
    return result.payload;
  }
}

export function hasAdminAccess(identity: NyxIdentityContext): boolean {
  return identity.isAdmin;
}

function deriveVerifiedIdentity(
  identity: JWTPayload,
  delegation: DelegationClaims,
  config: NyxIdIdentityConfig
): NyxIdentityContext {
  const userId = readRequiredClaim(identity.sub);
  const delegatedUserId = readRequiredClaim(delegation.sub);
  if (delegatedUserId !== userId || delegation.delegated !== true) {
    throw identityInvalid();
  }

  const scopes = readScopes(delegation.scope);
  if (
    config.requiredDelegationScope === undefined ||
    !scopes.includes(config.requiredDelegationScope)
  ) {
    throw identityInvalid();
  }

  const agentId = readActorSubject(delegation.act);
  const context: NyxIdentityContext = {
    userId,
    agentId,
    scopes,
    roles: [],
    isAdmin: config.adminSubjectIds.has(userId),
    hasIdentityToken: true,
    hasDelegationToken: true
  };
  assignIfPresent(context, "email", readOptionalClaim(identity.email));
  assignIfPresent(context, "name", readOptionalClaim(identity.name));
  assignIfPresent(context, "sessionId", readOptionalClaim(delegation.jti));
  return context;
}

function readActorSubject(value: unknown): string {
  if (!isRecord(value)) {
    throw identityInvalid();
  }
  return readRequiredClaim(value.sub);
}

function readScopes(value: unknown): string[] {
  const entries =
    typeof value === "string"
      ? value.split(/\s+/u)
      : Array.isArray(value)
        ? value
        : [];
  const scopes = entries
    .filter((entry): entry is string => typeof entry === "string")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0 && entry.length <= maximumClaimLength);
  if (scopes.length === 0 || scopes.length !== entries.length) {
    throw identityInvalid();
  }
  return [...new Set(scopes)];
}

function readRequiredClaim(value: unknown): string {
  const claim = readOptionalClaim(value);
  if (claim === undefined) {
    throw identityInvalid();
  }
  return claim;
}

function readOptionalClaim(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const claim = value.trim();
  if (claim.length === 0 || claim.length > maximumClaimLength || /[\u0000-\u001f\u007f]/u.test(claim)) {
    return undefined;
  }
  return claim;
}

function assertJwtConfiguration(
  config: NyxIdIdentityConfig
): asserts config is NyxIdIdentityConfig & {
  jwksUrl: string;
  issuer: string;
  audience: string;
  requiredDelegationScope: string;
} {
  if (
    config.jwksUrl === undefined ||
    config.issuer === undefined ||
    config.audience === undefined ||
    config.requiredDelegationScope === undefined
  ) {
    throw new Error("NyxID JWT verification configuration is incomplete");
  }
}

function identityRequired(): GatewayHttpError {
  return new GatewayHttpError("NyxID identity and delegation tokens are required", {
    code: "NYXID_IDENTITY_REQUIRED",
    statusCode: 401,
    retriable: false
  });
}

function identityInvalid(): GatewayHttpError {
  return new GatewayHttpError("NyxID identity verification failed", {
    code: "NYXID_IDENTITY_INVALID",
    statusCode: 401,
    retriable: false
  });
}

function readHeader(headers: IncomingHttpHeaders, name: string): string | undefined {
  const value = headers[name];
  const candidate = Array.isArray(value) ? value[0] : value;

  if (candidate === undefined) {
    return undefined;
  }

  const trimmed = candidate.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function parseListHeader(value: string | undefined): string[] {
  if (value === undefined) {
    return [];
  }

  return value
    .split(/[,\s]+/u)
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function assignIfPresent<Key extends "userId" | "email" | "name" | "agentId" | "sessionId">(
  context: NyxIdentityContext,
  key: Key,
  value: string | undefined
): void {
  if (value !== undefined) {
    context[key] = value;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
