import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  parseWorkerRequest,
  parseWorkerResponse,
  workerDispatchOperationValues,
  workerMethodValues
} from "../../src/adapters/provider-worker-contract.js";
import {
  ProviderWorkerClient,
  UnixSocketProviderWorkerTransport
} from "../../src/adapters/provider-worker-client.js";
import { chainIdValues as gatewayChainIdValues } from "../../src/schemas/common.js";
import {
  caAuthPurposeValues,
  caAuthSessionStatusValues,
  chainIdValues as productionChainIdValues,
  ProductionClosurePublicCodec,
  walletProvisionStatusValues
} from "../../src/services/production-closure-types.js";

const requestId = "req_01KX5E57";
const traceId = "trace_01KX5E57";
const dispatchRef = "dispatch_01KX5E57";
const prepareId = "prep_01KX5E57";
const payloadHash = "a".repeat(64);
const txId = "B".repeat(64);
const signedDigest = "c".repeat(64);
const expiresAt = "2030-01-01T00:00:00.000Z";

const prepareDispatchPayload = {
  dispatchRef,
  prepareId,
  payloadHash,
  walletType: "EOA",
  walletRef: "wallet_01KX5E57",
  operation: "TRANSFER",
  chainId: "tDVV",
  immutablePayload: { to: "ELF_address", amount: "1" }
} as const;

const healthResult = {
  healthy: true,
  protocolVersion: 1,
  journalReady: true,
  methods: [...workerMethodValues],
  dispatchOperations: [...workerDispatchOperationValues]
} as const;

const healthExpectation = { requestId, method: "health" } as const;

const nonDispatchPayloadFixtures = [
  {
    method: "health",
    payload: { requiredDispatchOperations: [...workerDispatchOperationValues] }
  },
  {
    method: "provisionWallet",
    payload: {
      provisioningId: "provision_01KX5E57",
      walletType: "CA",
      label: "Primary CA wallet",
      chainId: "tDVV",
      loginIdentifier: { type: "EMAIL", value: "owner@example.invalid" }
    }
  },
  { method: "getProvision", payload: { provisioningId: "provision_01KX5E57" } },
  {
    method: "getBalance",
    payload: { chainId: "tDVV", address: "ELF_test_address_tDVV", symbol: "ELF" }
  },
  {
    method: "getPortfolio",
    payload: { walletId: "wallet_01KX5E57", chainId: "tDVV", address: "ELF_test_address_tDVV" }
  },
  {
    method: "getTokenList",
    payload: { walletId: "wallet_01KX5E57", chainId: "AELF", address: "ELF_test_address_AELF" }
  },
  {
    method: "estimateTransferFee",
    payload: {
      ownerNyxUserId: "owner_01KX5E57",
      walletId: "wallet_01KX5E57",
      operation: "TRANSFER",
      chainId: "tDVV",
      fromAddress: "ELF_from_tDVV",
      toAddress: "ELF_to_tDVV",
      symbol: "ELF",
      humanAmount: "1",
      rawAmount: "100000000",
      memo: ""
    }
  },
  {
    method: "viewContract",
    payload: {
      chainId: "tDVV",
      contractAddress: "ELF_contract_tDVV",
      methodName: "GetBalance",
      params: { owner: "ELF_owner_tDVV" }
    }
  },
  {
    method: "startCaAuthorization",
    payload: {
      sessionId: "session_01KX5E57",
      purpose: "INTENT_SEND",
      targetId: prepareId,
      chainId: "tDVV",
      payloadHash
    }
  },
  {
    method: "sendCaChallenge",
    payload: {
      sessionId: "session_01KX5E57",
      guardianRef: "guardian_01KX5E57",
      verifierId: "verifier_01KX5E57",
      idempotencyKey: "challenge_01KX5E57"
    }
  },
  {
    method: "submitCaProof",
    payload: {
      sessionId: "session_01KX5E57",
      guardianRef: "guardian_01KX5E57",
      verifierId: "verifier_01KX5E57",
      verificationCode: "TEST_ONLY_CODE",
      idempotencyKey: "proof_01KX5E57"
    }
  },
  { method: "getCaAuthorization", payload: { sessionId: "session_01KX5E57" } }
] as const;

const provisionResult = {
  provisioningId: "provision_01KX5E57",
  walletType: "EOA",
  status: "ACTIVE",
  providerRef: "provider_01KX5E57",
  baseAddress: "ELF_base_address",
  aelfAddress: "ELF_base_address_AELF",
  tdvvAddress: "ELF_base_address_tDVV",
  expiresAt
} as const;

const caAuthorizationResult = {
  sessionId: "session_01KX5E57",
  purpose: "INTENT_SEND",
  targetId: prepareId,
  chainId: "tDVV",
  status: "PROOF_PENDING",
  requiredProofs: 1,
  acceptedProofs: 0,
  ready: false,
  guardians: [
    {
      guardianRef: "guardian_01KX5E57",
      type: "EMAIL",
      display: "o***r@example.invalid",
      verifierOptions: [{ verifierId: "verifier_01KX5E57", name: "Example Verifier" }]
    }
  ],
  expiresAt
} as const;

const preparedDispatchResult = {
  dispatchRef,
  prepareId,
  payloadHash,
  txId,
  signedDigest,
  state: "SIGNED"
} as const;

const recoveredDispatchResult = {
  ...preparedDispatchResult,
  operation: "TRANSFER",
  chainId: "AELF"
} as const;

const submittedDispatchResult = {
  dispatchRef,
  txId,
  signedDigest,
  state: "SUBMITTED"
} as const;

const methodResultFixtures = [
  { method: "health", result: healthResult },
  { method: "provisionWallet", result: provisionResult },
  { method: "getProvision", result: provisionResult },
  {
    method: "getBalance",
    result: {
      chainId: "tDVV",
      address: "ELF_test_address_tDVV",
      symbol: "ELF",
      rawAmount: "100000000",
      decimals: 8
    }
  },
  {
    method: "getPortfolio",
    result: {
      walletId: "wallet_01KX5E57",
      chainId: "tDVV",
      address: "ELF_test_address_tDVV",
      tokens: [],
      nfts: [],
      updatedAt: expiresAt
    }
  },
  {
    method: "getTokenList",
    result: {
      walletId: "wallet_01KX5E57",
      chainId: "AELF",
      address: "ELF_test_address_AELF",
      tokens: [],
      updatedAt: expiresAt
    }
  },
  {
    method: "estimateTransferFee",
    result: { symbol: "ELF", amount: "0.1", rawAmount: "10000000", decimals: 8 }
  },
  { method: "viewContract", result: { value: { balance: "100000000" } } },
  { method: "startCaAuthorization", result: caAuthorizationResult },
  {
    method: "sendCaChallenge",
    result: {
      sessionId: "session_01KX5E57",
      guardianRef: "guardian_01KX5E57",
      status: "CODE_SENT",
      expiresAt
    }
  },
  { method: "submitCaProof", result: caAuthorizationResult },
  { method: "getCaAuthorization", result: caAuthorizationResult },
  { method: "prepareDispatch", result: preparedDispatchResult },
  { method: "submitDispatch", result: submittedDispatchResult },
  { method: "getDispatch", result: recoveredDispatchResult }
] as const;

async function listenOnUnixSocket(
  server: ReturnType<typeof createServer>,
  socketPath: string
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error): void => {
      reject(error);
    };
    server.once("error", onError);
    server.listen(socketPath, () => {
      server.off("error", onError);
      resolve();
    });
  });
}

async function closeServer(server: ReturnType<typeof createServer>): Promise<void> {
  if (!server.listening) {
    return;
  }
  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error === undefined) {
        resolve();
        return;
      }
      reject(error);
    });
  });
}

describe("provider worker RPC contract", () => {
  it("exposes the exact closed method set", () => {
    expect(workerMethodValues).toEqual([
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
    ]);
    expect(workerDispatchOperationValues).toEqual([
      "TRANSFER",
      "CONTRACT_WRITE",
      "CA_RECOVER",
      "CA_GUARDIAN_MUTATION",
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
      "TOKEN_SEED_PAYMENT_APPROVE",
      "TOKEN_SEED_PURCHASE",
      "TOKEN_SEED_APPROVE",
      "TOKEN_CREATE",
      "TOKEN_ISSUE",
      "DAO_CREATE",
      "NFT_SEED_PAYMENT_APPROVE"
    ]);
  });

  it("rejects stale or reordered domain dispatch capability lists", () => {
    const stale = workerDispatchOperationValues.filter((operation) => operation !== "NFT_TRANSFER");
    expect(() =>
      parseWorkerRequest({
        version: 1,
        requestId,
        traceId,
        method: "health",
        payload: { requiredDispatchOperations: stale }
      })
    ).toThrow(/requiredDispatchOperations/u);
    expect(() =>
      parseWorkerResponse(
        {
          version: 1,
          requestId,
          ok: true,
          result: { ...healthResult, dispatchOperations: [...workerDispatchOperationValues].reverse() }
        },
        healthExpectation
      )
    ).toThrow(/dispatchOperations/u);
  });

  it("accepts a versioned request and rejects unknown methods", () => {
    expect(
      parseWorkerRequest({
        version: 1,
        requestId,
        traceId,
        method: "health",
        payload: {}
      })
    ).toEqual({
      version: 1,
      requestId,
      traceId,
      method: "health",
      payload: {}
    });

    expect(() =>
      parseWorkerRequest({
        version: 1,
        requestId,
        traceId,
        method: "executeCommand",
        payload: {}
      })
    ).toThrow(/unknown worker method/u);
  });

  it("rejects request envelope additional fields and malformed IDs", () => {
    expect(() =>
      parseWorkerRequest({
        version: 1,
        requestId,
        traceId,
        method: "health",
        payload: {},
        command: "bun run secret-script.ts"
      })
    ).toThrow(/additional field.*command/u);

    expect(() =>
      parseWorkerRequest({
        version: 1,
        requestId: "request id with spaces",
        traceId,
        method: "health",
        payload: {}
      })
    ).toThrow(/requestId/u);
  });

  it("rejects wrong protocol versions, malformed trace IDs, and malformed dispatch refs", () => {
    expect(() =>
      parseWorkerRequest({
        version: 2,
        requestId,
        traceId,
        method: "health",
        payload: {}
      })
    ).toThrow(/version/u);
    expect(() =>
      parseWorkerRequest({
        version: 1,
        requestId,
        traceId: "trace id with spaces",
        method: "health",
        payload: {}
      })
    ).toThrow(/traceId/u);
    expect(() =>
      parseWorkerRequest({
        version: 1,
        requestId,
        traceId,
        method: "prepareDispatch",
        payload: {
          ...prepareDispatchPayload,
          dispatchRef: "dispatch ref with spaces"
        }
      })
    ).toThrow(/dispatchRef/u);
    expect(() =>
      parseWorkerResponse(
        { version: 2, requestId, ok: true, result: healthResult },
        healthExpectation
      )
    ).toThrow(/version/u);
  });

  it.each([
    {
      parser: "identifier",
      execute: () =>
        parseWorkerRequest({
          version: 1,
          requestId,
          traceId,
          method: "provisionWallet",
          payload: { provisioningId: "provision id", walletType: "EOA" }
        }),
      expected: /provisioningId/u
    },
    {
      parser: "enum",
      execute: () =>
        parseWorkerRequest({
          version: 1,
          requestId,
          traceId,
          method: "getBalance",
          payload: { chainId: "mainnet", address: "ELF_address", symbol: "ELF" }
        }),
      expected: /chainId/u
    },
    {
      parser: "boolean",
      execute: () =>
        parseWorkerResponse(
          {
            version: 1,
            requestId,
            ok: true,
            result: { ...healthResult, healthy: "true" }
          },
          healthExpectation
        ),
      expected: /healthy/u
    },
    {
      parser: "timestamp",
      execute: () =>
        parseWorkerResponse(
          {
            version: 1,
            requestId,
            ok: true,
            result: { ...provisionResult, expiresAt: "tomorrow" }
          },
          { requestId, method: "getProvision" }
        ),
      expected: /expiresAt/u
    },
    {
      parser: "integer",
      execute: () =>
        parseWorkerResponse(
          {
            version: 1,
            requestId,
            ok: true,
            result: {
              chainId: "tDVV",
              address: "ELF_address",
              symbol: "ELF",
              rawAmount: "1",
              decimals: 1.5
            }
          },
          { requestId, method: "getBalance" }
        ),
      expected: /decimals/u
    },
    {
      parser: "unsigned integer",
      execute: () =>
        parseWorkerResponse(
          {
            version: 1,
            requestId,
            ok: true,
            result: {
              chainId: "tDVV",
              address: "ELF_address",
              symbol: "ELF",
              rawAmount: "-1",
              decimals: 8
            }
          },
          { requestId, method: "getBalance" }
        ),
      expected: /rawAmount/u
    },
    {
      parser: "safe JSON",
      execute: () =>
        parseWorkerRequest({
          version: 1,
          requestId,
          traceId,
          method: "viewContract",
          payload: {
            chainId: "tDVV",
            contractAddress: "ELF_contract",
            methodName: "GetBalance",
            params: { amount: Number.NaN }
          }
        }),
      expected: /finite/u
    }
  ])("mutation-protects $parser field semantics", ({ execute, expected }) => {
    expect(execute).toThrow(expected);
  });

  it.each(nonDispatchPayloadFixtures)(
    "validates the exact $method payload through the method registry",
    ({ method, payload }) => {
      const request = {
        version: 1,
        requestId,
        traceId,
        method,
        payload
      };

      expect(parseWorkerRequest(request)).toEqual(request);
      expect(() =>
        parseWorkerRequest({
          ...request,
          payload: { ...payload, unexpectedField: "TEST_ONLY_REJECTED" }
        })
      ).toThrow(/additional field.*unexpectedField/u);
    }
  );

  it("accepts only a closed guardian action on internal CA authorization requests", () => {
    const request = {
      version: 1,
      requestId,
      traceId,
      method: "startCaAuthorization",
      payload: {
        sessionId: "session_guardian_action",
        purpose: "INTENT_SEND",
        targetId: prepareId,
        chainId: "tDVV",
        payloadHash,
        walletRef: "wallet_guardian_action",
        operation: "CA_GUARDIAN_MUTATION",
        guardianAction: "remove"
      }
    } as const;

    expect(parseWorkerRequest(request)).toEqual(request);
    expect(() =>
      parseWorkerRequest({
        ...request,
        payload: { ...request.payload, guardianAction: "replace" }
      })
    ).toThrow(/guardianAction/u);
  });

  it("rejects the reviewed privateKey and environment payload bypasses", () => {
    const provisionWallet = nonDispatchPayloadFixtures.find(
      (fixture) => fixture.method === "provisionWallet"
    );
    const submitCaProof = nonDispatchPayloadFixtures.find(
      (fixture) => fixture.method === "submitCaProof"
    );

    expect(provisionWallet).toBeDefined();
    expect(submitCaProof).toBeDefined();
    expect(() =>
      parseWorkerRequest({
        version: 1,
        requestId,
        traceId,
        method: "provisionWallet",
        payload: { ...provisionWallet?.payload, privateKey: "TEST_ONLY_PRIVATE_KEY" }
      })
    ).toThrow(/additional field.*privateKey/u);
    expect(() =>
      parseWorkerRequest({
        version: 1,
        requestId,
        traceId,
        method: "submitCaProof",
        payload: { ...submitCaProof?.payload, environment: "production" }
      })
    ).toThrow(/additional field.*environment/u);
  });

  it.each([
    { transfer: { credentials: { privateKey: "TEST_ONLY_NESTED_PRIVATE_KEY" } } },
    { operations: [{ walletPassword: "TEST_ONLY_NESTED_PASSWORD" }] },
    { signer: { kind: "local" } }
  ])("recursively rejects secret or signer fields in immutable payloads", (immutablePayload) => {
    const serializedPayload = JSON.stringify(immutablePayload);

    try {
      parseWorkerRequest({
        version: 1,
        requestId,
        traceId,
        method: "prepareDispatch",
        payload: { ...prepareDispatchPayload, immutablePayload }
      });
      throw new Error("expected immutable payload rejection");
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toMatch(/forbidden or invalid JSON field/u);
      for (const value of Object.values(immutablePayload)) {
        expect((error as Error).message).not.toContain(JSON.stringify(value));
      }
      expect((error as Error).message).not.toContain(serializedPayload);
      expect((error as Error).message).not.toContain("TEST_ONLY_NESTED");
    }
  });

  it("bounds immutable payload recursion and rejects accessors without invoking them", () => {
    let nested: Record<string, unknown> = { value: true };
    for (let depth = 0; depth < 10; depth += 1) {
      nested = { value: nested };
    }
    expect(() =>
      parseWorkerRequest({
        version: 1,
        requestId,
        traceId,
        method: "prepareDispatch",
        payload: { ...prepareDispatchPayload, immutablePayload: nested }
      })
    ).toThrow(/nesting exceeds the limit/u);

    let accessorInvoked = false;
    const immutablePayload = Object.defineProperty({}, "amount", {
      enumerable: true,
      get: () => {
        accessorInvoked = true;
        return "TEST_ONLY_ACCESSOR_VALUE";
      }
    });
    expect(() =>
      parseWorkerRequest({
        version: 1,
        requestId,
        traceId,
        method: "prepareDispatch",
        payload: { ...prepareDispatchPayload, immutablePayload }
      })
    ).toThrow(/unsupported properties/u);
    expect(accessorInvoked).toBe(false);
  });

  it("rejects exact CA guardian and verifier additions through the worker response boundary", () => {
    const password = "TEST_ONLY_GUARDIAN_PASSWORD";
    const providerToken = "TEST_ONLY_PROVIDER_TOKEN";

    for (const result of [
      {
        ...caAuthorizationResult,
        guardians: caAuthorizationResult.guardians.map((guardian) => ({
          ...guardian,
          password
        }))
      },
      {
        ...caAuthorizationResult,
        guardians: caAuthorizationResult.guardians.map((guardian) => ({
          ...guardian,
          verifierOptions: guardian.verifierOptions.map((option) => ({
            ...option,
            providerToken
          }))
        }))
      }
    ]) {
      try {
        parseWorkerResponse(
          { version: 1, requestId, ok: true, result },
          { requestId, method: "startCaAuthorization" }
        );
        throw new Error("expected CA result rejection");
      } catch (error) {
        expect(error).toBeInstanceOf(Error);
        expect((error as Error).message).toMatch(/additional field/u);
        expect((error as Error).message).not.toContain(password);
        expect((error as Error).message).not.toContain(providerToken);
      }
    }
  });

  it("requires request correlation and validates success results by method", () => {
    expect(
      parseWorkerResponse(
        {
          version: 1,
          requestId,
          ok: true,
          result: healthResult
        },
        healthExpectation
      )
    ).toEqual({
      version: 1,
      requestId,
      ok: true,
      result: healthResult
    });

    expect(() =>
      parseWorkerResponse(
        {
          version: 1,
          requestId: "req_other",
          ok: true,
          result: healthResult
        },
        healthExpectation
      )
    ).toThrow(/requestId mismatch/u);

    expect(() =>
      parseWorkerResponse(
        {
          version: 1,
          requestId,
          ok: true,
          result: healthResult,
          environment: process.env
        },
        healthExpectation
      )
    ).toThrow(/additional field.*environment/u);

    expect(() =>
      parseWorkerResponse(
        { version: 1, requestId, ok: true, result: healthResult },
        undefined as never
      )
    ).toThrow(/worker response expectation/u);

    expect(() =>
      parseWorkerResponse(
        { version: 1, requestId, ok: true, result: preparedDispatchResult },
        healthExpectation
      )
    ).toThrow(/health result/u);
  });

  it.each(methodResultFixtures)(
    "validates the exact $method result through the method registry",
    ({ method, result }) => {
      const response = { version: 1, requestId, ok: true, result } as const;
      const expectation = { requestId, method } as const;

      expect(parseWorkerResponse(response, expectation)).toEqual(response);
      expect(() =>
        parseWorkerResponse(
          { ...response, result: { ...result, unexpectedResult: "TEST_ONLY_REJECTED" } },
          expectation
        )
      ).toThrow(/additional field.*unexpectedResult/u);
    }
  );

  it("never returns signed bytes from a prepared dispatch response", () => {
    expect(() =>
      parseWorkerResponse(
        {
          version: 1,
          requestId,
          ok: true,
          result: { ...preparedDispatchResult, signedBytes: "TEST_ONLY_SIGNED_BYTES" }
        },
        { requestId, method: "prepareDispatch" }
      )
    ).toThrow(/additional field.*signedBytes/u);
  });

  it.each(["stack", "environment", "rawProviderData", "command"])(
    "rejects secret-shaped error field %s",
    (field) => {
      expect(() =>
        parseWorkerResponse(
          {
            version: 1,
            requestId,
            ok: false,
            error: {
              code: "PROVIDER_UNAVAILABLE",
              message: "Provider temporarily unavailable",
              retriable: true,
              [field]: "TEST_ONLY_SENSITIVE_DETAIL"
            }
          },
          healthExpectation
        )
      ).toThrow(new RegExp(`additional field.*${field}`, "u"));
    }
  );

  it.each([
    "stack: Error: provider failed",
    "environment: production",
    "filesystem path: /opt/provider/journal.db",
    "SDK raw response: status 500",
    "command failed with exit code 1",
    "privateKey=TEST_ONLY_SECRET"
  ])("rejects sensitive detail embedded in an error message", (message) => {
    expect(() =>
      parseWorkerResponse(
        {
          version: 1,
          requestId,
          ok: false,
          error: {
            code: "PROVIDER_ERROR",
            message,
            retriable: false
          }
        },
        healthExpectation
      )
    ).toThrow(/sensitive detail/u);
  });

  it("accepts only the controlled public error catalog tuple", () => {
    expect(
      parseWorkerResponse(
        {
          version: 1,
          requestId,
          ok: false,
          error: {
            code: "PROVIDER_UNAVAILABLE",
            message: "Provider temporarily unavailable",
            retriable: true
          }
        },
        healthExpectation
      )
    ).toEqual({
      version: 1,
      requestId,
      ok: false,
      error: {
        code: "PROVIDER_UNAVAILABLE",
        message: "Provider temporarily unavailable",
        retriable: true
      }
    });

    expect(() =>
      parseWorkerResponse(
        {
          version: 1,
          requestId,
          ok: false,
          error: {
            code: "PROVIDER_UNAVAILABLE",
            message: "A different sanitized message",
            retriable: true
          }
        },
        healthExpectation
      )
    ).toThrow(/public error catalog/u);
  });

  it("validates closed dispatch preparation requests", () => {
    const request = {
      version: 1,
      requestId,
      traceId,
      method: "prepareDispatch",
      payload: prepareDispatchPayload
    } as const;

    expect(parseWorkerRequest(request)).toEqual(request);
    expect(() =>
      parseWorkerRequest({
        ...request,
        payload: { ...prepareDispatchPayload, operation: "RAW_SIGN" }
      })
    ).toThrow(/operation/u);
    expect(() =>
      parseWorkerRequest({
        ...request,
        payload: { ...prepareDispatchPayload, payloadHash: "not-a-hash" }
      })
    ).toThrow(/payloadHash/u);
    expect(() =>
      parseWorkerRequest({
        ...request,
        payload: { ...prepareDispatchPayload, privateKey: "TEST_ONLY_SECRET" }
      })
    ).toThrow(/additional field.*privateKey/u);
  });

  it("validates txId and digest formats on prepared results", () => {
    const valid = {
      dispatchRef,
      prepareId,
      payloadHash,
      txId,
      signedDigest,
      state: "SIGNED"
    } as const;

    const parse = (result: unknown): unknown =>
      parseWorkerResponse(
        { version: 1, requestId, ok: true, result },
        { requestId, method: "prepareDispatch" }
      );

    expect(parse(valid)).toEqual({ version: 1, requestId, ok: true, result: valid });
    expect(() => parse({ ...valid, txId: "tx_invalid" })).toThrow(/txId/u);
    expect(() => parse({ ...valid, signedDigest: "digest_invalid" })).toThrow(/signedDigest/u);
    expect(() => parse({ ...valid, signedBytes: "TEST_ONLY_SECRET" })).toThrow(
      /additional field.*signedBytes/u
    );
  });

  it("validates closed dispatch submission requests and results", () => {
    const request = {
      dispatchRef,
      prepareId,
      payloadHash,
      txId,
      signedDigest
    };
    const result = {
      dispatchRef,
      txId,
      signedDigest,
      state: "SUBMITTED"
    } as const;

    const requestEnvelope = {
      version: 1,
      requestId,
      traceId,
      method: "submitDispatch",
      payload: request
    } as const;
    const parseResult = (value: unknown): unknown =>
      parseWorkerResponse(
        { version: 1, requestId, ok: true, result: value },
        { requestId, method: "submitDispatch" }
      );

    expect(parseWorkerRequest(requestEnvelope)).toEqual(requestEnvelope);
    expect(parseResult(result)).toEqual({ version: 1, requestId, ok: true, result });
    expect(() =>
      parseWorkerRequest({
        ...requestEnvelope,
        payload: { ...request, nonce: "secret-nonce" }
      })
    ).toThrow(/additional field.*nonce/u);
    expect(() => parseResult({ ...result, rawProviderData: {} })).toThrow(
      /additional field.*rawProviderData/u
    );
  });
});

describe("production provider worker client boundary", () => {
  it("validates requests before transport and responses after transport", async () => {
    let responseFrame = JSON.stringify({
      version: 1,
      requestId,
      ok: true,
      result: healthResult
    });
    const exchangedFrames: string[] = [];
    const client = new ProviderWorkerClient({
      exchange: async (frame) => {
        exchangedFrames.push(frame);
        return responseFrame;
      }
    });

    await expect(
      client.request({
        version: 1,
        requestId,
        traceId: "trace id with spaces",
        method: "health",
        payload: {}
      })
    ).rejects.toThrow(/traceId/u);
    expect(exchangedFrames).toHaveLength(0);

    await expect(
      client.request({ version: 1, requestId, traceId, method: "health", payload: {} })
    ).resolves.toEqual({ version: 1, requestId, ok: true, result: healthResult });
    expect(exchangedFrames).toHaveLength(1);
    expect(exchangedFrames[0]).not.toContain("\n");
    expect(JSON.parse(exchangedFrames[0] ?? "")).toEqual({
      version: 1,
      requestId,
      traceId,
      method: "health",
      payload: {}
    });

    responseFrame = JSON.stringify({
      version: 2,
      requestId,
      ok: true,
      result: healthResult
    });
    await expect(
      client.request({ version: 1, requestId, traceId, method: "health", payload: {} })
    ).rejects.toThrow(/version/u);

    responseFrame = "{not-json";
    await expect(
      client.request({ version: 1, requestId, traceId, method: "health", payload: {} })
    ).rejects.toThrow(/valid JSON/u);
  });

  it("round-trips one bounded newline-delimited frame over a real Unix socket", async () => {
    const directory = await mkdtemp(join(tmpdir(), "provider-worker-client-"));
    const socketPath = join(directory, "worker.sock");
    let receivedWireData = "";
    const server = createServer((socket) => {
      socket.on("data", (chunk) => {
        receivedWireData += chunk.toString("utf8");
        const delimiterIndex = receivedWireData.indexOf("\n");
        if (delimiterIndex < 0) {
          return;
        }
        const request = JSON.parse(receivedWireData.slice(0, delimiterIndex)) as {
          requestId: string;
        };
        socket.end(
          `${JSON.stringify({
            version: 1,
            requestId: request.requestId,
            ok: true,
            result: healthResult
          })}\n`
        );
      });
    });

    await listenOnUnixSocket(server, socketPath);
    try {
      const client = new ProviderWorkerClient(
        new UnixSocketProviderWorkerTransport({
          socketPath,
          requestTimeoutMs: 1_000,
          maxFrameBytes: 4_096
        })
      );

      await expect(
        client.request({ version: 1, requestId, traceId, method: "health", payload: {} })
      ).resolves.toEqual({ version: 1, requestId, ok: true, result: healthResult });
      expect(receivedWireData.endsWith("\n")).toBe(true);
      expect(receivedWireData.indexOf("\n")).toBe(receivedWireData.length - 1);
    } finally {
      await closeServer(server);
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("rejects a Unix socket response that exceeds the configured frame bound", async () => {
    const directory = await mkdtemp(join(tmpdir(), "provider-worker-bound-"));
    const socketPath = join(directory, "worker.sock");
    const server = createServer((socket) => {
      socket.once("data", () => {
        socket.end(`${"x".repeat(257)}\n`);
      });
    });

    await listenOnUnixSocket(server, socketPath);
    try {
      const transport = new UnixSocketProviderWorkerTransport({
        socketPath,
        requestTimeoutMs: 1_000,
        maxFrameBytes: 256
      });
      await expect(transport.exchange("{}")).rejects.toThrow(/frame size limit/u);
    } finally {
      await closeServer(server);
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("validates Unix socket transport paths, timeouts, and frame bounds", async () => {
    for (const socketPath of ["", "bad\0path", "bad\npath", "bad\rpath"]) {
      expect(() => new UnixSocketProviderWorkerTransport({
        socketPath,
        requestTimeoutMs: 100
      })).toThrow(/socket path/u);
    }
    for (const requestTimeoutMs of [0, -1, 1.5]) {
      expect(() => new UnixSocketProviderWorkerTransport({
        socketPath: "/tmp/provider-worker-validation.sock",
        requestTimeoutMs
      })).toThrow(/positive integer/u);
    }
    for (const maxFrameBytes of [0, -1, 1.5, 16_777_217]) {
      expect(() => new UnixSocketProviderWorkerTransport({
        socketPath: "/tmp/provider-worker-validation.sock",
        requestTimeoutMs: 100,
        maxFrameBytes
      })).toThrow(/frame bound/u);
      expect(() => new ProviderWorkerClient({ exchange: async () => "{}" }, maxFrameBytes)).toThrow(
        /frame bound/u
      );
    }

    const transport = new UnixSocketProviderWorkerTransport({
      socketPath: "/tmp/provider-worker-validation.sock",
      requestTimeoutMs: 100
    });
    await expect(transport.exchange("")).rejects.toThrow(/newline-free/u);
    await expect(transport.exchange("bad\nframe")).rejects.toThrow(/newline-free/u);
    await expect(transport.exchange("bad\rframe")).rejects.toThrow(/newline-free/u);
    await expect(transport.exchange("{}", 0)).rejects.toThrow(/positive integer/u);

    const boundedClient = new ProviderWorkerClient({
      exchange: async () => "x".repeat(257)
    }, 256);
    await expect(
      boundedClient.request({ version: 1, requestId, traceId, method: "health", payload: {} })
    ).rejects.toThrow(/response.*size limit/u);
  });

  it("rejects empty, multiple, invalid UTF-8, and unterminated worker responses", async () => {
    const cases: Array<{ bytes: Buffer; expected: RegExp }> = [
      { bytes: Buffer.from("\n"), expected: /frame is empty/u },
      { bytes: Buffer.from("{}\n{}"), expected: /more than one frame/u },
      { bytes: Buffer.from([0xff, 0x0a]), expected: /valid UTF-8/u },
      { bytes: Buffer.from("{}"), expected: /before a newline delimiter/u }
    ];

    for (const [index, testCase] of cases.entries()) {
      const directory = await mkdtemp(join(tmpdir(), `provider-worker-invalid-${index}-`));
      const socketPath = join(directory, "worker.sock");
      const server = createServer((socket) => {
        socket.once("data", () => socket.end(testCase.bytes));
      });
      await listenOnUnixSocket(server, socketPath);
      try {
        const transport = new UnixSocketProviderWorkerTransport({
          socketPath,
          requestTimeoutMs: 1_000,
          maxFrameBytes: 256
        });
        await expect(transport.exchange("{}")).rejects.toThrow(testCase.expected);
      } finally {
        await closeServer(server);
        await rm(directory, { recursive: true, force: true });
      }
    }
  });

  it("fails closed for unavailable and timed-out Unix socket workers", async () => {
    const unavailable = new UnixSocketProviderWorkerTransport({
      socketPath: join(tmpdir(), `missing-provider-worker-${Date.now()}.sock`),
      requestTimeoutMs: 100
    });
    await expect(unavailable.exchange("{}")).rejects.toThrow(/transport is unavailable/u);

    const directory = await mkdtemp(join(tmpdir(), "provider-worker-timeout-"));
    const socketPath = join(directory, "worker.sock");
    const server = createServer((socket) => {
      socket.once("data", () => undefined);
    });
    await listenOnUnixSocket(server, socketPath);
    try {
      const transport = new UnixSocketProviderWorkerTransport({
        socketPath,
        requestTimeoutMs: 20
      });
      await expect(transport.exchange("{}")).rejects.toThrow(/timed out/u);
    } finally {
      await closeServer(server);
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("rejects an oversized response before a newline delimiter arrives", async () => {
    const directory = await mkdtemp(join(tmpdir(), "provider-worker-no-delimiter-bound-"));
    const socketPath = join(directory, "worker.sock");
    const server = createServer((socket) => {
      socket.once("data", () => socket.end("x".repeat(257)));
    });
    await listenOnUnixSocket(server, socketPath);
    try {
      const transport = new UnixSocketProviderWorkerTransport({
        socketPath,
        requestTimeoutMs: 1_000,
        maxFrameBytes: 256
      });
      await expect(transport.exchange("{}")).rejects.toThrow(/frame size limit/u);
    } finally {
      await closeServer(server);
      await rm(directory, { recursive: true, force: true });
    }
  });
});

describe("production closure public DTOs", () => {
  const publicDtoCodec = new ProductionClosurePublicCodec();

  it("mirrors the exact contract and data-model closed sets from one chain SSOT", () => {
    expect(productionChainIdValues).toBe(gatewayChainIdValues);
    expect(productionChainIdValues).toEqual(["AELF", "tDVV"]);
    expect(walletProvisionStatusValues).toEqual([
      "PENDING",
      "AUTH_REQUIRED",
      "PROVISIONING",
      "ACTIVE",
      "FAILED"
    ]);
    expect(caAuthPurposeValues).toEqual(["WALLET_CREATE", "INTENT_SEND"]);
    expect(caAuthSessionStatusValues).toEqual([
      "CHALLENGE_REQUIRED",
      "PROOF_PENDING",
      "READY",
      "CONSUMED",
      "EXPIRED",
      "FAILED"
    ]);
  });

  it("accepts bounded public wallet, CA session and send-in-progress states", () => {
    const wallet = {
      provisioningId: "provision_01KX5E57",
      walletType: "CA",
      status: "AUTH_REQUIRED",
      authSessionId: "session_01KX5E57",
      maskedIdentifier: "o***r@example.invalid",
      expiresAt: "2030-01-01T00:00:00.000Z"
    } as const;
    const session = {
      sessionId: "session_01KX5E57",
      purpose: "WALLET_CREATE",
      targetId: "provision_01KX5E57",
      chainId: "tDVV",
      status: "PROOF_PENDING",
      requiredProofs: 1,
      acceptedProofs: 0,
      ready: false,
      guardians: [
        {
          guardianRef: "guardian_01KX5E57",
          type: "EMAIL",
          display: "o***r@example.invalid",
          verifierOptions: [{ verifierId: "verifier_01KX5E57", name: "Example Verifier" }]
        }
      ],
      expiresAt: "2030-01-01T00:00:00.000Z"
    } as const;
    const inProgress = {
      prepareId,
      chainId: "tDVV",
      status: "SEND_IN_PROGRESS",
      retryAfterSeconds: 2
    } as const;

    expect(publicDtoCodec.mapWalletProvision(wallet)).toEqual(wallet);
    expect(publicDtoCodec.mapCaAuthSession(session)).toEqual(session);
    expect(publicDtoCodec.mapSendInProgress(inProgress)).toEqual(inProgress);
  });

  it("rejects private/additional public DTO fields", () => {
    expect(() =>
      publicDtoCodec.mapWalletProvision({
        provisioningId: "provision_01KX5E57",
        walletType: "EOA",
        status: "ACTIVE",
        walletId: "wallet_01KX5E57",
        expiresAt: "2030-01-01T00:00:00.000Z",
        storageRef: "/private/wallet.json"
      })
    ).toThrow(/additional field.*storageRef/u);

    expect(() =>
      publicDtoCodec.mapSendInProgress({
        prepareId,
        chainId: "AELF",
        status: "SEND_IN_PROGRESS",
        retryAfterSeconds: 2,
        txId
      })
    ).toThrow(/additional field.*txId/u);

    expect(() =>
      publicDtoCodec.mapCaAuthSession({
        ...caAuthorizationResult,
        guardians: caAuthorizationResult.guardians.map((guardian) => ({
          ...guardian,
          password: "TEST_ONLY_GUARDIAN_PASSWORD"
        }))
      })
    ).toThrow(/additional field.*password/u);
  });
});
