import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import {
  canonicalizePublicJson,
  type PublicJsonObject,
  type PublicJsonValue
} from "../domain/domain-intent.js";
import { parseAelfAddress } from "../domain/address.js";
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
    contracts: DaoContractSet;
  }): Promise<Readonly<{
    descriptor: DaoCreateDescriptorSnapshot;
    binding: DaoCreateDescriptorBinding;
  }>>;
}

export interface DaoCreateDescriptorSource {
  readCurrentDescriptor(input: {
    chainId: "tDVV";
    contractAddress: string;
  }): Promise<Readonly<{
    descriptorBytes: Uint8Array;
  }>>;
}

interface ReflectedField {
  readonly name: string;
  readonly id: number;
  readonly type: string;
  readonly repeated?: boolean;
  readonly map?: boolean;
  readonly resolvedType?: ReflectedType | ReflectedEnum;
}

interface ReflectedType {
  readonly name: string;
  readonly fields: Record<string, ReflectedField>;
  readonly options?: Record<string, unknown>;
  fromObject(value: Record<string, unknown>): unknown;
  encode(value: unknown): { finish(): Uint8Array };
  decode(value: Uint8Array): unknown;
  toObject(value: unknown, options?: Record<string, unknown>): Record<string, unknown>;
}

interface ReflectedEnum {
  readonly values: Record<string, number>;
}

interface DescriptorRoot {
  readonly nestedArray: unknown[];
  resolveAll?(): unknown;
}

export interface DaoCreateDescriptorRuntime {
  fromDescriptor(descriptorSet: unknown): DescriptorRoot;
  decodeDescriptorSet(descriptorBytes: Uint8Array): unknown;
  transformInput?(type: ReflectedType, value: Record<string, unknown>): Record<string, unknown>;
  transformOutput?(type: ReflectedType, value: Record<string, unknown>): Record<string, unknown>;
}

export class RuntimeDaoCreateDescriptorProvider implements DaoCreateDescriptorProvider {
  private readonly runtime: DaoCreateDescriptorRuntime;

  constructor(private readonly options: {
    source: DaoCreateDescriptorSource;
    runtime?: DaoCreateDescriptorRuntime;
  }) {
    this.runtime = options.runtime ?? loadAelfDescriptorRuntime();
  }

  async resolveCurrent(input: {
    chainId: "tDVV";
    contracts: DaoContractSet;
  }): Promise<Readonly<{ descriptor: DaoCreateDescriptorSnapshot; binding: DaoCreateDescriptorBinding }>> {
    let current: Awaited<ReturnType<DaoCreateDescriptorSource["readCurrentDescriptor"]>>;
    try {
      current = await this.options.source.readCurrentDescriptor({
        chainId: input.chainId,
        contractAddress: input.contracts.dao
      });
    } catch (error) {
      throw codecError(
        "DAO_DESCRIPTOR_UNAVAILABLE",
        error instanceof Error ? error.message : "Current DAO descriptor is unavailable"
      );
    }

    try {
      if (!(current.descriptorBytes instanceof Uint8Array) || current.descriptorBytes.byteLength === 0) {
        throw new Error("Current DAO descriptor bytes are empty");
      }
      const descriptorSet = this.runtime.decodeDescriptorSet(current.descriptorBytes);
      const root = this.runtime.fromDescriptor(descriptorSet);
      root.resolveAll?.();
      const requestType = requireCreateDaoRequestType(root.nestedArray);
      validateCreateDaoSchema(requestType, root.nestedArray);
      const descriptorBytes = new Uint8Array(current.descriptorBytes);
      const descriptor: DaoCreateDescriptorSnapshot = Object.freeze({
        chainId: input.chainId,
        contractAddress: input.contracts.dao,
        contracts: Object.freeze({ ...input.contracts }),
        methodName: "CreateDAO",
        inputType: "CreateDAOInput",
        descriptorBase64: Buffer.from(descriptorBytes).toString("base64"),
        descriptorHash: hashBytes(descriptorBytes),
        contractSetHash: hashDaoContractSet(input.contracts)
      });
      return Object.freeze({
        descriptor,
        binding: new ReflectedDaoCreateDescriptorBinding(requestType, this.runtime)
      });
    } catch (error) {
      throw preserveCodecError(error);
    }
  }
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
      contracts: input.contracts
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

class ReflectedDaoCreateDescriptorBinding implements DaoCreateDescriptorBinding {
  constructor(
    private readonly requestType: ReflectedType,
    private readonly runtime: DaoCreateDescriptorRuntime
  ) {}

  buildContractInput(input: {
    policy: NormalizedDaoCreatePolicy;
    creator: string;
    descriptor: DaoCreateDescriptorSnapshot;
  }): Readonly<{ contractInput: PublicJsonObject; policyProjection: DaoCreatePolicyProjection }> {
    const contractInput = createDaoContractInput(input.policy, input.creator);
    const message = this.requestType.fromObject(this.toRuntimeInput(contractInput));
    const reflected = this.requestType.toObject(message, protobufObjectOptions);
    const normalized = fromSchemaObject(
      this.requestType,
      this.runtime.transformOutput?.(this.requestType, reflected) ?? reflected,
      contractInput
    );
    return Object.freeze({
      contractInput: deepFreeze(normalized),
      policyProjection: Object.freeze({
        creator: input.creator,
        governanceMechanism: "REFERENDUM",
        voteMechanism: "TOKEN_BALLOT",
        proposalTokenAmount: input.policy.thresholdPolicy.proposalTokenAmount,
        voteTokenAmount: input.policy.thresholdPolicy.voteTokenAmount
      })
    });
  }

  async encodeCreateDaoInput(
    _descriptor: DaoCreateDescriptorSnapshot,
    contractInput: PublicJsonObject
  ): Promise<Uint8Array> {
    const message = this.requestType.fromObject(this.toRuntimeInput(contractInput));
    return this.requestType.encode(message).finish();
  }

  async decodeCreateDaoInput(
    _descriptor: DaoCreateDescriptorSnapshot,
    packedInput: Uint8Array
  ): Promise<PublicJsonObject> {
    const decoded = this.requestType.decode(packedInput);
    const reflected = this.requestType.toObject(decoded, protobufObjectOptions);
    return fromSchemaObject(
      this.requestType,
      this.runtime.transformOutput?.(this.requestType, reflected) ?? reflected,
      daoContractInputShape
    );
  }

  private toRuntimeInput(contractInput: PublicJsonObject): Record<string, unknown> {
    const reflected = toSchemaObject(this.requestType, contractInput);
    return this.runtime.transformInput?.(this.requestType, reflected) ?? reflected;
  }
}

const protobufObjectOptions = Object.freeze({
  longs: String,
  enums: Number,
  bytes: String,
  defaults: true,
  arrays: true,
  objects: true
});

const daoContractInputShape: PublicJsonObject = Object.freeze({
  metadata: { name: "", logoUrl: "", description: "", socialMedia: {} },
  governanceToken: "",
  governanceMechanism: 0,
  members: { value: [] },
  governanceSchemeThreshold: {
    minimalRequiredThreshold: "",
    minimalVoteThreshold: "",
    minimalApproveThreshold: "",
    maximalRejectionThreshold: "",
    maximalAbstentionThreshold: ""
  },
  highCouncilInput: {},
  isTreasuryNeeded: false,
  files: [],
  isNetworkDao: false,
  proposalThreshold: ""
});

function createDaoContractInput(
  policy: NormalizedDaoCreatePolicy,
  creator: string
): PublicJsonObject {
  return {
    metadata: {
      name: policy.name,
      logoUrl: "",
      description: policy.description,
      socialMedia: {}
    },
    governanceToken: policy.governanceToken,
    governanceMechanism: 0,
    members: { value: [parseAelfAddress(creator).baseAddress] },
    governanceSchemeThreshold: {
      minimalRequiredThreshold: "1",
      minimalVoteThreshold: policy.thresholdPolicy.voteTokenAmount,
      minimalApproveThreshold: "0",
      maximalRejectionThreshold: "0",
      maximalAbstentionThreshold: "0"
    },
    highCouncilInput: {},
    isTreasuryNeeded: false,
    files: [],
    isNetworkDao: false,
    proposalThreshold: policy.thresholdPolicy.proposalTokenAmount
  };
}

function requireCreateDaoRequestType(values: unknown[]): ReflectedType {
  for (const value of values) {
    if (!isRecord(value)) continue;
    const methods = value.methods;
    if (isRecord(methods) && isRecord(methods.CreateDAO)) {
      const requestType = methods.CreateDAO.resolvedRequestType;
      if (isReflectedType(requestType) && requestType.name === "CreateDAOInput") {
        return requestType;
      }
    }
    if (Array.isArray(value.nestedArray)) {
      try {
        return requireCreateDaoRequestType(value.nestedArray);
      } catch (error) {
        if (!(error instanceof Error) || error.message !== "CreateDAOInput descriptor binding is missing") {
          throw error;
        }
      }
    }
  }
  throw new Error("CreateDAOInput descriptor binding is missing");
}

function validateCreateDaoSchema(type: ReflectedType, rootValues: unknown[]): void {
  assertField(type, "metadata", 1, "Metadata");
  assertField(type, "governanceToken", 2, "string");
  assertField(type, "governanceMechanism", 3, "int32");
  const members = assertMessageField(type, "members", 4, "AddressList");
  assertField(members, "value", 1, "Address", true);
  const threshold = assertMessageField(type, "governanceSchemeThreshold", 5, "GovernanceSchemeThreshold");
  assertField(threshold, "minimalRequiredThreshold", 1, "int64");
  assertField(threshold, "minimalVoteThreshold", 2, "int64");
  assertField(threshold, "minimalApproveThreshold", 3, "int64");
  assertField(threshold, "maximalRejectionThreshold", 4, "int64");
  assertField(threshold, "maximalAbstentionThreshold", 5, "int64");
  assertMessageField(type, "highCouncilInput", 6, "HighCouncilInput");
  assertField(type, "isTreasuryNeeded", 7, "bool");
  assertField(type, "files", 8, "File", true);
  assertField(type, "isNetworkDao", 9, "bool");
  assertField(type, "proposalThreshold", 10, "int64");
  const governance = findNamedEnum(rootValues, "GovernanceMechanism");
  if (governance?.values.REFERENDUM !== 0) {
    throw new Error("TomorrowDAO GovernanceMechanism.REFERENDUM enum value must be 0");
  }
}

function assertField(
  owner: ReflectedType,
  name: string,
  id: number,
  scalarOrResolvedName: string,
  repeated = false
): ReflectedField {
  const field = requireReflectedField(owner, name);
  const actualType = isReflectedType(field.resolvedType) ? field.resolvedType.name : field.type;
  if (field.id !== id || actualType !== scalarOrResolvedName || (field.repeated === true) !== repeated) {
    throw new Error(`CreateDAOInput field ${name} number/type/cardinality drifted`);
  }
  return field;
}

function assertMessageField(
  owner: ReflectedType,
  name: string,
  id: number,
  resolvedName: string
): ReflectedType {
  const field = assertField(owner, name, id, resolvedName);
  if (!isReflectedType(field.resolvedType)) throw new Error(`${name} must resolve to a protobuf message`);
  return field.resolvedType;
}

function findNamedEnum(values: unknown[], name: string): ReflectedEnum | undefined {
  for (const value of values) {
    if (!isRecord(value)) continue;
    if (value.name === name && isReflectedEnum(value)) return value;
    if (Array.isArray(value.nestedArray)) {
      const nested = findNamedEnum(value.nestedArray, name);
      if (nested !== undefined) return nested;
    }
  }
  return undefined;
}

function toSchemaObject(type: ReflectedType, value: PublicJsonObject): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    const field = requireReflectedField(type, key);
    result[field.name] = toSchemaValue(field, child);
  }
  return result;
}

function toSchemaValue(field: ReflectedField, value: unknown): unknown {
  if (isMapField(field)) {
    if (!isRecord(value)) throw new Error(`${field.name} must be a map`);
    return value;
  }
  if (field.repeated === true) {
    if (!Array.isArray(value)) throw new Error(`${field.name} must be repeated`);
    return value.map((child) => toSchemaChild(field, child));
  }
  return toSchemaChild(field, value);
}

function toSchemaChild(field: ReflectedField, value: unknown): unknown {
  if (isReflectedType(field.resolvedType)) {
    if (isAelfScalarWrapper(field.resolvedType) && typeof value === "string") return value;
    if (!isRecord(value)) throw new Error(`${field.name} must be an object`);
    return toSchemaObject(field.resolvedType, value as PublicJsonObject);
  }
  return value;
}

function fromSchemaObject(
  type: ReflectedType,
  value: Record<string, unknown>,
  shape: PublicJsonObject
): PublicJsonObject {
  const result: PublicJsonObject = {};
  for (const [key, expected] of Object.entries(shape)) {
    const field = requireReflectedField(type, key);
    const child = value[field.name];
    if (isMapField(field)) {
      result[key] = fromSchemaChild(field, child, expected);
    } else if (field.repeated === true) {
      if (!Array.isArray(child)) throw new Error(`${field.name} decoded as a non-array`);
      result[key] = child.map((item) => fromSchemaChild(field, item, expected));
    } else {
      result[key] = fromSchemaChild(field, child, expected);
    }
  }
  return result;
}

function fromSchemaChild(field: ReflectedField, value: unknown, shape: unknown): PublicJsonValue {
  if (isReflectedType(field.resolvedType)) {
    if (isAelfScalarWrapper(field.resolvedType) && typeof value === "string") return value;
    if (!isRecord(value) || !isRecord(shape)) throw new Error(`${field.name} decoded as a non-object`);
    return fromSchemaObject(field.resolvedType, value, shape as PublicJsonObject);
  }
  if (isMapField(field)) {
    if (!isRecord(value)) throw new Error(`${field.name} decoded as a non-map`);
    return clonePublic(value as PublicJsonObject);
  }
  return requirePublicJsonValue(value, field.name);
}

function isAelfScalarWrapper(type: ReflectedType): boolean {
  return (type.name === "Address" || type.name === "Hash") &&
    Object.values(type.fields).length === 1 &&
    Object.values(type.fields)[0]?.type === "bytes";
}

function isMapField(field: ReflectedField): boolean {
  return field.map === true ||
    (isReflectedType(field.resolvedType) && field.resolvedType.options?.map_entry === true);
}

function requirePublicJsonValue(value: unknown, field: string): PublicJsonValue {
  if (value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (Array.isArray(value)) return value.map((child) => requirePublicJsonValue(child, field));
  if (isRecord(value)) {
    const result: PublicJsonObject = {};
    for (const [key, child] of Object.entries(value)) result[key] = requirePublicJsonValue(child, field);
    return result;
  }
  throw new Error(`${field} decoded to a non-public value`);
}

function requireReflectedField(type: ReflectedType, publicName: string): ReflectedField {
  const normalized = normalizeFieldName(publicName);
  const field = Object.values(type.fields).find((candidate) => normalizeFieldName(candidate.name) === normalized);
  if (field === undefined) throw new Error(`CreateDAOInput field ${publicName} is missing`);
  return field;
}

function normalizeFieldName(value: string): string {
  return value.replaceAll("_", "").toLowerCase();
}

function isReflectedType(value: unknown): value is ReflectedType {
  return isRecord(value) && typeof value.name === "string" && isRecord(value.fields) &&
    typeof value.fromObject === "function" && typeof value.encode === "function" &&
    typeof value.decode === "function" && typeof value.toObject === "function";
}

function isReflectedEnum(value: unknown): value is ReflectedEnum {
  return isRecord(value) && isRecord(value.values);
}

function loadAelfDescriptorRuntime(): DaoCreateDescriptorRuntime {
  const require = createRequire(import.meta.url);
  const sdk = require("aelf-sdk") as {
    pbjs?: { Root?: { fromDescriptor?: (descriptorSet: unknown, syntax: string) => DescriptorRoot } };
    utils?: { transform?: {
      transform?: (type: ReflectedType, value: Record<string, unknown>, transformers: unknown) => Record<string, unknown>;
      transformMapToArray?: (type: ReflectedType, value: Record<string, unknown>) => Record<string, unknown>;
      transformArrayToMap?: (type: ReflectedType, value: Record<string, unknown>) => Record<string, unknown>;
      INPUT_TRANSFORMERS?: unknown;
      OUTPUT_TRANSFORMERS?: unknown;
    } };
  };
  const fromDescriptor = sdk.pbjs?.Root?.fromDescriptor;
  if (typeof fromDescriptor !== "function") {
    throw codecError("DAO_DESCRIPTOR_UNAVAILABLE", "aelf-sdk descriptor runtime is unavailable");
  }
  const sdkRequire = createRequire(require.resolve("aelf-sdk"));
  const descriptor = sdkRequire("@aelfqueen/protobufjs/ext/descriptor") as {
    FileDescriptorSet?: { decode?: (value: Uint8Array) => unknown };
  };
  const descriptorType = descriptor.FileDescriptorSet;
  if (typeof descriptorType?.decode !== "function") {
    throw codecError("DAO_DESCRIPTOR_UNAVAILABLE", "protobuf FileDescriptorSet decoder is unavailable");
  }
  const transform = sdk.utils?.transform;
  return {
    fromDescriptor: (descriptorSet) => fromDescriptor(descriptorSet, "proto3"),
    decodeDescriptorSet: (descriptorBytes) => descriptorType.decode!(descriptorBytes),
    transformInput: (type, value) => {
      const maps = transform?.transformMapToArray?.(type, value) ?? value;
      return transform?.transform !== undefined && transform.INPUT_TRANSFORMERS !== undefined
        ? transform.transform(type, maps, transform.INPUT_TRANSFORMERS)
        : maps;
    },
    transformOutput: (type, value) => {
      const scalars = transform?.transform !== undefined && transform.OUTPUT_TRANSFORMERS !== undefined
        ? transform.transform(type, value, transform.OUTPUT_TRANSFORMERS)
        : value;
      return transform?.transformArrayToMap?.(type, scalars) ?? scalars;
    }
  };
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
  const members = requireObject(value.members, "members");
  const memberValues = members.value;
  const threshold = requireObject(value.governanceSchemeThreshold, "governanceSchemeThreshold");
  if (
    metadata.name !== policy.name ||
    metadata.description !== policy.description ||
    value.governanceToken !== policy.governanceToken ||
    value.governanceMechanism !== 0 ||
    value.isTreasuryNeeded !== false ||
    value.isNetworkDao !== false ||
    !Array.isArray(value.files) ||
    value.files.length !== 0 ||
    !Array.isArray(memberValues) ||
    memberValues.length !== 1 ||
    memberValues[0] !== parseAelfAddress(creator).baseAddress ||
    threshold.minimalRequiredThreshold !== "1" ||
    threshold.minimalVoteThreshold !== policy.thresholdPolicy.voteTokenAmount ||
    threshold.minimalApproveThreshold !== "0" ||
    threshold.maximalRejectionThreshold !== "0" ||
    threshold.maximalAbstentionThreshold !== "0" ||
    value.proposalThreshold !== policy.thresholdPolicy.proposalTokenAmount ||
    !isRecord(value.highCouncilInput) ||
    Object.keys(value.highCouncilInput).length !== 0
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
  readonly code: "DAO_DESCRIPTOR_DRIFT" | "DAO_DESCRIPTOR_INVALID" | "DAO_DESCRIPTOR_UNAVAILABLE";
}

function codecError(code: DaoCreateCodecError["code"], message: string): DaoCreateCodecError {
  return Object.assign(new Error(message), { code });
}

function preserveCodecError(error: unknown): DaoCreateCodecError {
  if (
    error instanceof Error &&
    "code" in error &&
    (error.code === "DAO_DESCRIPTOR_DRIFT" ||
      error.code === "DAO_DESCRIPTOR_INVALID" ||
      error.code === "DAO_DESCRIPTOR_UNAVAILABLE")
  ) {
    return error as DaoCreateCodecError;
  }
  return codecError(
    "DAO_DESCRIPTOR_INVALID",
    error instanceof Error ? error.message : "DAO descriptor codec failed"
  );
}
