import type { GatewayPolicyConfig } from "../config/policy.js";
import { formatAelfAddress, resolveAelfAddressForChain } from "../domain/address.js";
import {
  findSecretMaterial,
  type SecretMaterialFinding
} from "../domain/secret-redaction.js";
import type {
  CaGuardianMutationPublicPayload,
  CaRecoverPublicPayload
} from "../domain/ca-operation.js";
import { GatewayHttpError } from "../schemas/errors.js";

export interface PortkeyCaCreateWalletInput {
  ownerNyxUserId: string;
  label?: string;
}

export interface PortkeyCaWalletPublicMetadata {
  baseAddress: string;
  aelfAddress: string;
  tdvvAddress: string;
  caHash: string;
  caAddress: string;
  storageRef: string;
}

export type PortkeyCaOperationStatus = "SENT" | "TX_PENDING" | "CONFIRMED" | "FAILED";

export interface PortkeyCaRecoverWalletInput extends CaRecoverPublicPayload {
  prepareId: string;
  storageRef: string;
}

export interface PortkeyCaGuardianMutationInput extends CaGuardianMutationPublicPayload {
  prepareId: string;
  storageRef: string;
}

export interface PortkeyCaOperationPublicResult {
  txId: string;
  status: PortkeyCaOperationStatus;
}

export interface PortkeyCaProvider {
  createWallet(input: PortkeyCaCreateWalletInput): Promise<unknown>;
  recoverWallet?(input: PortkeyCaRecoverWalletInput): Promise<unknown>;
  mutateGuardian?(input: PortkeyCaGuardianMutationInput): Promise<unknown>;
}

export class PortkeyCaAdapter {
  constructor(
    private readonly policy: GatewayPolicyConfig,
    private readonly provider?: PortkeyCaProvider
  ) {}

  async createWallet(input: PortkeyCaCreateWalletInput): Promise<PortkeyCaWalletPublicMetadata> {
    if (!this.policy.portkeyCaEnabled) {
      throw new GatewayHttpError("Portkey CA wallet support is disabled by policy", {
        code: "CA_WALLET_DISABLED",
        statusCode: 403,
        retriable: false
      });
    }

    if (this.provider === undefined) {
      throw new GatewayHttpError("Portkey CA provider is not configured", {
        code: "CA_WALLET_PROVIDER_UNAVAILABLE",
        statusCode: 503,
        retriable: true
      });
    }

    let response: unknown;
    try {
      response = await this.provider.createWallet(input);
    } catch (error) {
      if (error instanceof GatewayHttpError) {
        throw error;
      }
      throw new GatewayHttpError("Portkey CA provider failed to create wallet", {
        code: "CA_WALLET_PROVIDER_UNAVAILABLE",
        statusCode: 503,
        retriable: true
      });
    }

    return sanitizeCaWalletResponse(response);
  }

  async recoverWallet(input: PortkeyCaRecoverWalletInput): Promise<PortkeyCaOperationPublicResult> {
    if (this.provider?.recoverWallet === undefined) {
      throw providerUnavailable();
    }

    try {
      return sanitizeCaOperationResult(await this.provider.recoverWallet(input));
    } catch (error) {
      throw mapCaOperationProviderError(error);
    }
  }

  async mutateGuardian(input: PortkeyCaGuardianMutationInput): Promise<PortkeyCaOperationPublicResult> {
    if (this.provider?.mutateGuardian === undefined) {
      throw providerUnavailable();
    }

    try {
      return sanitizeCaOperationResult(await this.provider.mutateGuardian(input));
    } catch (error) {
      throw mapCaOperationProviderError(error);
    }
  }
}

function sanitizeCaWalletResponse(response: unknown): PortkeyCaWalletPublicMetadata {
  if (findCaWalletSecretMaterial(response).length > 0) {
    throw new GatewayHttpError("CA provider response contains secret material", {
      code: "CA_PROVIDER_SECRET_EXPOSURE",
      statusCode: 502,
      retriable: false
    });
  }

  const record = assertRecord(response, "CA provider response must be an object");
  const baseAddress = readRequiredString(record, "baseAddress");
  const aelfAddress = readOptionalAddress(record, "aelfAddress", "AELF") ?? readAddressFromMap(record, "AELF");
  const tdvvAddress = readOptionalAddress(record, "tdvvAddress", "tDVV") ?? readAddressFromMap(record, "tDVV");
  const caHash = readRequiredString(record, "caHash", "ca_hash");
  const caAddress = readRequiredString(record, "caAddress", "ca_address");
  const storageRef = readRequiredString(record, "storageRef", "storage_ref");
  assertPublicStorageRef(storageRef);
  assertPublicMetadataString("caHash", caHash);
  assertPublicMetadataString("caAddress", caAddress);
  formatAelfAddress(baseAddress, "AELF");

  const normalizedAelfAddress = aelfAddress ?? formatAelfAddress(baseAddress, "AELF");
  const normalizedTdvvAddress = tdvvAddress ?? formatAelfAddress(baseAddress, "tDVV");
  const aelfParsed = resolveAelfAddressForChain(normalizedAelfAddress, "AELF");
  const tdvvParsed = resolveAelfAddressForChain(normalizedTdvvAddress, "tDVV");
  if (aelfParsed.baseAddress !== baseAddress || tdvvParsed.baseAddress !== baseAddress) {
    throw invalidCaResponse("CA provider chain addresses must match baseAddress");
  }

  return {
    baseAddress,
    aelfAddress: normalizedAelfAddress,
    tdvvAddress: normalizedTdvvAddress,
    caHash,
    caAddress,
    storageRef
  };
}

function sanitizeCaOperationResult(response: unknown): PortkeyCaOperationPublicResult {
  const secretFindings = findCaOperationResultSecretMaterial(response);
  if (secretFindings.length > 0) {
    throw new GatewayHttpError("CA provider response contains secret material", {
      code: "CA_PROVIDER_SECRET_EXPOSURE",
      statusCode: 502,
      retriable: false
    });
  }

  const record = assertRecord(response, "CA provider operation response must be an object");
  const txId = readRequiredString(record, "txId", "transactionId");
  if (!/^[A-Fa-f0-9]{64}$/u.test(txId)) {
    throw invalidCaOperationResponse("CA provider operation response returned an invalid transaction id");
  }

  return {
    txId,
    status: readOptionalOperationStatus(record.status)
  };
}

function readAddressFromMap(record: Record<string, unknown>, chainId: "AELF" | "tDVV"): string | undefined {
  const addresses = record.addresses;
  if (addresses === null || typeof addresses !== "object" || Array.isArray(addresses)) {
    return undefined;
  }

  const value = (addresses as Record<string, unknown>)[chainId];
  if (typeof value !== "string" || value.trim().length === 0) {
    return undefined;
  }

  return resolveAelfAddressForChain(value, chainId).address;
}

function readOptionalAddress(
  record: Record<string, unknown>,
  key: string,
  chainId: "AELF" | "tDVV"
): string | undefined {
  const value = record[key];
  if (typeof value !== "string" || value.trim().length === 0) {
    return undefined;
  }

  return resolveAelfAddressForChain(value, chainId).address;
}

function assertRecord(value: unknown, message: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw invalidCaResponse(message);
  }

  return value as Record<string, unknown>;
}

function readRequiredString(record: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }

  throw invalidCaResponse(`CA provider response is missing ${keys[0]}`);
}

function assertPublicStorageRef(storageRef: string): void {
  assertPublicMetadataString("storageRef", storageRef);
}

function assertPublicMetadataString(fieldName: string, value: string): void {
  const forbiddenPatterns = [
    /private[_-]?key/i,
    /mnemonic/i,
    /manager[_-]?key/i,
    /guardian[_-]?secret/i,
    /wallet[_-]?password/i,
    /raw[_-]?keystore/i,
    /authorization/i,
    /delegation[_-]?token/i,
    /provider[_-]?secret/i,
    /"crypto"\s*:/i
  ];

  if (forbiddenPatterns.some((pattern) => pattern.test(value))) {
    throw invalidCaResponse(`${fieldName} must reference public metadata only`);
  }
}

function findCaWalletSecretMaterial(response: unknown): SecretMaterialFinding[] {
  return findSecretMaterial(response).filter((finding) => {
    if (finding.reason !== "secret-looking value") {
      return true;
    }

    return finding.path !== "caHash";
  });
}

function findCaOperationResultSecretMaterial(response: unknown): SecretMaterialFinding[] {
  return findSecretMaterial(response).filter((finding) => {
    if (finding.reason !== "secret-looking value") {
      return true;
    }

    return finding.path !== "txId" && finding.path !== "transactionId";
  });
}

function readOptionalOperationStatus(value: unknown): PortkeyCaOperationStatus {
  if (value === undefined || value === null || value === "") {
    return "SENT";
  }
  if (value === "SENT" || value === "TX_PENDING" || value === "CONFIRMED" || value === "FAILED") {
    return value;
  }

  throw invalidCaOperationResponse("CA provider operation response returned an invalid status");
}

function invalidCaResponse(message: string): GatewayHttpError {
  return new GatewayHttpError(message, {
    code: "CA_PROVIDER_INVALID_RESPONSE",
    statusCode: 502,
    retriable: false
  });
}

function invalidCaOperationResponse(message: string): GatewayHttpError {
  return new GatewayHttpError(message, {
    code: "CA_OPERATION_PROVIDER_INVALID_RESPONSE",
    statusCode: 502,
    retriable: true
  });
}

function providerUnavailable(): GatewayHttpError {
  return new GatewayHttpError("Portkey CA operation provider is not configured", {
    code: "CA_OPERATION_PROVIDER_UNAVAILABLE",
    statusCode: 503,
    retriable: true
  });
}

function mapCaOperationProviderError(error: unknown): GatewayHttpError {
  if (error instanceof GatewayHttpError) {
    return error;
  }

  return new GatewayHttpError("Portkey CA operation provider failed before transaction id was available", {
    code: "CA_OPERATION_PROVIDER_UNAVAILABLE",
    statusCode: 503,
    retriable: true
  });
}
