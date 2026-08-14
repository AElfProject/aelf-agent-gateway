import { createHash } from "node:crypto";
import { canonicalizePublicJson, type PublicJsonObject } from "../domain/domain-intent.js";
import type { NormalizedDaoCreatePolicy } from "../domain/dao-operation.js";

export interface DaoContractSet extends PublicJsonObject {
  dao: string;
  proposal: string;
  vote: string;
}

export interface DaoCreateDescriptorSnapshot {
  readonly chainId: "tDVV";
  readonly contractAddress: string;
  readonly contracts: DaoContractSet;
  readonly methodName: "CreateDAO";
  readonly inputType: "CreateDAOInput";
  readonly descriptorBase64: string;
  readonly descriptorHash: string;
  readonly contractSetHash: string;
}

export interface DaoCreatePolicyProjection extends PublicJsonObject {
  creator: string;
  governanceMechanism: "REFERENDUM";
  voteMechanism: "TOKEN_BALLOT";
  proposalTokenAmount: string;
  voteTokenAmount: string;
}

export interface DaoCreateDescriptorBinding {
  buildContractInput(input: {
    policy: NormalizedDaoCreatePolicy;
    creator: string;
    descriptor: DaoCreateDescriptorSnapshot;
  }): Readonly<{ contractInput: PublicJsonObject; policyProjection: DaoCreatePolicyProjection }>;
  encodeCreateDaoInput(
    descriptor: DaoCreateDescriptorSnapshot,
    contractInput: PublicJsonObject
  ): Promise<Uint8Array>;
  decodeCreateDaoInput(
    descriptor: DaoCreateDescriptorSnapshot,
    packedInput: Uint8Array
  ): Promise<PublicJsonObject>;
}

export interface DaoCreateDescriptorProvider {
  resolveCurrent(input: {
    chainId: "tDVV";
    contractAddress: string;
  }): Promise<Readonly<{
    descriptor: DaoCreateDescriptorSnapshot;
    binding: DaoCreateDescriptorBinding;
  }>>;
}

export interface DaoPreparedCreate {
  readonly chainId: "tDVV";
  readonly contractAddress: string;
  readonly methodName: "CreateDAO";
  readonly contractInput: PublicJsonObject;
  readonly typedRequestDigest: string;
  readonly packedInputBase64: string;
  readonly packedInputDigest: string;
  readonly descriptorHash: string;
  readonly contractSetHash: string;
  readonly policyProjection: DaoCreatePolicyProjection;
}

export interface DaoCreateCodec {
  prepareCreate(input: {
    policy: NormalizedDaoCreatePolicy;
    creator: string;
    contracts: DaoContractSet;
  }): Promise<DaoPreparedCreate>;
}

export class DescriptorBoundDaoCreateCodec implements DaoCreateCodec {
  constructor(private readonly provider: DaoCreateDescriptorProvider) {}

  async prepareCreate(input: {
    policy: NormalizedDaoCreatePolicy;
    creator: string;
    contracts: DaoContractSet;
  }): Promise<DaoPreparedCreate> {
    const current = await this.provider.resolveCurrent({
      chainId: "tDVV",
      contractAddress: input.contracts.dao
    });
    const descriptor = validateDescriptor(current.descriptor, input.contracts);
    if (input.policy.descriptorHash !== descriptor.descriptorHash) {
      throw codecError("DAO_DESCRIPTOR_DRIFT", "DAO descriptor changed after review");
    }

    let built: ReturnType<DaoCreateDescriptorBinding["buildContractInput"]>;
    try {
      built = current.binding.buildContractInput({
        policy: input.policy,
        creator: input.creator,
        descriptor
      });
      validatePolicyProjection(built.policyProjection, input.policy, input.creator);
      validateContractInput(built.contractInput, input.policy, input.creator);
    } catch (error) {
      throw preserveCodecError(error);
    }

    try {
      const packedInput = await current.binding.encodeCreateDaoInput(descriptor, built.contractInput);
      if (!(packedInput instanceof Uint8Array) || packedInput.byteLength === 0 || packedInput.byteLength > 64 * 1024) {
        throw new Error("CreateDAOInput encoding is empty or oversized");
      }
      const decoded = await current.binding.decodeCreateDaoInput(descriptor, packedInput);
      if (canonicalizePublicJson(decoded) !== canonicalizePublicJson(built.contractInput)) {
        throw new Error("CreateDAOInput decode does not round-trip the approved input");
      }
      return Object.freeze({
        chainId: "tDVV",
        contractAddress: descriptor.contractAddress,
        methodName: "CreateDAO",
        contractInput: deepFreeze(clonePublic(built.contractInput)),
        typedRequestDigest: hashPublic(built.contractInput),
        packedInputBase64: Buffer.from(packedInput).toString("base64"),
        packedInputDigest: hashBytes(packedInput),
        descriptorHash: descriptor.descriptorHash,
        contractSetHash: descriptor.contractSetHash,
        policyProjection: deepFreeze(clonePublic(built.policyProjection)) as DaoCreatePolicyProjection
      });
    } catch (error) {
      throw preserveCodecError(error);
    }
  }
}

export function hashDaoContractSet(contracts: DaoContractSet): string {
  return hashPublic({ dao: contracts.dao, proposal: contracts.proposal, vote: contracts.vote });
}

function validateDescriptor(
  descriptor: DaoCreateDescriptorSnapshot,
  expectedContracts: DaoContractSet
): DaoCreateDescriptorSnapshot {
  try {
    if (
      descriptor.chainId !== "tDVV" ||
      descriptor.contractAddress !== expectedContracts.dao ||
      descriptor.contracts.dao !== expectedContracts.dao ||
      descriptor.contracts.proposal !== expectedContracts.proposal ||
      descriptor.contracts.vote !== expectedContracts.vote ||
      descriptor.methodName !== "CreateDAO" ||
      descriptor.inputType !== "CreateDAOInput"
    ) {
      throw new Error("Descriptor identity does not match configured TomorrowDAO contracts");
    }
    const descriptorBytes = decodeCanonicalBase64(descriptor.descriptorBase64);
    if (
      normalizeDigest(descriptor.descriptorHash) !== hashBytes(descriptorBytes) ||
      normalizeDigest(descriptor.contractSetHash) !== hashDaoContractSet(expectedContracts)
    ) {
      throw new Error("Descriptor or contract-set digest is invalid");
    }
    return Object.freeze({
      ...descriptor,
      descriptorHash: descriptor.descriptorHash.toLowerCase(),
      contractSetHash: descriptor.contractSetHash.toLowerCase()
    });
  } catch (error) {
    throw codecError(
      "DAO_DESCRIPTOR_INVALID",
      error instanceof Error ? error.message : "DAO descriptor is invalid"
    );
  }
}

function validatePolicyProjection(
  projection: DaoCreatePolicyProjection,
  policy: NormalizedDaoCreatePolicy,
  creator: string
): void {
  assertExactKeys(projection, [
    "creator",
    "governanceMechanism",
    "proposalTokenAmount",
    "voteMechanism",
    "voteTokenAmount"
  ]);
  if (
    projection.creator !== creator ||
    projection.governanceMechanism !== "REFERENDUM" ||
    projection.voteMechanism !== "TOKEN_BALLOT" ||
    projection.proposalTokenAmount !== policy.thresholdPolicy.proposalTokenAmount ||
    projection.voteTokenAmount !== policy.thresholdPolicy.voteTokenAmount
  ) {
    throw new Error("Descriptor threshold projection does not match ONE_TOKEN_TEST");
  }
}

function validateContractInput(
  value: PublicJsonObject,
  policy: NormalizedDaoCreatePolicy,
  creator: string
): void {
  assertExactKeys(value, [
    "files",
    "governanceMechanism",
    "governanceSchemeThreshold",
    "governanceToken",
    "highCouncilInput",
    "isNetworkDao",
    "isTreasuryNeeded",
    "members",
    "metadata",
    "proposalThreshold"
  ]);
  const metadata = requireObject(value.metadata, "metadata");
  if (
    metadata.name !== policy.name ||
    metadata.description !== policy.description ||
    value.governanceToken !== policy.governanceToken ||
    value.governanceMechanism !== 0 ||
    value.isTreasuryNeeded !== false ||
    value.isNetworkDao !== false ||
    !Array.isArray(value.files) ||
    value.files.length !== 0 ||
    !Array.isArray(value.members) ||
    (value.members.length !== 0 && (value.members.length !== 1 || value.members[0] !== creator)) ||
    Object.keys(requireObject(value.governanceSchemeThreshold, "governanceSchemeThreshold")).length === 0 ||
    Object.keys(requireObject(value.proposalThreshold, "proposalThreshold")).length === 0 ||
    !isRecord(value.highCouncilInput)
  ) {
    throw new Error("Descriptor mapping produced an unsafe CreateDAOInput");
  }
}

function decodeCanonicalBase64(value: string): Uint8Array {
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(value)) {
    throw new Error("Descriptor must be canonical base64");
  }
  const bytes = Buffer.from(value, "base64");
  if (bytes.byteLength === 0 || bytes.toString("base64") !== value) {
    throw new Error("Descriptor must be non-empty canonical base64");
  }
  return bytes;
}

function normalizeDigest(value: string): string {
  if (!/^[a-f0-9]{64}$/iu.test(value)) {
    throw new Error("Digest must be SHA-256 hex");
  }
  return value.toLowerCase();
}

function hashPublic(value: PublicJsonObject): string {
  return createHash("sha256").update(canonicalizePublicJson(value)).digest("hex");
}

function hashBytes(value: Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}

function requireObject(value: unknown, field: string): PublicJsonObject {
  if (!isRecord(value)) {
    throw new Error(`${field} must be an object`);
  }
  return value as PublicJsonObject;
}

function assertExactKeys(value: object, expected: readonly string[]): void {
  const actual = Object.keys(value).sort();
  const required = [...expected].sort();
  if (actual.length !== required.length || actual.some((key, index) => key !== required[index])) {
    throw new Error("Descriptor mapping contains unexpected or missing fields");
  }
}

function clonePublic<Value extends PublicJsonObject>(value: Value): Value {
  return JSON.parse(canonicalizePublicJson(value)) as Value;
}

function deepFreeze<Value>(value: Value): Value {
  if (value !== null && typeof value === "object") {
    Object.freeze(value);
    for (const child of Object.values(value)) {
      deepFreeze(child);
    }
  }
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export interface DaoCreateCodecError extends Error {
  readonly code: "DAO_DESCRIPTOR_DRIFT" | "DAO_DESCRIPTOR_INVALID";
}

function codecError(code: DaoCreateCodecError["code"], message: string): DaoCreateCodecError {
  return Object.assign(new Error(message), { code });
}

function preserveCodecError(error: unknown): DaoCreateCodecError {
  if (
    error instanceof Error &&
    "code" in error &&
    (error.code === "DAO_DESCRIPTOR_DRIFT" || error.code === "DAO_DESCRIPTOR_INVALID")
  ) {
    return error as DaoCreateCodecError;
  }
  return codecError(
    "DAO_DESCRIPTOR_INVALID",
    error instanceof Error ? error.message : "DAO descriptor codec failed"
  );
}
