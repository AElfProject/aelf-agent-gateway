import { assertPolicyContractAllowlistRequest, type GatewayPolicyConfig } from "../config/policy.js";
import {
  ContractAllowlistPolicyError,
  isApproveLikeMethod,
  type ContractMethodType
} from "../domain/contract-allowlist.js";
import type { ChainId } from "../schemas/common.js";
import { GatewayHttpError } from "../schemas/errors.js";

export interface ContractWritePrepareInput {
  chainId: ChainId;
  contractAddress: string;
  methodName: string;
  params: Record<string, unknown>;
}

export interface ContractWritePreparedPayload {
  chainId: ChainId;
  contractAddress: string;
  methodName: string;
  params: Record<string, unknown>;
  policy: "ALLOWLISTED";
}

export interface ContractWriteProvider {
  prepareContractWrite(input: ContractWritePrepareInput): Promise<ContractWritePreparedPayload>;
}

export class ContractWriteAdapter {
  constructor(
    private readonly policy: GatewayPolicyConfig,
    private readonly provider?: ContractWriteProvider
  ) {}

  async prepareContractWrite(input: ContractWritePrepareInput): Promise<ContractWritePreparedPayload> {
    const contractAddress = input.contractAddress.trim();
    const methodName = input.methodName.trim();

    if (!this.policy.contractWriteEnabled) {
      throw new GatewayHttpError("Arbitrary contract writes are disabled by policy", {
        code: "CONTRACT_WRITE_DISABLED",
        statusCode: 403,
        retriable: false
      });
    }

    try {
      assertPolicyContractAllowlistRequest(this.policy, {
        chainId: input.chainId,
        contractAddress,
        methodName,
        methodType: resolveContractWriteMethodType(methodName),
        params: input.params
      });
    } catch (error) {
      if (error instanceof ContractAllowlistPolicyError) {
        throw mapContractAllowlistError(error);
      }

      throw error;
    }

    if (this.provider === undefined) {
      throw new GatewayHttpError("Contract write provider is not configured", {
        code: "CONTRACT_WRITE_PROVIDER_UNAVAILABLE",
        statusCode: 503,
        retriable: true
      });
    }

    return await this.provider.prepareContractWrite({
      ...input,
      contractAddress,
      methodName
    });
  }
}

function resolveContractWriteMethodType(methodName: string): ContractMethodType {
  return isApproveLikeMethod(methodName) ? "approve" : "write";
}

function mapContractAllowlistError(error: ContractAllowlistPolicyError): GatewayHttpError {
  return new GatewayHttpError(error.message, {
    code: error.code === "CONTRACT_NOT_ALLOWED" ? "CONTRACT_NOT_ALLOWLISTED" : error.code,
    statusCode: 403,
    retriable: false
  });
}
