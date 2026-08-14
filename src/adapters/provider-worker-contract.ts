import {
  parseCaAuthSessionPublic,
  type CaAuthSessionPublic
} from "../services/production-closure-types.js";
import { tokenOperationKinds } from "../domain/token-operation.js";

export const providerWorkerProtocolVersion = 1 as const;

export const workerMethodValues = [
  "health",
  "provisionWallet",
  "getProvision",
  "getBalance",
  "getPortfolio",
  "getTokenList",
  "estimateTransferFee",
  "viewContract",
  "startCaAuthorization",
  "sendCaChallenge",
  "submitCaProof",
  "getCaAuthorization",
  "prepareDispatch",
  "submitDispatch",
  "getDispatch"
] as const;

export type WorkerMethod = (typeof workerMethodValues)[number];
export type WorkerWalletType = "EOA" | "CA";
export type WorkerChainId = "AELF" | "tDVV";
export const tokenWorkerDispatchOperationValues = [...tokenOperationKinds] as const;
export type TokenWorkerDispatchOperation = (typeof tokenWorkerDispatchOperationValues)[number];
export const fixtureWorkerDispatchOperationValues = [
  "DAO_CREATE",
  "NFT_SEED_PAYMENT_APPROVE"
] as const;
export type FixtureWorkerDispatchOperation =
  (typeof fixtureWorkerDispatchOperationValues)[number];
export const domainWorkerDispatchOperationValues = [
  "AWAKEN_SWAP_APPROVE",
  "AWAKEN_SWAP",
  "DAO_PROPOSAL_CREATE",
  "DAO_VOTE",
  "NFT_COLLECTION_CREATE_APPROVE",
  "NFT_COLLECTION_CREATE",
  "NFT_ITEM_CREATE",
  "NFT_LIST_APPROVE",
  "NFT_LIST",
  "NFT_BUY_APPROVE",
  "NFT_BUY",
  "NFT_TRANSFER",
  ...tokenWorkerDispatchOperationValues
] as const;
export const allDomainWorkerDispatchOperationValues = [
  ...domainWorkerDispatchOperationValues,
  ...fixtureWorkerDispatchOperationValues
] as const;
export const workerDispatchOperationValues = [
  "TRANSFER",
  "CONTRACT_WRITE",
  "CA_RECOVER",
  "CA_GUARDIAN_MUTATION",
  ...domainWorkerDispatchOperationValues,
  ...fixtureWorkerDispatchOperationValues
] as const;
export const allWorkerDispatchOperationValues = workerDispatchOperationValues;
export type DomainWorkerDispatchOperation = (typeof domainWorkerDispatchOperationValues)[number];
export type AllDomainWorkerDispatchOperation =
  (typeof allDomainWorkerDispatchOperationValues)[number];
export type WorkerDispatchOperation = (typeof workerDispatchOperationValues)[number];
export type AllWorkerDispatchOperation = (typeof allWorkerDispatchOperationValues)[number];

export interface WorkerRequest<T = unknown> {
  version: typeof providerWorkerProtocolVersion;
  requestId: string;
  traceId: string;
  method: WorkerMethod;
  payload: T;
}

export interface WorkerSuccessResponse<T = unknown> {
  version: typeof providerWorkerProtocolVersion;
  requestId: string;
  ok: true;
  result: T;
}

export interface WorkerPublicError {
  code: WorkerPublicErrorCode;
  message: string;
  retriable: boolean;
}

export interface WorkerErrorResponse {
  version: typeof providerWorkerProtocolVersion;
  requestId: string;
  ok: false;
  error: WorkerPublicError;
}

export type WorkerResponse<T = unknown> = WorkerSuccessResponse<T> | WorkerErrorResponse;

export interface ProviderWorkerRpc {
  request<M extends WorkerMethod>(request: WorkerRequestFor<M>): Promise<WorkerResponseFor<M>>;
}

export interface PrepareDispatchRequest<
  Operation extends AllWorkerDispatchOperation = WorkerDispatchOperation
> {
  dispatchRef: string;
  prepareId: string;
  payloadHash: string;
  walletType: WorkerWalletType;
  walletRef: string;
  operation: Operation;
  chainId: WorkerChainId;
  immutablePayload: Readonly<Record<string, unknown>>;
  caSessionRef?: string;
}

export type DomainPlanningRequest = PrepareDispatchRequest<AllDomainWorkerDispatchOperation>;
export type DomainPlanningWorkerRequest = Readonly<{
  version: typeof providerWorkerProtocolVersion;
  requestId: string;
  traceId: string;
  method: "prepareDispatch";
  payload: DomainPlanningRequest;
}>;

export interface PreparedDispatchResult {
  dispatchRef: string;
  prepareId: string;
  payloadHash: string;
  txId: string;
  signedDigest: string;
  state: "SIGNED" | "SUBMITTED";
}

export interface RecoveredDispatchResult extends PreparedDispatchResult {
  operation: WorkerDispatchOperation;
  chainId: WorkerChainId;
}

export interface SubmitDispatchRequest {
  dispatchRef: string;
  prepareId: string;
  payloadHash: string;
  txId: string;
  signedDigest: string;
}

export interface SubmittedDispatchResult {
  dispatchRef: string;
  txId: string;
  signedDigest: string;
  state: "SUBMITTED";
}

type WorkerObject = Record<string, unknown>;

export interface WorkerContractTypes {
  health: { payload: WorkerObject; result: WorkerObject };
  provisionWallet: { payload: WorkerObject; result: WorkerObject };
  getProvision: { payload: WorkerObject; result: WorkerObject };
  getBalance: { payload: WorkerObject; result: WorkerObject };
  getPortfolio: { payload: WorkerObject; result: WorkerObject };
  getTokenList: { payload: WorkerObject; result: WorkerObject };
  estimateTransferFee: { payload: WorkerObject; result: WorkerObject };
  viewContract: { payload: WorkerObject; result: WorkerObject };
  startCaAuthorization: { payload: WorkerObject; result: CaAuthSessionPublic };
  sendCaChallenge: { payload: WorkerObject; result: WorkerObject };
  submitCaProof: { payload: WorkerObject; result: CaAuthSessionPublic };
  getCaAuthorization: { payload: WorkerObject; result: CaAuthSessionPublic };
  prepareDispatch: { payload: PrepareDispatchRequest; result: PreparedDispatchResult };
  submitDispatch: { payload: SubmitDispatchRequest; result: SubmittedDispatchResult };
  getDispatch: { payload: WorkerObject; result: RecoveredDispatchResult };
}

export type WorkerPayloadFor<M extends WorkerMethod> = WorkerContractTypes[M]["payload"];
export type WorkerResultFor<M extends WorkerMethod> = WorkerContractTypes[M]["result"];
export type WorkerRequestFor<M extends WorkerMethod> = Omit<WorkerRequest<WorkerPayloadFor<M>>, "method"> & {
  method: M;
};
export type WorkerResponseFor<M extends WorkerMethod> = WorkerResponse<WorkerResultFor<M>>;

export interface WorkerResponseExpectation<M extends WorkerMethod = WorkerMethod> {
  requestId: string;
  method: M;
}

const workerMethodSet = new Set<string>(workerMethodValues);
const identifierPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
const payloadHashPattern = /^[a-f0-9]{64}$/u;
const hexadecimalDigestPattern = /^[A-Fa-f0-9]{64}$/u;
const maximumSafeJsonNodes = 4_096;
const forbiddenSafeJsonFieldPattern =
  /privatekey|mnemonic|seedphrase|recoveryphrase|keystore|password|secret|signer|signingkey|signature|keymaterial|providerpayload|providertoken|providersecret|authorization|bearertoken|accesstoken|refreshtoken|delegationtoken|apikey|journalkey|managerkey|signedbytes|rawsigned|rawtransaction|rawtx|rawprovider|verificationcode|guardianproof|stack|environment|filesystempath|sdkrawresponse|command/u;
const forbiddenErrorDetailPattern =
  /private.?key|mnemonic|keystore|wallet.?password|provider.?token|authorization\s*[:=]|bearer\s+|raw.?provider|raw.?signed|signed.?bytes|process\.env|\bstack\s*:|\benvironment\s*:|filesystem\s+path|sdk\s+raw\s+response|\bcommand(?:\s+failed|\s*[:=])|exit\s+code|[A-Z][A-Z0-9_]*(?:SECRET|PASSWORD|TOKEN|KEY)\s*=|(?:^|\s)\/(?:[^\s/]+\/)+[^\s]*|[A-Za-z]:\\|(?:bun|node|bash|zsh|sh)\s+(?:run|exec|-[a-z])|\b(?:0x)?[a-f0-9]{64}\b/iu;

export const workerPublicErrorCatalog = {
  INVALID_REQUEST: { message: "Worker request is invalid", retriable: false },
  METHOD_NOT_SUPPORTED: { message: "Worker method is not supported", retriable: false },
  PROVIDER_UNAVAILABLE: { message: "Provider temporarily unavailable", retriable: true },
  PROVIDER_ERROR: { message: "Provider request failed", retriable: false },
  REQUEST_TIMEOUT: { message: "Worker request timed out", retriable: true },
  RESOURCE_NOT_FOUND: { message: "Worker resource was not found", retriable: false },
  DISPATCH_NOT_FOUND: { message: "Dispatch was not found", retriable: false },
  DISPATCH_INTEGRITY_ERROR: { message: "Dispatch integrity validation failed", retriable: false },
  JOURNAL_UNAVAILABLE: { message: "Worker journal is unavailable", retriable: true },
  CA_AUTH_REQUIRED: { message: "CA authorization is required", retriable: false },
  CA_AUTH_INVALID: { message: "CA authorization is invalid", retriable: false },
  WORKER_UNAVAILABLE: { message: "Provider worker is unavailable", retriable: true }
} as const;

export type WorkerPublicErrorCode = keyof typeof workerPublicErrorCatalog;

type WorkerFieldParser = (value: unknown, context: string) => unknown;

interface DeclarativeObjectContract {
  required: Readonly<Record<string, WorkerFieldParser>>;
  optional?: Readonly<Record<string, WorkerFieldParser>>;
}

interface WorkerMethodContract {
  parsePayload: (value: unknown) => unknown;
  parseResult: (value: unknown) => unknown;
}

const provisionResultContract: DeclarativeObjectContract = {
  required: {
    provisioningId: parseIdentifierField,
    walletType: parseWalletTypeField,
    status: parseWalletProvisionStatusField,
    expiresAt: parseIsoTimestampField
  },
  optional: {
    providerRef: parseIdentifierField,
    baseAddress: parseBoundedTextField,
    aelfAddress: parseBoundedTextField,
    tdvvAddress: parseBoundedTextField,
    maskedIdentifier: parseBoundedTextField,
    caHash: parseBoundedTextField,
    caAddress: parseBoundedTextField
  }
};

const workerContractRegistry = {
  health: {
    parsePayload: createObjectParser("health payload", {
      required: {},
      optional: {
        requiredDispatchOperations: parseWorkerDispatchOperationListField
      }
    }),
    parseResult: createObjectParser("health result", {
      required: {
        healthy: parseBooleanField,
        protocolVersion: parseProtocolVersionField,
        journalReady: parseBooleanField,
        methods: parseWorkerMethodListField
      },
      optional: {
        dispatchOperations: parseWorkerDispatchOperationListField
      }
    })
  },
  provisionWallet: {
    parsePayload: createObjectParser("provisionWallet payload", {
      required: {
        provisioningId: parseIdentifierField,
        walletType: parseWalletTypeField
      },
      optional: {
        label: parseBoundedTextField,
        chainId: parseChainIdField,
        loginIdentifier: parseLoginIdentifierField
      }
    }),
    parseResult: createObjectParser("provisionWallet result", provisionResultContract)
  },
  getProvision: {
    parsePayload: createObjectParser("getProvision payload", {
      required: { provisioningId: parseIdentifierField }
    }),
    parseResult: createObjectParser("getProvision result", provisionResultContract)
  },
  getBalance: {
    parsePayload: createObjectParser("getBalance payload", {
      required: {
        chainId: parseChainIdField,
        address: parseBoundedTextField,
        symbol: parseBoundedTextField
      }
    }),
    parseResult: createObjectParser("getBalance result", {
      required: {
        chainId: parseChainIdField,
        address: parseBoundedTextField,
        symbol: parseBoundedTextField,
        rawAmount: parseUnsignedIntegerTextField,
        decimals: parseBoundedIntegerField
      }
    })
  },
  getPortfolio: {
    parsePayload: createObjectParser("getPortfolio payload", {
      required: {
        walletId: parseIdentifierField,
        chainId: parseChainIdField,
        address: parseBoundedTextField
      }
    }),
    parseResult: createObjectParser("getPortfolio result", {
      required: {
        walletId: parseIdentifierField,
        chainId: parseChainIdField,
        address: parseBoundedTextField,
        tokens: parseSafeJsonArrayField,
        nfts: parseSafeJsonArrayField,
        updatedAt: parseIsoTimestampField
      }
    })
  },
  getTokenList: {
    parsePayload: createObjectParser("getTokenList payload", {
      required: {
        walletId: parseIdentifierField,
        chainId: parseChainIdField,
        address: parseBoundedTextField
      }
    }),
    parseResult: createObjectParser("getTokenList result", {
      required: {
        walletId: parseIdentifierField,
        chainId: parseChainIdField,
        address: parseBoundedTextField,
        tokens: parseSafeJsonArrayField,
        updatedAt: parseIsoTimestampField
      }
    })
  },
  estimateTransferFee: {
    parsePayload: createObjectParser("estimateTransferFee payload", {
      required: {
        ownerNyxUserId: parseIdentifierField,
        walletId: parseIdentifierField,
        operation: parseTransferOperationField,
        chainId: parseChainIdField,
        fromAddress: parseBoundedTextField,
        toAddress: parseBoundedTextField,
        symbol: parseBoundedTextField,
        humanAmount: parseBoundedTextField,
        rawAmount: parseUnsignedIntegerTextField,
        memo: parsePrintableTextField
      }
    }),
    parseResult: createObjectParser("estimateTransferFee result", {
      required: {
        symbol: parseBoundedTextField,
        amount: parseBoundedTextField,
        rawAmount: parseUnsignedIntegerTextField,
        decimals: parseBoundedIntegerField
      }
    })
  },
  viewContract: {
    parsePayload: createObjectParser("viewContract payload", {
      required: {
        chainId: parseChainIdField,
        contractAddress: parseBoundedTextField,
        methodName: parseBoundedTextField,
        params: parseSafeJsonRecordField
      }
    }),
    parseResult: createObjectParser("viewContract result", {
      required: { value: parseSafeJsonField }
    })
  },
  startCaAuthorization: {
    parsePayload: createObjectParser("startCaAuthorization payload", {
      required: {
        sessionId: parseIdentifierField,
        purpose: parseCaAuthPurposeField,
        targetId: parseIdentifierField,
        chainId: parseChainIdField,
        payloadHash: parsePayloadHashField
      },
      optional: {
        walletRef: parseIdentifierField,
        operation: parseDispatchOperationField,
        guardianAction: parseGuardianActionField,
        guardianTarget: parseGuardianTargetField
      }
    }),
    parseResult: parseCaAuthSessionPublic
  },
  sendCaChallenge: {
    parsePayload: createObjectParser("sendCaChallenge payload", {
      required: {
        sessionId: parseIdentifierField,
        guardianRef: parseIdentifierField,
        verifierId: parseIdentifierField,
        idempotencyKey: parseIdentifierField
      }
    }),
    parseResult: createObjectParser("sendCaChallenge result", {
      required: {
        sessionId: parseIdentifierField,
        guardianRef: parseIdentifierField,
        status: parseCodeSentStatusField,
        expiresAt: parseIsoTimestampField
      }
    })
  },
  submitCaProof: {
    parsePayload: createObjectParser("submitCaProof payload", {
      required: {
        sessionId: parseIdentifierField,
        guardianRef: parseIdentifierField,
        verifierId: parseIdentifierField,
        verificationCode: parseVerificationCodeField,
        idempotencyKey: parseIdentifierField
      }
    }),
    parseResult: parseCaAuthSessionPublic
  },
  getCaAuthorization: {
    parsePayload: createObjectParser("getCaAuthorization payload", {
      required: { sessionId: parseIdentifierField }
    }),
    parseResult: parseCaAuthSessionPublic
  },
  prepareDispatch: {
    parsePayload: parsePrepareDispatchRequest,
    parseResult: parsePreparedDispatchResult
  },
  submitDispatch: {
    parsePayload: parseSubmitDispatchRequest,
    parseResult: parseSubmittedDispatchResult
  },
  getDispatch: {
    parsePayload: createObjectParser("getDispatch payload", {
      required: { dispatchRef: parseIdentifierField }
    }),
    parseResult: parseRecoveredDispatchResult
  }
} satisfies Record<WorkerMethod, WorkerMethodContract>;

function isWorkerMethod(value: unknown): value is WorkerMethod {
  return typeof value === "string" && workerMethodSet.has(value);
}

export function parseWorkerRequest(value: unknown): WorkerRequestFor<WorkerMethod> {
  const envelope = parseWorkerRequestEnvelope(value);
  const payload = workerContractRegistry[envelope.method].parsePayload(envelope.payload);

  return {
    version: providerWorkerProtocolVersion,
    requestId: envelope.requestId,
    traceId: envelope.traceId,
    method: envelope.method,
    payload
  } as WorkerRequestFor<WorkerMethod>;
}

export function parseDomainPlanningRequest(value: unknown): DomainPlanningWorkerRequest {
  const envelope = parseWorkerRequestEnvelope(value);
  if (envelope.method !== "prepareDispatch") {
    throw new Error("Invalid domain planning request: method must be prepareDispatch");
  }
  return {
    version: providerWorkerProtocolVersion,
    requestId: envelope.requestId,
    traceId: envelope.traceId,
    method: "prepareDispatch",
    payload: parseDomainPlanningPayload(envelope.payload)
  };
}

function parseWorkerRequestEnvelope(value: unknown): Readonly<{
  requestId: string;
  traceId: string;
  method: WorkerMethod;
  payload: unknown;
}> {
  const record = readRecord(value, "worker request");
  assertExactFields(record, "worker request", [
    "version",
    "requestId",
    "traceId",
    "method",
    "payload"
  ]);
  assertProtocolVersion(record.version, "worker request");
  if (!isWorkerMethod(record.method)) {
    throw new Error("Invalid worker request: unknown worker method");
  }
  return {
    requestId: readIdentifier(record, "requestId", "worker request"),
    traceId: readIdentifier(record, "traceId", "worker request"),
    method: record.method,
    payload: record.payload
  };
}

export function parseWorkerResponse<M extends WorkerMethod>(
  value: unknown,
  expected: WorkerResponseExpectation<M>
): WorkerResponseFor<M> {
  const expectation = readRecord(expected, "worker response expectation");
  assertExactFields(expectation, "worker response expectation", ["requestId", "method"]);
  const expectedRequestId = readIdentifier(
    expectation,
    "requestId",
    "worker response expectation"
  );
  if (!isWorkerMethod(expectation.method)) {
    throw new Error("Invalid worker response expectation: unknown worker method");
  }
  const method = expectation.method as M;

  const record = readRecord(value, "worker response");
  assertProtocolVersion(record.version, "worker response");
  const requestId = readIdentifier(record, "requestId", "worker response");

  if (requestId !== expectedRequestId) {
    throw new Error("Invalid worker response: requestId mismatch");
  }

  if (record.ok === true) {
    assertExactFields(record, "worker success response", ["version", "requestId", "ok", "result"]);
    if (!Object.hasOwn(record, "result")) {
      throw new Error("Invalid worker success response: result is required");
    }
    const result = workerContractRegistry[method].parseResult(record.result) as WorkerResultFor<M>;
    return {
      version: providerWorkerProtocolVersion,
      requestId,
      ok: true,
      result
    };
  }

  if (record.ok === false) {
    assertExactFields(record, "worker error response", ["version", "requestId", "ok", "error"]);
    return {
      version: providerWorkerProtocolVersion,
      requestId,
      ok: false,
      error: parseWorkerPublicError(record.error)
    };
  }

  throw new Error("Invalid worker response: ok must be a boolean");
}

function parsePrepareDispatchRequest(value: unknown): PrepareDispatchRequest {
  return parseDispatchPreparation(value, readDispatchOperation);
}

function parseDomainPlanningPayload(value: unknown): DomainPlanningRequest {
  return parseDispatchPreparation(value, readDomainPlanningOperation);
}

function parseDispatchPreparation<Operation extends AllWorkerDispatchOperation>(
  value: unknown,
  parseOperation: (value: unknown) => Operation
): PrepareDispatchRequest<Operation> {
  const record = readRecord(value, "PrepareDispatchRequest");
  assertExactFields(record, "PrepareDispatchRequest", [
    "dispatchRef",
    "prepareId",
    "payloadHash",
    "walletType",
    "walletRef",
    "operation",
    "chainId",
    "immutablePayload",
    "caSessionRef"
  ]);

  const walletType = readWorkerWalletType(record.walletType, "PrepareDispatchRequest");
  const operation = parseOperation(record.operation);
  const chainId = readWorkerChainId(record.chainId, "PrepareDispatchRequest");
  const result: PrepareDispatchRequest<Operation> = {
    dispatchRef: readIdentifier(record, "dispatchRef", "PrepareDispatchRequest"),
    prepareId: readIdentifier(record, "prepareId", "PrepareDispatchRequest"),
    payloadHash: readPayloadHash(record, "payloadHash", "PrepareDispatchRequest"),
    walletType,
    walletRef: readIdentifier(record, "walletRef", "PrepareDispatchRequest"),
    operation,
    chainId,
    immutablePayload: parseSafeJsonRecordField(
      record.immutablePayload,
      "PrepareDispatchRequest immutablePayload"
    )
  };

  if (Object.hasOwn(record, "caSessionRef")) {
    result.caSessionRef = readIdentifier(record, "caSessionRef", "PrepareDispatchRequest");
  }

  return result;
}

function parsePreparedDispatchResult(value: unknown): PreparedDispatchResult {
  const record = readRecord(value, "PreparedDispatchResult");
  assertExactFields(record, "PreparedDispatchResult", [
    "dispatchRef",
    "prepareId",
    "payloadHash",
    "txId",
    "signedDigest",
    "state"
  ]);
  if (record.state !== "SIGNED" && record.state !== "SUBMITTED") {
    throw new Error("Invalid PreparedDispatchResult: state must be SIGNED or SUBMITTED");
  }

  return {
    dispatchRef: readIdentifier(record, "dispatchRef", "PreparedDispatchResult"),
    prepareId: readIdentifier(record, "prepareId", "PreparedDispatchResult"),
    payloadHash: readPayloadHash(record, "payloadHash", "PreparedDispatchResult"),
    txId: readHexadecimalDigest(record, "txId", "PreparedDispatchResult"),
    signedDigest: readHexadecimalDigest(record, "signedDigest", "PreparedDispatchResult"),
    state: record.state
  };
}

function parseRecoveredDispatchResult(value: unknown): RecoveredDispatchResult {
  const record = readRecord(value, "RecoveredDispatchResult");
  assertExactFields(record, "RecoveredDispatchResult", [
    "dispatchRef",
    "prepareId",
    "payloadHash",
    "operation",
    "chainId",
    "txId",
    "signedDigest",
    "state"
  ]);
  const prepared = parsePreparedDispatchResult({
    dispatchRef: record.dispatchRef,
    prepareId: record.prepareId,
    payloadHash: record.payloadHash,
    txId: record.txId,
    signedDigest: record.signedDigest,
    state: record.state
  });
  return {
    ...prepared,
    operation: readDispatchOperation(record.operation),
    chainId: readWorkerChainId(record.chainId, "RecoveredDispatchResult")
  };
}

function parseSubmitDispatchRequest(value: unknown): SubmitDispatchRequest {
  const record = readRecord(value, "SubmitDispatchRequest");
  assertExactFields(record, "SubmitDispatchRequest", [
    "dispatchRef",
    "prepareId",
    "payloadHash",
    "txId",
    "signedDigest"
  ]);

  return {
    dispatchRef: readIdentifier(record, "dispatchRef", "SubmitDispatchRequest"),
    prepareId: readIdentifier(record, "prepareId", "SubmitDispatchRequest"),
    payloadHash: readPayloadHash(record, "payloadHash", "SubmitDispatchRequest"),
    txId: readHexadecimalDigest(record, "txId", "SubmitDispatchRequest"),
    signedDigest: readHexadecimalDigest(record, "signedDigest", "SubmitDispatchRequest")
  };
}

function parseSubmittedDispatchResult(value: unknown): SubmittedDispatchResult {
  const record = readRecord(value, "SubmittedDispatchResult");
  assertExactFields(record, "SubmittedDispatchResult", [
    "dispatchRef",
    "txId",
    "signedDigest",
    "state"
  ]);
  if (record.state !== "SUBMITTED") {
    throw new Error("Invalid SubmittedDispatchResult: state must be SUBMITTED");
  }

  return {
    dispatchRef: readIdentifier(record, "dispatchRef", "SubmittedDispatchResult"),
    txId: readHexadecimalDigest(record, "txId", "SubmittedDispatchResult"),
    signedDigest: readHexadecimalDigest(record, "signedDigest", "SubmittedDispatchResult"),
    state: "SUBMITTED"
  };
}

function parseWorkerPublicError(value: unknown): WorkerPublicError {
  const record = readRecord(value, "worker public error");
  assertExactFields(record, "worker public error", ["code", "message", "retriable"]);

  const code = record.code;
  if (typeof code !== "string" || !Object.hasOwn(workerPublicErrorCatalog, code)) {
    throw new Error("Invalid worker public error: code is not in the public error catalog");
  }

  const message = record.message;
  if (
    typeof message !== "string" ||
    message.length === 0 ||
    message.length > 256 ||
    /[\u0000-\u001f\u007f]/u.test(message)
  ) {
    throw new Error("Invalid worker public error: message must be bounded printable text");
  }
  if (forbiddenErrorDetailPattern.test(message)) {
    throw new Error("Invalid worker public error: message contains sensitive detail");
  }

  if (typeof record.retriable !== "boolean") {
    throw new Error("Invalid worker public error: retriable must be a boolean");
  }

  const catalogEntry = workerPublicErrorCatalog[code as WorkerPublicErrorCode];
  if (message !== catalogEntry.message || record.retriable !== catalogEntry.retriable) {
    throw new Error("Invalid worker public error: message and retriable must match the public error catalog");
  }

  return {
    code: code as WorkerPublicErrorCode,
    message: catalogEntry.message,
    retriable: catalogEntry.retriable
  };
}

function createObjectParser(
  context: string,
  contract: DeclarativeObjectContract
): (value: unknown) => WorkerObject {
  return (value) => parseDeclarativeObject(value, context, contract);
}

function parseDeclarativeObject(
  value: unknown,
  context: string,
  contract: DeclarativeObjectContract
): WorkerObject {
  const record = readRecord(value, context);
  const optional = contract.optional ?? {};
  const requiredFields = Object.keys(contract.required);
  const optionalFields = Object.keys(optional);
  assertExactFields(record, context, [...requiredFields, ...optionalFields]);

  const result: WorkerObject = {};
  for (const [field, parser] of Object.entries(contract.required)) {
    if (!Object.hasOwn(record, field)) {
      throw new Error(`Invalid ${context}: ${field} is required`);
    }
    result[field] = parser(record[field], `${context}.${field}`);
  }
  for (const [field, parser] of Object.entries(optional)) {
    if (Object.hasOwn(record, field)) {
      result[field] = parser(record[field], `${context}.${field}`);
    }
  }

  return result;
}

function parseIdentifierField(value: unknown, context: string): string {
  if (typeof value !== "string") {
    throw new Error(`Invalid ${context}: expected a string identifier`);
  }
  assertIdentifierValue(value, context, context);
  return value;
}

function parseBoundedTextField(value: unknown, context: string): string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > 2_048 ||
    /[\u0000-\u001f\u007f]/u.test(value)
  ) {
    throw new Error(`Invalid ${context}: expected bounded printable text`);
  }
  return value;
}

function parsePrintableTextField(value: unknown, context: string): string {
  if (
    typeof value !== "string" ||
    value.length > 2_048 ||
    /[\u0000-\u001f\u007f]/u.test(value)
  ) {
    throw new Error(`Invalid ${context}: expected printable text`);
  }
  return value;
}

function parseUnsignedIntegerTextField(value: unknown, context: string): string {
  if (typeof value !== "string" || !/^(0|[1-9][0-9]*)$/u.test(value) || value.length > 128) {
    throw new Error(`Invalid ${context}: expected an unsigned integer string`);
  }
  return value;
}

function parseBoundedIntegerField(value: unknown, context: string): number {
  if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > 1_000_000) {
    throw new Error(`Invalid ${context}: expected a bounded non-negative integer`);
  }
  return value as number;
}

function parseBooleanField(value: unknown, context: string): boolean {
  if (typeof value !== "boolean") {
    throw new Error(`Invalid ${context}: expected a boolean`);
  }
  return value;
}

function parseProtocolVersionField(value: unknown, context: string): typeof providerWorkerProtocolVersion {
  assertProtocolVersion(value, context);
  return providerWorkerProtocolVersion;
}

function parseWorkerMethodListField(value: unknown, context: string): readonly WorkerMethod[] {
  if (
    !Array.isArray(value) ||
    value.length !== workerMethodValues.length ||
    workerMethodValues.some((method, index) => value[index] !== method)
  ) {
    throw new Error(`Invalid ${context}: methods must match the closed worker method set`);
  }
  return [...workerMethodValues];
}

function parseWorkerDispatchOperationListField(
  value: unknown,
  context: string
): readonly WorkerDispatchOperation[] {
  if (
    !Array.isArray(value) ||
    value.length !== workerDispatchOperationValues.length ||
    workerDispatchOperationValues.some((operation, index) => value[index] !== operation)
  ) {
    throw new Error(`Invalid ${context}: dispatchOperations must match the closed worker dispatch set`);
  }
  return [...workerDispatchOperationValues];
}

function parseWalletTypeField(value: unknown, context: string): WorkerWalletType {
  return readWorkerWalletType(value, context);
}

function parseChainIdField(value: unknown, context: string): WorkerChainId {
  return readWorkerChainId(value, context);
}

function parseWalletProvisionStatusField(value: unknown, context: string): string {
  if (
    value !== "PENDING" &&
    value !== "AUTH_REQUIRED" &&
    value !== "PROVISIONING" &&
    value !== "ACTIVE" &&
    value !== "FAILED"
  ) {
    throw new Error(`Invalid ${context}: unsupported wallet provision status`);
  }
  return value;
}

function parseCaAuthPurposeField(value: unknown, context: string): string {
  if (value !== "WALLET_CREATE" && value !== "INTENT_SEND") {
    throw new Error(`Invalid ${context}: unsupported CA authorization purpose`);
  }
  return value;
}

function parseCodeSentStatusField(value: unknown, context: string): "CODE_SENT" {
  if (value !== "CODE_SENT") {
    throw new Error(`Invalid ${context}: status must be CODE_SENT`);
  }
  return value;
}

function parseTransferOperationField(value: unknown, context: string): "TRANSFER" {
  if (value !== "TRANSFER") {
    throw new Error(`Invalid ${context}: operation must be TRANSFER`);
  }
  return value;
}

function parseDispatchOperationField(value: unknown, _context: string): WorkerDispatchOperation {
  return readDispatchOperation(value);
}

function parseGuardianActionField(value: unknown, context: string): "add" | "update" | "remove" {
  if (value !== "add" && value !== "update" && value !== "remove") {
    throw new Error(`Invalid ${context}: guardianAction must be add, update, or remove`);
  }
  return value;
}

function parseGuardianTargetField(value: unknown, context: string): WorkerObject {
  return parseDeclarativeObject(value, context, {
    required: {
      type: parseBoundedTextField,
      identifier: parseBoundedTextField
    },
    optional: {
      verifierId: parseIdentifierField
    }
  });
}

function parsePayloadHashField(value: unknown, context: string): string {
  if (typeof value !== "string" || !payloadHashPattern.test(value)) {
    throw new Error(`Invalid ${context}: expected a lowercase 64-character hex digest`);
  }
  return value;
}

function parseIsoTimestampField(value: unknown, context: string): string {
  if (typeof value !== "string" || !value.includes("T") || Number.isNaN(Date.parse(value))) {
    throw new Error(`Invalid ${context}: expected an ISO timestamp`);
  }
  return value;
}

function parseLoginIdentifierField(value: unknown, context: string): WorkerObject {
  return parseDeclarativeObject(value, context, {
    required: {
      type: parseBoundedTextField,
      value: parseBoundedTextField
    }
  });
}

function parseVerificationCodeField(value: unknown, context: string): string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > 256 ||
    /[\u0000-\u001f\u007f]/u.test(value)
  ) {
    throw new Error(`Invalid ${context}: expected a bounded verification code`);
  }
  return value;
}

function parseSafeJsonRecordField(value: unknown, context: string): WorkerObject {
  const parsed = parseSafeJsonField(value, context);
  return readRecord(parsed, context);
}

function parseSafeJsonArrayField(value: unknown, context: string): readonly unknown[] {
  const parsed = parseSafeJsonField(value, context);
  if (!Array.isArray(parsed)) {
    throw new Error(`Invalid ${context}: expected an array`);
  }
  return parsed;
}

interface SafeJsonParseState {
  nodeCount: number;
}

function parseSafeJsonField(
  value: unknown,
  context: string,
  depth = 0,
  state: SafeJsonParseState = { nodeCount: 0 }
): unknown {
  state.nodeCount += 1;
  if (state.nodeCount > maximumSafeJsonNodes) {
    throw new Error(`Invalid ${context}: JSON value exceeds the node limit`);
  }
  if (depth > 8) {
    throw new Error(`Invalid ${context}: JSON nesting exceeds the limit`);
  }
  if (value === null || typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new Error(`Invalid ${context}: JSON number must be finite`);
    }
    return value;
  }
  if (typeof value === "string") {
    if (value.length > 4_096 || /[\u0000-\u001f\u007f]/u.test(value)) {
      throw new Error(`Invalid ${context}: JSON string is not bounded printable text`);
    }
    return value;
  }
  if (Array.isArray(value)) {
    if (value.length > 128) {
      throw new Error(`Invalid ${context}: JSON array exceeds the item limit`);
    }
    return value.map((item, index) =>
      parseSafeJsonField(item, `${context}[${index}]`, depth + 1, state)
    );
  }

  const record = readRecord(value, context);
  const prototype = Object.getPrototypeOf(record) as unknown;
  if (prototype !== Object.prototype && prototype !== null) {
    throw new Error(`Invalid ${context}: JSON object must have a plain prototype`);
  }
  if (Reflect.ownKeys(record).length !== Object.keys(record).length) {
    throw new Error(`Invalid ${context}: JSON object contains unsupported properties`);
  }
  const fields = Object.keys(record);
  if (fields.length > 128) {
    throw new Error(`Invalid ${context}: JSON object exceeds the field limit`);
  }

  const result: WorkerObject = {};
  for (const field of fields) {
    if (
      field.length === 0 ||
      field.length > 128 ||
      /[\u0000-\u001f\u007f]/u.test(field) ||
      field === "__proto__" ||
      field === "constructor" ||
      field === "prototype" ||
      isForbiddenSafeJsonField(field)
    ) {
      throw new Error(`Invalid ${context}: forbidden or invalid JSON field`);
    }
    const descriptor = Object.getOwnPropertyDescriptor(record, field);
    if (descriptor === undefined || !("value" in descriptor)) {
      throw new Error(`Invalid ${context}: JSON object contains unsupported properties`);
    }
    result[field] = parseSafeJsonField(
      descriptor.value,
      `${context}.${field}`,
      depth + 1,
      state
    );
  }
  return result;
}

function isForbiddenSafeJsonField(field: string): boolean {
  const normalized = field.normalize("NFKC").toLowerCase().replace(/[^a-z0-9]/gu, "");
  if (normalized === "providertokentype") {
    return false;
  }
  return forbiddenSafeJsonFieldPattern.test(normalized);
}

function readRecord(value: unknown, context: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`Invalid ${context}: expected an object`);
  }
  return value as Record<string, unknown>;
}

function assertExactFields(
  record: Record<string, unknown>,
  context: string,
  allowedFields: readonly string[]
): void {
  const allowed = new Set(allowedFields);
  const additionalFields = Object.keys(record).filter((field) => !allowed.has(field));
  if (additionalFields.length > 0) {
    throw new Error(`Invalid ${context}: additional field(s): ${additionalFields.join(", ")}`);
  }
}

function assertProtocolVersion(value: unknown, context: string): void {
  if (value !== providerWorkerProtocolVersion) {
    throw new Error(`Invalid ${context}: version must be ${providerWorkerProtocolVersion}`);
  }
}

function readIdentifier(record: Record<string, unknown>, key: string, context: string): string {
  const value = record[key];
  if (typeof value !== "string") {
    throw new Error(`Invalid ${context}: ${key} must be a string`);
  }
  assertIdentifierValue(value, key, context);
  return value;
}

function assertIdentifierValue(value: string, key: string, context: string): void {
  if (!identifierPattern.test(value)) {
    throw new Error(`Invalid ${context}: ${key} must be a sanitized identifier`);
  }
}

function readPayloadHash(record: Record<string, unknown>, key: string, context: string): string {
  const value = record[key];
  if (typeof value !== "string" || !payloadHashPattern.test(value)) {
    throw new Error(`Invalid ${context}: ${key} must be a lowercase 64-character hex digest`);
  }
  return value;
}

function readHexadecimalDigest(
  record: Record<string, unknown>,
  key: string,
  context: string
): string {
  const value = record[key];
  if (typeof value !== "string" || !hexadecimalDigestPattern.test(value)) {
    throw new Error(`Invalid ${context}: ${key} must be a 64-character hex digest`);
  }
  return value;
}

function readWorkerWalletType(value: unknown, context: string): WorkerWalletType {
  if (value !== "EOA" && value !== "CA") {
    throw new Error(`Invalid ${context}: walletType must be EOA or CA`);
  }
  return value;
}

function readWorkerChainId(value: unknown, context: string): WorkerChainId {
  if (value !== "AELF" && value !== "tDVV") {
    throw new Error(`Invalid ${context}: chainId must be AELF or tDVV`);
  }
  return value;
}

function readDispatchOperation(value: unknown): WorkerDispatchOperation {
  if (!isWorkerDispatchOperation(value)) {
    throw new Error("Invalid PrepareDispatchRequest: operation is not supported");
  }
  return value;
}

function readDomainPlanningOperation(value: unknown): AllDomainWorkerDispatchOperation {
  if (!isAllDomainWorkerDispatchOperation(value)) {
    throw new Error("Invalid domain planning request: operation is not supported");
  }
  return value;
}

function isWorkerDispatchOperation(value: unknown): value is WorkerDispatchOperation {
  return typeof value === "string" &&
    workerDispatchOperationValues.some((operation) => operation === value);
}

function isAllDomainWorkerDispatchOperation(
  value: unknown
): value is AllDomainWorkerDispatchOperation {
  return typeof value === "string" &&
    allDomainWorkerDispatchOperationValues.some((operation) => operation === value);
}
