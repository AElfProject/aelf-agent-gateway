import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import type { NyxIdCredentialNodeProfile } from "../../src/config/nyxid-credential-node.js";

export interface CredentialNodeIdentityMetadata {
  userId?: string;
  userEmail?: string;
  userName?: string;
  agentId?: string;
  scopes?: readonly string[];
}

export interface CredentialNodeHarnessOptions {
  app: FastifyInstance;
  profile: NyxIdCredentialNodeProfile;
  gatewayBearerCredential?: string;
  identity?: CredentialNodeIdentityMetadata;
}

export interface CredentialNodeForwardRequest {
  method?: "DELETE" | "GET" | "PATCH" | "POST" | "PUT";
  path: string;
  headers?: Record<string, string>;
  body?: unknown;
  injectGatewayCredential?: boolean;
  simulateGatewayUnavailable?: boolean;
}

export interface CredentialNodeRouteEvidence {
  routeMode: "credential-node-harness";
  serviceSlug: string;
  requestPath: string;
  statusCode: number;
  traceId: string;
  credentialInjected: boolean;
  containsWalletSigningCredential: false;
  nodeId?: string;
  errorCode?: string;
}

export interface CredentialNodeForwardResult {
  statusCode: number;
  body: unknown;
  evidence: CredentialNodeRouteEvidence;
}

export function createCredentialNodeHarness(options: CredentialNodeHarnessOptions): {
  forward(request: CredentialNodeForwardRequest): Promise<CredentialNodeForwardResult>;
} {
  return {
    async forward(request) {
      if (request.simulateGatewayUnavailable === true) {
        return buildUnavailableResult(options.profile, request.path, readRequestedTraceId(request.headers));
      }

      const headers = buildForwardHeaders(options, request);
      const credentialInjected = headers.authorization !== undefined;
      const injectRequest: {
        method: "DELETE" | "GET" | "PATCH" | "POST" | "PUT";
        url: string;
        headers: Record<string, string>;
        payload?: string;
      } = {
        method: request.method ?? "GET",
        url: request.path,
        headers
      };

      if (request.body !== undefined) {
        injectRequest.payload =
          typeof request.body === "string" ? request.body : JSON.stringify(request.body);
      }

      const response = (await options.app.inject(injectRequest)) as unknown as LightMyRequestResponse;
      const body = readJsonBody(response);
      const evidenceInput: Parameters<typeof buildEvidence>[0] = {
        profile: options.profile,
        requestPath: request.path,
        statusCode: response.statusCode,
        body,
        credentialInjected,
        fallbackTraceId: readRequestedTraceId(headers)
      };
      const errorCode = readErrorCode(body);
      if (errorCode !== undefined) {
        evidenceInput.errorCode = errorCode;
      }
      const evidence = buildEvidence(evidenceInput);

      return {
        statusCode: response.statusCode,
        body,
        evidence
      };
    }
  };
}

function buildForwardHeaders(
  options: CredentialNodeHarnessOptions,
  request: CredentialNodeForwardRequest
): Record<string, string> {
  const headers: Record<string, string> = { ...(request.headers ?? {}) };
  const shouldInjectCredential = request.injectGatewayCredential !== false;

  if (shouldInjectCredential && options.gatewayBearerCredential !== undefined) {
    headers.authorization = `Bearer ${options.gatewayBearerCredential}`;
  }

  if (options.identity?.userId !== undefined) {
    headers["x-nyxid-user-id"] = options.identity.userId;
  }
  if (options.identity?.userEmail !== undefined) {
    headers["x-nyxid-user-email"] = options.identity.userEmail;
  }
  if (options.identity?.userName !== undefined) {
    headers["x-nyxid-user-name"] = options.identity.userName;
  }
  if (options.identity?.agentId !== undefined) {
    headers["x-nyxid-agent-id"] = options.identity.agentId;
  }
  if (options.identity?.scopes !== undefined) {
    headers["x-nyxid-scopes"] = options.identity.scopes.join(",");
  }

  return headers;
}

function buildUnavailableResult(
  profile: NyxIdCredentialNodeProfile,
  requestPath: string,
  traceId: string
): CredentialNodeForwardResult {
  const body = {
    ok: false,
    traceId,
    error: {
      code: "GATEWAY_UNAVAILABLE",
      message: "Gateway unavailable through Credential Node harness",
      retriable: true
    }
  };

  return {
    statusCode: 503,
    body,
    evidence: buildEvidence({
      profile,
      requestPath,
      statusCode: 503,
      body,
      credentialInjected: false,
      fallbackTraceId: traceId,
      errorCode: "GATEWAY_UNAVAILABLE"
    })
  };
}

function buildEvidence(input: {
  profile: NyxIdCredentialNodeProfile;
  requestPath: string;
  statusCode: number;
  body: unknown;
  credentialInjected: boolean;
  fallbackTraceId: string;
  errorCode?: string;
}): CredentialNodeRouteEvidence {
  const evidence: CredentialNodeRouteEvidence = {
    routeMode: "credential-node-harness",
    serviceSlug: input.profile.serviceSlug,
    requestPath: input.requestPath,
    statusCode: input.statusCode,
    traceId: readTraceId(input.body) ?? input.fallbackTraceId,
    credentialInjected: input.credentialInjected,
    containsWalletSigningCredential: false
  };

  if (input.profile.nodeId !== undefined) {
    evidence.nodeId = input.profile.nodeId;
  }
  if (input.errorCode !== undefined) {
    evidence.errorCode = input.errorCode;
  }

  return evidence;
}

function readJsonBody(response: LightMyRequestResponse): unknown {
  try {
    return response.json();
  } catch {
    return response.body;
  }
}

function readTraceId(body: unknown): string | undefined {
  return isRecord(body) && typeof body.traceId === "string" ? body.traceId : undefined;
}

function readErrorCode(body: unknown): string | undefined {
  if (!isRecord(body) || !isRecord(body.error)) {
    return undefined;
  }

  return typeof body.error.code === "string" ? body.error.code : undefined;
}

function readRequestedTraceId(headers: Record<string, string> | undefined): string {
  return headers?.["x-trace-id"] ?? "trace-credential-node-harness";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
