import { assertPolicyContractAllowlistRequest, type GatewayPolicyConfig } from "../config/policy.js";
import {
  ContractAllowlistPolicyError,
  type ContractAllowlistRiskLevel
} from "../domain/contract-allowlist.js";
import { redactSecrets } from "../domain/secret-redaction.js";
import type { ContractViewAdapter } from "../adapters/contract-view-adapter.js";
import type { ChainId } from "../schemas/common.js";
import { GatewayHttpError } from "../schemas/errors.js";

export interface ContractViewInput {
  chainId: ChainId;
  contractAddress: string;
  methodName: string;
  params?: Record<string, unknown>;
}

export interface ContractViewResult {
  chainId: ChainId;
  contractAddress: string;
  methodName: string;
  riskLevel: ContractAllowlistRiskLevel;
  result: unknown;
}

interface ParamsIssue {
  field: string;
  message: string;
}

export class ContractViewService {
  constructor(
    private readonly policy: GatewayPolicyConfig,
    private readonly adapter: ContractViewAdapter
  ) {}

  async viewAelfContract(input: ContractViewInput): Promise<ContractViewResult> {
    const params = input.params ?? {};
    const contractAddress = input.contractAddress.trim();
    const methodName = input.methodName.trim();

    if (!hasViewAllowlist(this.policy)) {
      throw new GatewayHttpError("Contract view allowlist is not configured", {
        code: "CONTRACT_VIEW_DISABLED",
        statusCode: 403,
        retriable: false
      });
    }

    const entry = assertViewAllowlisted(this.policy, {
      chainId: input.chainId,
      contractAddress,
      methodName,
      params
    });
    assertParamsSchema(entry.paramsSchema, params);

    const providerResult = await this.adapter.viewContract({
      chainId: input.chainId,
      contractAddress,
      methodName,
      params
    });

    return {
      chainId: input.chainId,
      contractAddress,
      methodName,
      riskLevel: entry.riskLevel,
      result: redactSecrets(providerResult)
    };
  }
}

function hasViewAllowlist(policy: GatewayPolicyConfig): boolean {
  return policy.contractAllowlist?.some((entry) => entry.methodType === "view") ?? false;
}

function assertViewAllowlisted(
  policy: GatewayPolicyConfig,
  input: {
    chainId: ChainId;
    contractAddress: string;
    methodName: string;
    params: Record<string, unknown>;
  }
) {
  try {
    return assertPolicyContractAllowlistRequest(policy, {
      ...input,
      methodType: "view"
    });
  } catch (error) {
    if (error instanceof ContractAllowlistPolicyError) {
      throw new GatewayHttpError(error.message, {
        code: error.code === "CONTRACT_NOT_ALLOWED" ? "CONTRACT_NOT_ALLOWED" : error.code,
        statusCode: 403,
        retriable: false
      });
    }

    throw error;
  }
}

function assertParamsSchema(
  paramsSchema: Record<string, unknown> | undefined,
  params: Record<string, unknown>
): void {
  if (paramsSchema === undefined) {
    return;
  }

  const issues = validateObjectParams(paramsSchema, params);
  if (issues.length > 0) {
    throw new GatewayHttpError("Contract view params do not match allowlist schema", {
      code: "CONTRACT_PARAMS_INVALID",
      statusCode: 400,
      retriable: false,
      details: { issues }
    });
  }
}

function validateObjectParams(schema: Record<string, unknown>, params: Record<string, unknown>): ParamsIssue[] {
  const issues: ParamsIssue[] = [];
  const schemaType = readOptionalSchemaType(schema, "type", issues);
  if (schemaType !== undefined && !schemaType.includes("object")) {
    issues.push({ field: "params", message: "paramsSchema type must allow object" });
    return issues;
  }

  const required = readStringArray(schema.required, "required", issues);
  const properties = readProperties(schema.properties, issues);
  const additionalProperties = readAdditionalProperties(schema.additionalProperties, issues);

  for (const field of required) {
    if (!(field in params)) {
      issues.push({ field, message: "required param is missing" });
    }
  }

  if (additionalProperties === false) {
    for (const field of Object.keys(params)) {
      if (!(field in properties)) {
        issues.push({ field, message: "param is not allowlisted" });
      }
    }
  }

  for (const [field, propertySchema] of Object.entries(properties)) {
    if (!(field in params)) {
      continue;
    }

    validateProperty(field, params[field], propertySchema, issues);
  }

  return issues;
}

function validateProperty(
  field: string,
  value: unknown,
  schema: Record<string, unknown>,
  issues: ParamsIssue[]
): void {
  const allowedTypes = readOptionalSchemaType(schema, `properties.${field}.type`, issues);
  if (allowedTypes !== undefined && !allowedTypes.some((type) => matchesJsonType(value, type))) {
    issues.push({ field, message: "param type does not match allowlist schema" });
  }

  const enumValues = schema.enum;
  if (enumValues !== undefined) {
    if (!Array.isArray(enumValues)) {
      issues.push({ field: `properties.${field}.enum`, message: "enum must be an array" });
      return;
    }
    if (!enumValues.some((enumValue) => Object.is(enumValue, value))) {
      issues.push({ field, message: "param value is not in allowlist enum" });
    }
  }
}

function readProperties(value: unknown, issues: ParamsIssue[]): Record<string, Record<string, unknown>> {
  if (value === undefined) {
    return {};
  }
  if (!isRecord(value)) {
    issues.push({ field: "properties", message: "properties must be an object" });
    return {};
  }

  const properties: Record<string, Record<string, unknown>> = {};
  for (const [field, schema] of Object.entries(value)) {
    if (!isRecord(schema)) {
      issues.push({ field: `properties.${field}`, message: "property schema must be an object" });
      continue;
    }
    properties[field] = schema;
  }

  return properties;
}

function readAdditionalProperties(value: unknown, issues: ParamsIssue[]): boolean | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "boolean") {
    issues.push({ field: "additionalProperties", message: "additionalProperties must be a boolean" });
    return undefined;
  }

  return value;
}

function readStringArray(value: unknown, field: string, issues: ParamsIssue[]): readonly string[] {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string" || entry.length === 0)) {
    issues.push({ field, message: `${field} must be an array of strings` });
    return [];
  }

  return value;
}

function readOptionalSchemaType(
  schema: Record<string, unknown>,
  field: string,
  issues: ParamsIssue[]
): readonly string[] | undefined {
  const value = schema.type;
  if (value === undefined) {
    return undefined;
  }
  if (typeof value === "string") {
    return [value];
  }
  if (Array.isArray(value) && value.every((entry) => typeof entry === "string")) {
    return value;
  }

  issues.push({ field, message: "type must be a string or string array" });
  return undefined;
}

function matchesJsonType(value: unknown, type: string): boolean {
  if (type === "array") {
    return Array.isArray(value);
  }
  if (type === "integer") {
    return typeof value === "number" && Number.isInteger(value);
  }
  if (type === "null") {
    return value === null;
  }
  if (type === "object") {
    return isRecord(value);
  }
  if (type === "number") {
    return typeof value === "number" && Number.isFinite(value);
  }

  return typeof value === type;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
