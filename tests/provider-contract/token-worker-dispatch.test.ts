import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { EncryptedDispatchJournal } from "../../provider-worker/journal.js";
import {
  EoaWorkerProvider,
  type EoaWorkerSdk
} from "../../provider-worker/providers/eoa.js";
import {
  planDomainContractOperation,
  type DomainContractOperation
} from "../../provider-worker/providers/domain-contract-planner.js";
import type {
  PrepareDispatchRequest,
  WorkerChainId
} from "../../src/adapters/provider-worker-contract.js";
import {
  buildDomainIntentMetadata,
  createProviderSnapshot,
  type DomainWorkflowStage,
  type PublicJsonObject
} from "../../src/domain/domain-intent.js";
import {
  tokenOperationKinds,
  type TokenOperationKind
} from "../../src/domain/token-operation.js";

const require = createRequire(import.meta.url);
const AElf = require("aelf-sdk") as AelfCodecRuntime;
const observedAt = "2099-12-31T23:00:00.000Z";
const expiresAt = "2100-01-01T00:00:00.000Z";
const contractSetHash = "a".repeat(64);
const quoteId = "b".repeat(64);
const proxyAccountHash = "c".repeat(64);
const multiTokenAelf = syntheticAddress(1);
const symbolRegister = syntheticAddress(2);
const tokenAdapter = syntheticAddress(3);
const multiTokenTdvv = syntheticAddress(4);
const proxyAccount = syntheticAddress(5);
const ownerAddress = syntheticAddress(6);
const proxyIssuer = syntheticAddress(7);
const issueRecipient = syntheticAddress(8);

interface ProtobufType {
  encode(message: unknown): { finish(): Uint8Array };
  decode(bytes: Uint8Array): unknown;
}

interface AelfCodecRuntime {
  pbjs: {
    Root: {
      fromJSON(schema: unknown): {
        lookupType(name: string): ProtobufType;
      };
    };
  };
  utils: {
    base58: {
      encode(bytes: Uint8Array): string;
      decode(value: string): Uint8Array;
    };
  };
}

interface TokenFixture {
  kind: TokenOperationKind;
  chainId: WorkerChainId;
  workflowStage: DomainWorkflowStage;
  contracts: Record<string, string>;
  payload: PublicJsonObject;
  quote?: PublicJsonObject;
  simulation?: PublicJsonObject;
  expected: DomainContractOperation;
}

describe("Token worker one-effect dispatch", () => {
  it("maps all five immutable Token intents to one fixed reviewed contract call", () => {
    const fixtures = tokenFixtures();

    expect(fixtures.map((fixture) => fixture.kind)).toEqual(tokenOperationKinds);
    for (const fixture of fixtures) {
      const planned = planDomainContractOperation(buildTokenRequest(fixture));

      if (fixture.kind === "TOKEN_ISSUE") {
        expect(planned.contractAddress).toBe(proxyAccount);
        expect(planned.methodName).toBe("ForwardCall");
        expect(planned.params).toEqual({
          proxyAccountHash,
          contractAddress: multiTokenTdvv,
          methodName: "Issue",
          args: expect.any(String)
        });
        expect(decodeIssueArgs(readText(planned.params.args))).toEqual({
          symbol: "AGENT",
          amount: "500000000000000000",
          memo: "Initial bounded issue",
          to: issueRecipient
        });
        expect(planned.params).not.toHaveProperty("issueInput");
      } else {
        expect(planned).toEqual(fixture.expected);
      }
      expect(Object.isFrozen(planned)).toBe(true);
      expect(Object.isFrozen(planned.params)).toBe(true);
    }
  });

  it.each(tokenOperationKinds)("rejects missing, extra, or drifted contracts for %s", (kind) => {
    const fixture = fixtureFor(kind);
    const withExtraContract = {
      ...fixture,
      contracts: { ...fixture.contracts, arbitraryProviderWrite: syntheticAddress(9) }
    };

    expect(() => planDomainContractOperation(buildTokenRequest(withExtraContract))).toThrow(
      /dispatch integrity validation failed/iu
    );

    const requiredContract = Object.keys(fixture.contracts)[0];
    if (requiredContract === undefined) {
      throw new Error("Token fixture must contain a reviewed contract");
    }
    const missingContracts = { ...fixture.contracts };
    delete missingContracts[requiredContract];
    expect(() =>
      planDomainContractOperation(buildTokenRequest({ ...fixture, contracts: missingContracts }))
    ).toThrow(/reviewed snapshot contract|snapshot contract|dispatch integrity validation failed/iu);

    const request = buildTokenRequest(fixture);
    request.payloadHash = "f".repeat(64);
    expect(() => planDomainContractOperation(request)).toThrow(/dispatch integrity validation failed/iu);
  });

  it("plans one Buy when reviewed allowance is sufficient and payment approval is null", () => {
    const fixture = fixtureFor("TOKEN_SEED_PURCHASE");
    const payload = structuredClone(fixture.payload);
    payload.paymentApprovalPrepareId = null;
    const request = buildTokenRequest({ ...fixture, payload });

    expect(planDomainContractOperation(request)).toEqual({
      contractAddress: symbolRegister,
      methodName: "Buy",
      params: { symbol: "AGENT", issueTo: ownerAddress }
    });
  });

  it("rejects mutable methods, widened effects, and opaque issue args before planning", () => {
    const cases: Array<{ kind: TokenOperationKind; mutate(payload: PublicJsonObject): void }> = [
      {
        kind: "TOKEN_SEED_PURCHASE",
        mutate(payload) {
          payload.method = "ApproveAndBuy";
        }
      },
      {
        kind: "TOKEN_CREATE",
        mutate(payload) {
          payload.backendSave = true;
        }
      },
      {
        kind: "TOKEN_ISSUE",
        mutate(payload) {
          const input = readObject(payload.contractInput);
          input.args = "opaque-client-bytes";
        }
      }
    ];

    for (const candidate of cases) {
      const fixture = fixtureFor(candidate.kind);
      const payload = structuredClone(fixture.payload);
      candidate.mutate(payload);
      expect(() => buildTokenRequest({ ...fixture, payload })).toThrow(
        /unexpected|must be|forbidden|method/iu
      );
    }
  });

  it.each(tokenOperationKinds)(
    "signs and submits %s once across 100 duplicates and a worker restart",
    async (kind) => {
      const dataDir = await mkdtemp(join(tmpdir(), "token-worker-dispatch-"));
      const journalKey = Buffer.alloc(32, 11);
      const journal = await EncryptedDispatchJournal.open({ dataDir, key: journalKey });
      const fixture = fixtureFor(kind);
      const request = buildTokenRequest(fixture);
      const signedBytes = Buffer.from(`signed-token-effect:${kind}`, "utf8");
      const txId = sha256(signedBytes);
      let signCount = 0;
      let submitCount = 0;
      const submittedDigests: string[] = [];
      const sdk = fakeSdk({
        async prepareSignedTransaction(input) {
          const planned = planDomainContractOperation(input);
          expect(planned.contractAddress).toBe(fixture.expected.contractAddress);
          expect(planned.methodName).toBe(fixture.expected.methodName);
          signCount += 1;
          return { txId, signedTransaction: Buffer.from(signedBytes) };
        },
        async submitSignedTransaction(input) {
          submitCount += 1;
          submittedDigests.push(sha256(input.signedTransaction));
          expect(input.txId).toBe(txId);
          return { txId };
        }
      });

      try {
        const provider = new EoaWorkerProvider({ journal, sdk });
        const preparedResults = await Promise.all(
          Array.from({ length: 100 }, async () => await provider.prepareDispatch(request))
        );
        const prepared = preparedResults[0];
        if (prepared === undefined) {
          throw new Error("Expected one prepared Token dispatch");
        }

        const restarted = new EoaWorkerProvider({ journal, sdk });
        await expect(restarted.prepareDispatch(request)).resolves.toEqual(prepared);
        const submitRequest = {
          dispatchRef: request.dispatchRef,
          prepareId: request.prepareId,
          payloadHash: request.payloadHash,
          txId: prepared.txId,
          signedDigest: prepared.signedDigest
        };
        const submitted = await Promise.all(
          Array.from({ length: 100 }, async () => await restarted.submitDispatch(submitRequest))
        );

        expect(new Set(preparedResults.map((result) => result.txId))).toEqual(new Set([txId]));
        expect(new Set(submitted.map((result) => result.txId))).toEqual(new Set([txId]));
        expect(signCount).toBe(1);
        expect(submitCount).toBe(1);
        expect(submittedDigests).toEqual([sha256(signedBytes)]);
        expect(JSON.stringify(prepared)).not.toMatch(
          /signedBytes|signedTransaction|rawTransaction|privateKey|mnemonic|keystore/iu
        );
        await expect(journal.getPublic(request.dispatchRef)).resolves.toMatchObject({
          txId,
          signedDigest: sha256(signedBytes),
          state: "SUBMITTED"
        });
      } finally {
        await journal.close();
        journalKey.fill(0);
        signedBytes.fill(0);
        await rm(dataDir, { recursive: true, force: true });
      }
    }
  );

  it.each(tokenTamperCases())(
    "rejects $name before signer or submit",
    async ({ kind, mutate }) => {
      const dataDir = await mkdtemp(join(tmpdir(), "token-worker-invalid-"));
      const journalKey = Buffer.alloc(32, 12);
      const journal = await EncryptedDispatchJournal.open({ dataDir, key: journalKey });
      const request = buildTokenRequest(fixtureFor(kind));
      mutate(request);
      let signCount = 0;
      let submitCount = 0;
      const sdk = fakeSdk({
        async prepareSignedTransaction(input) {
          const planned = planDomainContractOperation(input);
          signCount += 1;
          return {
            txId: "d".repeat(64),
            signedTransaction: Buffer.from(JSON.stringify(planned), "utf8")
          };
        },
        async submitSignedTransaction() {
          submitCount += 1;
          return { txId: "d".repeat(64) };
        }
      });

      try {
        const provider = new EoaWorkerProvider({ journal, sdk });
        await expect(provider.prepareDispatch(request)).rejects.toMatchObject({
          code: "DISPATCH_INTEGRITY_ERROR",
          retriable: false
        });
        expect(signCount).toBe(0);
        expect(submitCount).toBe(0);
      } finally {
        await journal.close();
        journalKey.fill(0);
        await rm(dataDir, { recursive: true, force: true });
      }
    }
  );
});

interface TokenTamperCase {
  name: string;
  kind: TokenOperationKind;
  mutate(request: PrepareDispatchRequest): void;
}

function tokenTamperCases(): TokenTamperCase[] {
  return [
    {
      name: "chain drift",
      kind: "TOKEN_SEED_PURCHASE",
      mutate(request) {
        request.chainId = "tDVV";
      }
    },
    {
      name: "workflow stage drift",
      kind: "TOKEN_CREATE",
      mutate(request) {
        immutableRecord(request).workflowStage = "PREREQUISITE";
      }
    },
    {
      name: "workflow id drift",
      kind: "TOKEN_CREATE",
      mutate(request) {
        immutableRecord(request).workflowId = "workflow-tampered";
      }
    },
    {
      name: "summary drift",
      kind: "TOKEN_CREATE",
      mutate(request) {
        readObject(immutableRecord(request).summary).action = "TOKEN_ISSUE";
      }
    },
    {
      name: "stale provider snapshot",
      kind: "TOKEN_CREATE",
      mutate(request) {
        readObject(immutableRecord(request).providerSnapshot).expiresAt =
          "2000-01-01T00:00:00.000Z";
      }
    },
    {
      name: "quote drift",
      kind: "TOKEN_SEED_PURCHASE",
      mutate(request) {
        const snapshot = readObject(immutableRecord(request).providerSnapshot);
        readObject(snapshot.quote).quoteId = "e".repeat(64);
      }
    },
    {
      name: "purchase cap drift",
      kind: "TOKEN_SEED_PURCHASE",
      mutate(request) {
        readObject(immutableRecord(request).domainPayload).maxPayment = "1";
      }
    },
    {
      name: "contract-set drift",
      kind: "TOKEN_SEED_PURCHASE",
      mutate(request) {
        const snapshot = readObject(immutableRecord(request).providerSnapshot);
        readObject(snapshot.contracts).symbolRegister = syntheticAddress(10);
      }
    },
    {
      name: "payment approval spender drift",
      kind: "TOKEN_SEED_PAYMENT_APPROVE",
      mutate(request) {
        readObject(immutableRecord(request).domainPayload).spender = syntheticAddress(11);
      }
    },
    {
      name: "SEED approval amount drift",
      kind: "TOKEN_SEED_APPROVE",
      mutate(request) {
        const payload = readObject(immutableRecord(request).domainPayload);
        readObject(payload.contractInput).amount = "2";
      }
    },
    {
      name: "confirmed prerequisite drift",
      kind: "TOKEN_CREATE",
      mutate(request) {
        const payload = readObject(immutableRecord(request).domainPayload);
        readObject(payload.confirmedSeed).purchasePrepareId = "prep_other_purchase";
      }
    },
    {
      name: "proxy issuer drift",
      kind: "TOKEN_ISSUE",
      mutate(request) {
        const payload = readObject(immutableRecord(request).domainPayload);
        readObject(payload.confirmedCreate).proxyIssuer = syntheticAddress(12);
      }
    },
    {
      name: "proxy hash drift",
      kind: "TOKEN_ISSUE",
      mutate(request) {
        const payload = readObject(immutableRecord(request).domainPayload);
        readObject(payload.confirmedCreate).proxyAccountHash = "f".repeat(64);
      }
    },
    {
      name: "issue recipient drift",
      kind: "TOKEN_ISSUE",
      mutate(request) {
        const payload = readObject(immutableRecord(request).domainPayload);
        const input = readObject(payload.contractInput);
        readObject(input.issueInput).to = syntheticAddress(13);
      }
    }
  ];
}

function immutableRecord(request: PrepareDispatchRequest): PublicJsonObject {
  return request.immutablePayload as PublicJsonObject;
}

function tokenFixtures(): TokenFixture[] {
  const confirmedSeed = {
    chainId: "AELF",
    purchasePrepareId: "prep_token_seed_purchase",
    purchaseTxId: "tx_token_seed_purchase",
    seedSymbol: "SEED-321",
    tokenSymbol: "AGENT"
  };
  const quote = {
    quoteId,
    contractSetHash,
    maxPayment: "2",
    symbol: "AGENT",
    tokenType: "FT",
    status: "AVAILABLE",
    priceSymbol: "ELF",
    priceAmount: "2",
    quotedAt: observedAt,
    expiresAt
  };
  const aelfContracts = {
    multiToken: multiTokenAelf,
    symbolRegister,
    tokenAdapter
  };
  const simulation = { contractSetHash, succeeded: true };
  const createInput = {
    symbol: "AGENT",
    tokenName: "Agent Token",
    seedSymbol: "SEED-321",
    totalSupply: "1000000000000000000",
    decimals: 8,
    owner: ownerAddress,
    issuer: proxyIssuer,
    isBurnable: true,
    issueChainId: 1_866_392,
    externalInfo: { value: { website: "https://example.invalid/token" } }
  };
  const issueInput = {
    symbol: "AGENT",
    amount: "500000000000000000",
    memo: "Initial bounded issue",
    to: issueRecipient
  };

  return [
    {
      kind: "TOKEN_SEED_PAYMENT_APPROVE",
      chainId: "AELF",
      workflowStage: "PREREQUISITE",
      contracts: aelfContracts,
      quote,
      payload: {
        contract: multiTokenAelf,
        method: "Approve",
        contractInput: { symbol: "ELF", spender: symbolRegister, amount: "200000000" },
        symbol: "ELF",
        spender: symbolRegister,
        amount: "2",
        decimals: 8,
        rawAmount: "200000000",
        maxPayment: "2",
        quoteId,
        quoteExpiresAt: expiresAt,
        contractSetHash
      },
      expected: {
        contractAddress: multiTokenAelf,
        methodName: "Approve",
        params: { symbol: "ELF", spender: symbolRegister, amount: "200000000" }
      }
    },
    {
      kind: "TOKEN_SEED_PURCHASE",
      chainId: "AELF",
      workflowStage: "TARGET",
      contracts: aelfContracts,
      quote,
      payload: {
        contract: symbolRegister,
        method: "Buy",
        contractInput: { symbol: "AGENT", issueTo: ownerAddress },
        symbol: "AGENT",
        priceSymbol: "ELF",
        paymentAmount: "2",
        paymentDecimals: 8,
        maxPayment: "2",
        issueTo: ownerAddress,
        quoteId,
        quotedAt: observedAt,
        quoteExpiresAt: expiresAt,
        contractSetHash,
        paymentApprovalPrepareId: "prep_token_seed_payment_approve"
      },
      expected: {
        contractAddress: symbolRegister,
        methodName: "Buy",
        params: { symbol: "AGENT", issueTo: ownerAddress }
      }
    },
    {
      kind: "TOKEN_SEED_APPROVE",
      chainId: "AELF",
      workflowStage: "PREREQUISITE",
      contracts: aelfContracts,
      simulation,
      payload: {
        contract: multiTokenAelf,
        method: "Approve",
        contractInput: { symbol: "SEED-321", spender: tokenAdapter, amount: "1" },
        confirmedSeed,
        spender: tokenAdapter,
        maxSeedAmount: "1",
        contractSetHash
      },
      expected: {
        contractAddress: multiTokenAelf,
        methodName: "Approve",
        params: { symbol: "SEED-321", spender: tokenAdapter, amount: "1" }
      }
    },
    {
      kind: "TOKEN_CREATE",
      chainId: "AELF",
      workflowStage: "TARGET",
      contracts: aelfContracts,
      simulation,
      payload: {
        contract: tokenAdapter,
        method: "CreateToken",
        contractInput: createInput,
        confirmedSeed,
        issueChain: "tDVV",
        contractSetHash
      },
      expected: {
        contractAddress: tokenAdapter,
        methodName: "CreateToken",
        params: createInput
      }
    },
    {
      kind: "TOKEN_ISSUE",
      chainId: "tDVV",
      workflowStage: "TARGET",
      contracts: { multiToken: multiTokenTdvv, proxyAccount },
      simulation,
      payload: {
        contract: proxyAccount,
        method: "ForwardCall",
        contractInput: {
          proxyAccountHash,
          contractAddress: multiTokenTdvv,
          methodName: "Issue",
          issueInput
        },
        confirmedCreate: {
          chainId: "tDVV",
          createPrepareId: "prep_token_create",
          createTxId: "tx_token_create",
          symbol: "AGENT",
          proxyIssuer,
          proxyAccountHash,
          totalSupply: "1000000000000000000"
        },
        maxIssueAmount: "500000000000000000",
        contractSetHash
      },
      expected: {
        contractAddress: proxyAccount,
        methodName: "ForwardCall",
        params: {
          proxyAccountHash,
          contractAddress: multiTokenTdvv,
          methodName: "Issue",
          args: "filled-by-planner"
        }
      }
    }
  ];
}

function fixtureFor(kind: TokenOperationKind): TokenFixture {
  const fixture = tokenFixtures().find((candidate) => candidate.kind === kind);
  if (fixture === undefined) {
    throw new Error(`Missing Token fixture for ${kind}`);
  }
  return fixture;
}

function buildTokenRequest(fixture: TokenFixture): PrepareDispatchRequest {
  const workflowId = `workflow-${fixture.kind.toLowerCase()}`;
  const providerSnapshot = createProviderSnapshot({
    provider: "eforest",
    packageVersion: "0.4.3",
    chainId: fixture.chainId,
    contracts: fixture.contracts,
    observedAt,
    expiresAt,
    ...(fixture.quote === undefined ? {} : { quote: fixture.quote }),
    ...(fixture.simulation === undefined ? {} : { simulation: fixture.simulation })
  });
  const summary = { action: fixture.kind, workflowId };
  const metadata = buildDomainIntentMetadata({
    kind: fixture.kind,
    chainId: fixture.chainId,
    workflowId,
    workflowStage: fixture.workflowStage,
    payload: fixture.payload,
    summary,
    providerSnapshot
  });

  return {
    dispatchRef: `dispatch-${fixture.kind.toLowerCase()}`,
    prepareId: `prepare-${fixture.kind.toLowerCase()}`,
    payloadHash: metadata.payloadHash,
    walletType: "EOA",
    walletRef: ownerAddress,
    operation: fixture.kind,
    chainId: fixture.chainId,
    immutablePayload: {
      domainKind: fixture.kind,
      chainId: fixture.chainId,
      workflowId,
      workflowStage: fixture.workflowStage,
      domainPayload: JSON.parse(metadata.domainPayloadJson) as PublicJsonObject,
      providerSnapshot: JSON.parse(metadata.providerSnapshotJson) as PublicJsonObject,
      summary: JSON.parse(metadata.summaryJson) as PublicJsonObject
    }
  };
}

function fakeSdk(
  overrides: Pick<EoaWorkerSdk, "prepareSignedTransaction" | "submitSignedTransaction">
): EoaWorkerSdk {
  return {
    createWallet: vi.fn(async () => ({})),
    recoverWallet: vi.fn(async () => undefined),
    getBalance: vi.fn(async () => ({})),
    getTokenList: vi.fn(async () => ({})),
    getNfts: vi.fn(async () => ({})),
    estimateTransferFee: vi.fn(async () => ({})),
    viewContract: vi.fn(async () => ({})),
    ...overrides
  };
}

function decodeIssueArgs(args: string): PublicJsonObject {
  const type = issueInputType();
  const bytes = Buffer.from(args, "base64");
  if (bytes.byteLength === 0 || bytes.toString("base64") !== args) {
    throw new Error("Issue args must be canonical base64");
  }
  const decoded = readObject(type.decode(bytes));
  const to = readObject(decoded.to);
  const toBytes = to.value;
  if (!(toBytes instanceof Uint8Array)) {
    throw new Error("Issue recipient must decode to address bytes");
  }
  expect(Buffer.from(type.encode(decoded).finish())).toEqual(bytes);
  return {
    symbol: readText(decoded.symbol),
    amount: String(decoded.amount),
    memo: typeof decoded.memo === "string" ? decoded.memo : "",
    to: AElf.utils.base58.encode(toBytes)
  };
}

let cachedIssueInputType: ProtobufType | undefined;

function issueInputType(): ProtobufType {
  cachedIssueInputType ??= AElf.pbjs.Root.fromJSON({
    nested: {
      token: {
        nested: {
          IssueInput: {
            fields: {
              symbol: { type: "string", id: 1 },
              amount: { type: "int64", id: 2 },
              memo: { type: "string", id: 3 },
              to: { type: "aelf.Address", id: 4 }
            }
          }
        }
      },
      aelf: {
        nested: {
          Address: { fields: { value: { type: "bytes", id: 1 } } }
        }
      }
    }
  }).lookupType("token.IssueInput");
  return cachedIssueInputType;
}

function syntheticAddress(fill: number): string {
  return AElf.utils.base58.encode(Buffer.alloc(32, fill));
}

function readObject(value: unknown): PublicJsonObject {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Expected object fixture value");
  }
  return value as PublicJsonObject;
}

function readText(value: unknown): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error("Expected text fixture value");
  }
  return value;
}

function sha256(value: Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}
