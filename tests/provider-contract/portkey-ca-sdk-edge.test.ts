import { mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PrepareDispatchRequest } from "../../src/adapters/provider-worker-contract.js";
import {
  createPortkeyCaSdk,
  type CaApprovedGuardian,
  type CaWorkerSdk
} from "../../provider-worker/providers/ca.js";

const homes: string[] = [];
const txId = "c".repeat(64);

afterEach(async () => {
  await Promise.all(homes.splice(0).map(async (home) => await rm(home, { recursive: true, force: true })));
});

describe("official Portkey CA SDK edge contract", () => {
  it("normalizes every public SDK response shape and rejects malformed values", async () => {
    const module = moduleFixture();
    const sdk = await createSdk(module);

    module.prepareAuthFlow.mockResolvedValueOnce({
      recommendedFlow: "register",
      resolvedChainId: "AELF",
      originChainId: undefined,
      guardians: [
        { guardianIdentifier: "alice@example.invalid", type: 0 },
        {
          guardianIdentifier: "bob@example.invalid",
          type: "EMAIL",
          identifierHash: "a".repeat(64),
          verifierId: "verifier_2",
          isLoginGuardian: false
        }
      ]
    });
    await expect(sdk.prepareAuthFlow({ email: "alice@example.invalid", chainId: "AELF" })).resolves.toEqual({
      email: "alice@example.invalid",
      recommendedFlow: "register",
      resolvedChainId: "AELF",
      originChainId: null,
      guardians: [
        { identifier: "alice@example.invalid", type: 0 },
        {
          identifier: "bob@example.invalid",
          type: "EMAIL",
          identifierHash: "a".repeat(64),
          verifierId: "verifier_2",
          isLoginGuardian: false
        }
      ]
    });

    module.prepareAuthFlow.mockResolvedValueOnce({
      recommendedFlow: "recovery",
      resolvedChainId: "tDVV",
      originChainId: "AELF",
      caHash: "public-ca-hash",
      caAddress: "ELF_PUBLICCA_AELF",
      guardians: null
    });
    await expect(sdk.prepareAuthFlow({ email: "alice@example.invalid", chainId: "tDVV" })).resolves.toMatchObject({
      recommendedFlow: "recovery",
      originChainId: "AELF",
      guardians: [],
      caHash: "public-ca-hash",
      caAddress: "ELF_PUBLICCA_AELF"
    });

    for (const output of [
      { recommendedFlow: "unknown", resolvedChainId: "AELF" },
      { recommendedFlow: "register", resolvedChainId: "UNKNOWN" },
      { recommendedFlow: "register", resolvedChainId: "AELF", originChainId: "UNKNOWN" },
      null
    ]) {
      module.prepareAuthFlow.mockResolvedValueOnce(output);
      await expect(
        sdk.prepareAuthFlow({ email: "alice@example.invalid", chainId: "AELF" })
      ).rejects.toMatchObject({ code: "PROVIDER_ERROR" });
    }

    await expect(sdk.getVerifier({ chainId: "AELF" })).resolves.toEqual({
      id: "verifier_1",
      name: "Email verifier"
    });
    await expect(sdk.sendVerificationCode(challengeInput())).resolves.toEqual({
      verifierSessionId: "verifier_session_1"
    });
    await expect(sdk.verifyCode({ ...challengeInput(), verificationCode: "123456", verifierSessionId: "verifier_session_1" })).resolves.toEqual({
      signature: "aa",
      verificationDoc: "verification-document"
    });
    await expect(sdk.createManagerWallet()).resolves.toEqual({
      address: "MANAGERADDRESS001",
      privateKey: "manager-private-key",
      mnemonic: "manager mnemonic"
    });

    module.getVerifierServer.mockResolvedValueOnce({ id: "../invalid", name: "Verifier" });
    await expect(sdk.getVerifier({ chainId: "AELF" })).rejects.toMatchObject({ code: "PROVIDER_ERROR" });
    module.getVerifierServer.mockResolvedValueOnce({ id: "verifier_1", name: "\n" });
    await expect(sdk.getVerifier({ chainId: "AELF" })).rejects.toMatchObject({ code: "PROVIDER_ERROR" });
    module.sendVerificationCode.mockResolvedValueOnce({ verifierSessionId: 42 });
    await expect(sdk.sendVerificationCode(challengeInput())).rejects.toMatchObject({ code: "PROVIDER_ERROR" });
    module.verifyCode.mockResolvedValueOnce({ signature: "", verificationDoc: "doc" });
    await expect(
      sdk.verifyCode({ ...challengeInput(), verificationCode: "123456", verifierSessionId: "session" })
    ).rejects.toMatchObject({ code: "PROVIDER_ERROR" });
    module.createWallet.mockReturnValueOnce({ address: 42, privateKey: "key", mnemonic: "words" });
    await expect(sdk.createManagerWallet()).rejects.toMatchObject({ code: "PROVIDER_ERROR" });
  });

  it("maps register, recovery, status, and keystore calls without returning secrets", async () => {
    const module = moduleFixture();
    const sdk = await createSdk(module);
    const manager = {
      address: "MANAGERADDRESS001",
      privateKey: "manager-private-key",
      mnemonic: "manager mnemonic"
    };
    const proof = approvedGuardian();

    await expect(
      sdk.beginWalletProvision({
        flow: "register",
        email: "alice@example.invalid",
        chainId: "tDVV",
        manager,
        guardiansApproved: [],
        requestId: "request_register_empty"
      })
    ).rejects.toMatchObject({ code: "CA_AUTH_REQUIRED" });
    await expect(
      sdk.beginWalletProvision({
        flow: "register",
        email: "alice@example.invalid",
        chainId: "tDVV",
        manager,
        guardiansApproved: [proof],
        requestId: "request_register"
      })
    ).resolves.toEqual({ sessionId: "register_session" });
    await expect(
      sdk.beginWalletProvision({
        flow: "recovery",
        email: "alice@example.invalid",
        chainId: "AELF",
        manager,
        guardiansApproved: [proof],
        requestId: "request_recovery"
      })
    ).resolves.toEqual({ sessionId: "recovery_session" });
    expect(module.registerWallet).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ verifierId: proof.verifierId, context: { clientId: manager.address, requestId: "request_register" } })
    );
    expect(module.recoverWallet).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ guardiansApproved: [expect.objectContaining({ signature: proof.signature })] })
    );

    for (const status of ["pass", "pending", "fail"] as const) {
      module.checkRegisterOrRecoveryStatus.mockResolvedValueOnce({ status });
      await expect(sdk.checkWalletProvision({ sessionId: `session_${status}`, flow: "register" })).resolves.toEqual({ status });
    }
    module.checkRegisterOrRecoveryStatus.mockResolvedValueOnce({
      status: "pass",
      caHash: "public-ca-hash",
      caAddress: "ELF_PUBLICCA_AELF"
    });
    await expect(sdk.checkWalletProvision({ sessionId: "session_public", flow: "recovery" })).resolves.toMatchObject({
      status: "pass",
      caHash: "public-ca-hash",
      caAddress: "ELF_PUBLICCA_AELF"
    });
    for (const status of [undefined, "unknown", 1]) {
      module.checkRegisterOrRecoveryStatus.mockResolvedValueOnce({ status });
      await expect(sdk.checkWalletProvision({ sessionId: "session_invalid", flow: "register" })).rejects.toMatchObject({
        code: "PROVIDER_ERROR"
      });
    }

    await expect(
      sdk.saveManagerWallet({
        email: "alice@example.invalid",
        chainId: "tDVV",
        caHash: "public-ca-hash",
        caAddress: "ELF_PUBLICCA_tDVV",
        manager
      })
    ).resolves.toBeUndefined();
    expect(module.saveKeystore).toHaveBeenCalledWith(expect.objectContaining({
      password: "worker-password",
      privateKey: manager.privateKey,
      originChainId: "tDVV"
    }));
  });

  it("validates SDK initialization secrets, home ownership, and AElf module shape", async () => {
    for (const [source, environment] of [
      ["literal-password", {}],
      ["env:MISSING", {}],
      ["env:EMPTY", { EMPTY: "" }],
      ["env:NEWLINE", { NEWLINE: "invalid\nsecret" }]
    ] as const) {
      const homeDir = await tempHome();
      await expect(
        createPortkeyCaSdk({
          network: "mainnet",
          walletPasswordSource: source,
          homeDir,
          rpcUrls: rpcUrls,
          environment,
          moduleImporter: async () => moduleFixture()
        })
      ).rejects.toMatchObject({ code: "WORKER_UNAVAILABLE" });
    }

    const target = await tempHome();
    const linkRoot = await tempHome();
    const linkedHome = join(linkRoot, "linked-home");
    await symlink(target, linkedHome);
    await expect(
      createPortkeyCaSdk({
        network: "mainnet",
        walletPasswordSource: "env:PASSWORD",
        homeDir: linkedHome,
        rpcUrls,
        environment: { PASSWORD: "worker-password" },
        production: true,
        moduleImporter: async () => moduleFixture()
      })
    ).rejects.toMatchObject({ code: "JOURNAL_UNAVAILABLE" });

    const homeDir = await tempHome();
    await expect(
      createPortkeyCaSdk({
        network: "mainnet",
        walletPasswordSource: "env:PASSWORD",
        homeDir,
        rpcUrls,
        environment: { PASSWORD: "worker-password" },
        moduleImporter: async (specifier) => specifier === "aelf-sdk" ? {} : moduleFixture()
      })
    ).rejects.toMatchObject({ code: "WORKER_UNAVAILABLE" });
  });

  it("enforces signed transaction integrity and normalizes node replay results", async () => {
    const controls: AelfControls = {};
    const module = moduleFixture();
    const sdk = await createSdk(module, controls);
    const input = signedInput();

    await expect(sdk.prepareSignedTransaction(input)).resolves.toMatchObject({
      txId,
      signedTransaction: Buffer.from("abcd", "hex")
    });

    module.resolveManagerWallet.mockReturnValueOnce({
      wallet: { address: "MANAGERADDRESS001" },
      caHash: "different-ca-hash",
      caAddress: input.wallet.caAddress,
      originChainId: "tDVV"
    });
    await expect(sdk.prepareSignedTransaction(input)).rejects.toMatchObject({ code: "DISPATCH_INTEGRITY_ERROR" });
    module.checkManagerSyncState.mockResolvedValueOnce({ isManagerSynced: false });
    await expect(sdk.prepareSignedTransaction(input)).rejects.toMatchObject({ code: "PROVIDER_ERROR" });

    controls.raw = "not-hex";
    await expect(sdk.prepareSignedTransaction(input)).rejects.toMatchObject({ code: "PROVIDER_ERROR" });
    controls.raw = "abcd";
    controls.txId = "invalid-tx-id";
    await expect(sdk.prepareSignedTransaction(input)).rejects.toMatchObject({ code: "PROVIDER_ERROR" });
    controls.txId = txId;
    controls.height = -1;
    await expect(sdk.prepareSignedTransaction(input)).rejects.toMatchObject({ code: "PROVIDER_ERROR" });
    controls.height = 10;
    controls.contract = {};
    await expect(sdk.prepareSignedTransaction(input)).rejects.toMatchObject({ code: "PROVIDER_ERROR" });

    controls.contract = {
      managerforwardcall: { getSignedTx: async () => "abcd" }
    };
    await expect(sdk.prepareSignedTransaction(input)).resolves.toMatchObject({ txId });

    controls.submit = { TransactionId: txId.toUpperCase() };
    await expect(sdk.submitSignedTransaction(submitInput())).resolves.toEqual({ txId });
    controls.submit = { transactionId: txId };
    await expect(sdk.submitSignedTransaction(submitInput())).resolves.toEqual({ txId });
    controls.submit = { txId };
    await expect(sdk.submitSignedTransaction(submitInput())).resolves.toEqual({ txId });
    controls.submit = { message: `transaction already exists ${txId}` };
    await expect(sdk.submitSignedTransaction(submitInput())).resolves.toEqual({ duplicate: true });
    controls.submit = { TransactionId: "invalid" };
    await expect(sdk.submitSignedTransaction(submitInput())).resolves.toEqual({});
    controls.submit = new Error("transaction already known");
    await expect(sdk.submitSignedTransaction(submitInput())).resolves.toEqual({ duplicate: true });
    controls.submit = new Error("node unavailable with private detail");
    await expect(sdk.submitSignedTransaction(submitInput())).rejects.toMatchObject({
      code: "PROVIDER_UNAVAILABLE",
      retriable: true
    });
  });
});

const rpcUrls = { AELF: "https://aelf.invalid", tDVV: "https://tdvv.invalid" } as const;

async function createSdk(module: ReturnType<typeof moduleFixture>, controls: AelfControls = {}): Promise<CaWorkerSdk> {
  const homeDir = await tempHome();
  const AElf = aelfFixture(controls);
  return await createPortkeyCaSdk({
    network: "mainnet",
    walletPasswordSource: "env:PASSWORD",
    homeDir,
    rpcUrls,
    environment: { PASSWORD: "worker-password" },
    moduleImporter: async (specifier) => specifier === "aelf-sdk" ? { default: AElf } : module
  });
}

async function tempHome(): Promise<string> {
  const home = await mkdtemp(join(tmpdir(), "portkey-ca-sdk-edge-"));
  homes.push(home);
  return home;
}

function moduleFixture() {
  return {
    getConfig: vi.fn(() => ({})),
    prepareAuthFlow: vi.fn(async (): Promise<unknown> => ({ recommendedFlow: "register", resolvedChainId: "AELF" })),
    getVerifierServer: vi.fn(async (): Promise<unknown> => ({ id: "verifier_1", name: "Email verifier" })),
    sendVerificationCode: vi.fn(async (): Promise<unknown> => ({ verifierSessionId: "verifier_session_1" })),
    verifyCode: vi.fn(async (): Promise<unknown> => ({ signature: "aa", verificationDoc: "verification-document" })),
    createWallet: vi.fn((): unknown => ({
      address: "MANAGERADDRESS001",
      privateKey: "manager-private-key",
      mnemonic: "manager mnemonic"
    })),
    registerWallet: vi.fn(async (): Promise<unknown> => ({ sessionId: "register_session" })),
    recoverWallet: vi.fn(async (): Promise<unknown> => ({ sessionId: "recovery_session" })),
    checkRegisterOrRecoveryStatus: vi.fn(async (): Promise<unknown> => ({ status: "pending" })),
    saveKeystore: vi.fn(),
    resolveManagerWallet: vi.fn((): unknown => ({
      wallet: { address: "MANAGERADDRESS001" },
      caHash: "public-ca-hash",
      caAddress: "ELF_PUBLICCA_tDVV",
      originChainId: "tDVV"
    })),
    checkManagerSyncState: vi.fn(async (): Promise<unknown> => ({ isManagerSynced: true })),
    getChainInfoByChainId: vi.fn(async (): Promise<unknown> => ({
      caContractAddress: "CACONTRACTADDRESS001",
      defaultToken: { address: "TOKENCONTRACTADDRESS001" }
    }))
  };
}

interface AelfControls {
  raw?: string;
  txId?: string;
  height?: number;
  contract?: Record<string, unknown>;
  submit?: unknown;
}

function aelfFixture(controls: AelfControls) {
  const inputType = {
    fromObject: (value: Record<string, unknown>) => value,
    encode: () => ({ finish: () => Buffer.from("encoded-transfer") })
  };
  return class FakeAElf {
    static providers = { HttpProvider: class {} };
    static utils = {
      transaction: { getTransactionId: () => controls.txId ?? txId },
      transform: {
        transformMapToArray: (_type: unknown, value: Record<string, unknown>) => value,
        transform: (_type: unknown, value: Record<string, unknown>) => value,
        INPUT_TRANSFORMERS: {}
      }
    };
    static pbjs = {
      Root: {
        fromDescriptor: () => ({
          resolveAll: () => undefined,
          nestedArray: [null, { nestedArray: [{ methods: { Transfer: { resolvedRequestType: inputType } } }] }]
        })
      }
    };
    chain = {
      contractAt: async () => controls.contract ?? {
        ManagerForwardCall: { getSignedTx: async () => controls.raw ?? "abcd" }
      },
      getChainStatus: async () => ({ BestChainHeight: controls.height ?? 10, BestChainHash: "best-chain-hash" }),
      getContractFileDescriptorSet: async () => ({}),
      sendTransaction: async () => {
        if (controls.submit instanceof Error) {
          throw controls.submit;
        }
        return (controls.submit ?? { TransactionId: txId }) as Record<string, unknown>;
      }
    };
  };
}

function challengeInput() {
  return {
    email: "alice@example.invalid",
    verifierId: "verifier_1",
    chainId: "AELF" as const,
    operationType: 1
  };
}

function approvedGuardian(): CaApprovedGuardian {
  return {
    guardianRef: "guardian_1",
    identifier: "alice@example.invalid",
    identifierHash: "a".repeat(64),
    type: 0,
    verifierId: "verifier_1",
    signature: "aa",
    verificationDoc: "verification-document"
  };
}

function signedInput(): Parameters<CaWorkerSdk["prepareSignedTransaction"]>[0] {
  return {
    request: {
      dispatchRef: "dispatch_sdk_edge",
      prepareId: "prepare_sdk_edge",
      payloadHash: "b".repeat(64),
      walletType: "CA",
      walletRef: "wallet_sdk_edge",
      operation: "TRANSFER",
      chainId: "AELF",
      immutablePayload: {
        toAddress: "ELF_DESTINATION_AELF",
        symbol: "ELF",
        rawAmount: "100000000"
      },
      caSessionRef: "session_sdk_edge"
    } satisfies PrepareDispatchRequest,
    wallet: {
      email: "alice@example.invalid",
      caHash: "public-ca-hash",
      caAddress: "ELF_PUBLICCA_tDVV",
      originChainId: "tDVV"
    },
    guardiansApproved: []
  };
}

function submitInput(): Parameters<CaWorkerSdk["submitSignedTransaction"]>[0] {
  return { chainId: "AELF", signedTransaction: Buffer.from("abcd", "hex"), txId };
}
