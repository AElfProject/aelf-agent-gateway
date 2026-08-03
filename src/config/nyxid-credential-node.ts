export type NyxIdCredentialNodeConfigErrorCode =
  | "NYXID_NODE_PROFILE_INVALID"
  | "NYXID_NODE_GATEWAY_PUBLIC_BIND"
  | "NYXID_NODE_CREDENTIAL_FORBIDDEN";

export interface NyxIdCredentialNodeProfileInput {
  serviceSlug: string;
  gatewayBaseUrl: string;
  openApiUrl: string;
  credentialName: string;
  nodeId?: string;
  allowPublicGateway?: boolean;
}

export interface NyxIdCredentialNodeProfile {
  serviceSlug: string;
  gatewayBaseUrl: string;
  openApiUrl: string;
  credentialName: string;
  localPrivateGateway: boolean;
  allowPublicGateway: boolean;
  nodeId?: string;
}

export class NyxIdCredentialNodeConfigError extends Error {
  readonly code: NyxIdCredentialNodeConfigErrorCode;
  readonly field: keyof NyxIdCredentialNodeProfileInput;

  constructor(
    message: string,
    options: {
      code: NyxIdCredentialNodeConfigErrorCode;
      field: keyof NyxIdCredentialNodeProfileInput;
    }
  ) {
    super(message);
    this.name = "NyxIdCredentialNodeConfigError";
    this.code = options.code;
    this.field = options.field;
  }
}

const serviceSlugPattern = /^[a-z0-9][a-z0-9-]{1,62}$/u;
const nodeIdPattern = /^[A-Za-z0-9][A-Za-z0-9_.:-]{2,127}$/u;
const forbiddenCredentialNamePattern =
  /private|mnemonic|wallet|password|keystore|signer|seed|backup|export/iu;

export function validateNyxIdCredentialNodeProfile(
  input: NyxIdCredentialNodeProfileInput
): NyxIdCredentialNodeProfile {
  const serviceSlug = readRequiredText(input.serviceSlug, "serviceSlug");
  if (!serviceSlugPattern.test(serviceSlug)) {
    throw new NyxIdCredentialNodeConfigError("serviceSlug must be a lowercase service slug", {
      code: "NYXID_NODE_PROFILE_INVALID",
      field: "serviceSlug"
    });
  }

  const gatewayBaseUrl = readHttpUrl(input.gatewayBaseUrl, "gatewayBaseUrl");
  const openApiUrl = readHttpUrl(input.openApiUrl, "openApiUrl");
  const credentialName = readRequiredText(input.credentialName, "credentialName");

  if (forbiddenCredentialNamePattern.test(credentialName)) {
    throw new NyxIdCredentialNodeConfigError(
      "credentialName must reference only the Gateway bearer credential",
      {
        code: "NYXID_NODE_CREDENTIAL_FORBIDDEN",
        field: "credentialName"
      }
    );
  }

  const gatewayIsLocalPrivate = isLocalOrPrivateHost(gatewayBaseUrl.hostname);
  const openApiIsLocalPrivate = isLocalOrPrivateHost(openApiUrl.hostname);
  const allowPublicGateway = input.allowPublicGateway === true;

  if ((!gatewayIsLocalPrivate || !openApiIsLocalPrivate) && !allowPublicGateway) {
    throw new NyxIdCredentialNodeConfigError(
      "gatewayBaseUrl and openApiUrl must use localhost or a private network unless allowPublicGateway is true",
      {
        code: "NYXID_NODE_GATEWAY_PUBLIC_BIND",
        field: !gatewayIsLocalPrivate ? "gatewayBaseUrl" : "openApiUrl"
      }
    );
  }

  const profile: NyxIdCredentialNodeProfile = {
    serviceSlug,
    gatewayBaseUrl: normalizeUrl(gatewayBaseUrl),
    openApiUrl: normalizeUrl(openApiUrl),
    credentialName,
    localPrivateGateway: gatewayIsLocalPrivate && openApiIsLocalPrivate,
    allowPublicGateway
  };

  if (input.nodeId !== undefined) {
    const nodeId = readRequiredText(input.nodeId, "nodeId");
    if (!nodeIdPattern.test(nodeId)) {
      throw new NyxIdCredentialNodeConfigError("nodeId must be a sanitized node identifier", {
        code: "NYXID_NODE_PROFILE_INVALID",
        field: "nodeId"
      });
    }
    profile.nodeId = nodeId;
  }

  return profile;
}

function isLocalOrPrivateHost(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/^\[/u, "").replace(/\]$/u, "");

  if (normalized === "localhost" || normalized === "::1" || normalized === "127.0.0.1") {
    return true;
  }

  if (normalized.startsWith("127.")) {
    return true;
  }

  if (normalized.startsWith("10.") || normalized.startsWith("192.168.")) {
    return true;
  }

  const octets = normalized.split(".");
  if (octets.length === 4 && octets[0] === "172") {
    const secondOctet = Number(octets[1]);
    return Number.isInteger(secondOctet) && secondOctet >= 16 && secondOctet <= 31;
  }

  return false;
}

function readRequiredText(
  value: string | undefined,
  field: keyof NyxIdCredentialNodeProfileInput
): string {
  const trimmed = value?.trim();
  if (trimmed === undefined || trimmed.length === 0) {
    throw new NyxIdCredentialNodeConfigError(`${field} is required`, {
      code: "NYXID_NODE_PROFILE_INVALID",
      field
    });
  }

  return trimmed;
}

function readHttpUrl(value: string, field: keyof NyxIdCredentialNodeProfileInput): URL {
  const text = readRequiredText(value, field);

  try {
    const url = new URL(text);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw new Error("unsupported protocol");
    }
    return url;
  } catch {
    throw new NyxIdCredentialNodeConfigError(`${field} must be an absolute http(s) URL`, {
      code: "NYXID_NODE_PROFILE_INVALID",
      field
    });
  }
}

function normalizeUrl(url: URL): string {
  const normalized = new URL(url.toString());
  normalized.hash = "";
  const serialized = normalized.toString();
  return serialized.endsWith("/") ? serialized.slice(0, -1) : serialized;
}
