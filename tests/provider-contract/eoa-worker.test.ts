import { createHash, randomBytes } from "node:crypto";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import {
  createServer as createHttpServer,
  type IncomingMessage,
  type Server as HttpServer,
  type ServerResponse
} from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AwakenReadSdk } from "../../src/adapters/awaken-adapter.js";
import type {
  PrepareDispatchRequest,
  ProviderWorkerRpc
} from "../../src/adapters/provider-worker-contract.js";
import { PortkeyEoaRuntimeProvider } from "../../src/adapters/portkey-eoa-runtime-provider.js";
import { buildApp } from "../../src/app.js";
import { loadDomainProviderConfig } from "../../src/config/domain-providers.js";
import { loadGatewayPolicyConfig } from "../../src/config/policy.js";
import { loadReadProviderEndpointConfig } from "../../src/config/provider-endpoints.js";
import { closeDatabaseClient } from "../../src/db/client.js";
import { bootstrapDatabase } from "../../src/db/migrate.js";
import { createWalletProfileRepository } from "../../src/db/repositories/wallet-profile-repository.js";
import { EncryptedDispatchJournal } from "../../provider-worker/journal.js";
import {
  createPortkeyEoaSdk,
  EoaWorkerProvider,
  type EoaWorkerSdk,
  type EoaWorkerFailpoint,
  type PreparedSignedTransaction
} from "../../provider-worker/providers/eoa.js";
import { WorkerRpcError } from "../../provider-worker/rpc.js";

const payloadHash = "1".repeat(64);
const txId = "2".repeat(64);

describe("pinned Portkey EOA worker provider", () => {
  let dataDir: string;
  let journalKey: Buffer;
  let journal: EncryptedDispatchJournal;
  let signedBytes: Buffer;
  let expectedSignedDigest: string;
  let sdk: FixtureEoaSdk;

  beforeEach(async () => {
    dataDir = await mkdtemp(join(tmpdir(), "provider-worker-eoa-"));
    journalKey = randomBytes(32);
    journal = await EncryptedDispatchJournal.open({ dataDir, key: journalKey });
    signedBytes = randomBytes(256);
    expectedSignedDigest = createHash("sha256").update(signedBytes).digest("hex");
    sdk = new FixtureEoaSdk(signedBytes);
  });

  afterEach(async () => {
    await rm(dataDir, { recursive: true, force: true });
  });

  it("consumes wallet create output in-worker and returns public metadata only", async () => {
    const provider = createProvider();
    const result = await provider.provisionWallet({
      provisioningId: "provision_eoa_contract",
      walletType: "EOA",
      label: "Primary"
    });

    expect(result).toEqual({
      provisioningId: "provision_eoa_contract",
      walletType: "EOA",
      status: "ACTIVE",
      providerRef: "EOAADDRESSFIXTURE",
      baseAddress: "EOAADDRESSFIXTURE",
      aelfAddress: "ELF_EOAADDRESSFIXTURE_AELF",
      tdvvAddress: "ELF_EOAADDRESSFIXTURE_tDVV",
      expiresAt: "2030-01-01T00:00:00.000Z"
    });
    expect(JSON.stringify(result)).not.toMatch(/mnemonic|privateKey|password|keystore/iu);
  });

  it("coalesces concurrent provisioning retries without creating a second wallet", async () => {
    const provider = createProvider();
    const request = {
      provisioningId: "provision_eoa_concurrent",
      walletType: "EOA" as const,
      label: "Primary"
    };

    const results = await Promise.all(
      Array.from({ length: 100 }, async () => await provider.provisionWallet(request))
    );

    expect(new Set(results.map((result) => result.providerRef))).toEqual(
      new Set(["EOAADDRESSFIXTURE"])
    );
    expect(sdk.createCount).toBe(1);
    await expect(
      provider.provisionWallet({ ...request, label: "Different" })
    ).rejects.toMatchObject({ code: "DISPATCH_INTEGRITY_ERROR" });
    expect(sdk.createCount).toBe(1);
  });

  it("recovers a completed provisioning result after worker restart without creating another wallet", async () => {
    const request = {
      provisioningId: "provision_eoa_restart",
      walletType: "EOA" as const,
      label: "Primary"
    };
    const first = await createProvider().provisionWallet(request);
    const restartedJournal = await EncryptedDispatchJournal.open({
      dataDir,
      key: journalKey
    });
    const second = await createProvider(restartedJournal).provisionWallet(request);

    expect(second).toEqual(first);
    expect(sdk.createCount).toBe(1);
  });

  it("recovers after wallet creation if provisioning metadata was not durably published", async () => {
    const request = {
      provisioningId: "provision_eoa_crash_gap",
      walletType: "EOA" as const,
      label: "Primary"
    };
    const provider = createProvider(journal, (point) => {
      if (point === "after-provision-create-before-journal") {
        throw new Error("TEST_FAILPOINT:provision-journal-gap");
      }
    });

    await expect(provider.provisionWallet(request)).rejects.toThrow(
      "TEST_FAILPOINT:provision-journal-gap"
    );
    const restartedJournal = await EncryptedDispatchJournal.open({ dataDir, key: journalKey });
    const restarted = createProvider(restartedJournal);
    const recovered = await restarted.getProvision(request.provisioningId);
    await expect(restarted.provisionWallet(request)).resolves.toEqual(recovered);
    expect(recovered).toMatchObject({
      provisioningId: request.provisioningId,
      status: "ACTIVE",
      providerRef: "EOAADDRESSFIXTURE"
    });
    expect(sdk.createCount).toBe(1);
  });

  it("coalesces provisioning across journal instances and keeps different IDs distinct for the same label", async () => {
    sdk.createDelayMs = 25;
    const secondJournal = await EncryptedDispatchJournal.open({ dataDir, key: journalKey });
    const firstProvider = createProvider(journal);
    const secondProvider = createProvider(secondJournal);
    const request = {
      provisioningId: "provision_eoa_cross_instance",
      walletType: "EOA" as const,
      label: "Primary"
    };

    const [first, second] = await Promise.all([
      firstProvider.provisionWallet(request),
      secondProvider.provisionWallet(request)
    ]);

    expect(second).toEqual(first);
    expect(sdk.createCount).toBe(1);
    await expect(
      secondProvider.provisionWallet({ ...request, label: "Different" })
    ).rejects.toMatchObject({ code: "DISPATCH_INTEGRITY_ERROR" });

    const distinct = await secondProvider.provisionWallet({
      ...request,
      provisioningId: "provision_eoa_same_label_distinct"
    });
    expect(distinct.providerRef).not.toBe(first.providerRef);
    expect(sdk.createCount).toBe(2);
  });

  it("normalizes balance, portfolio, token, fee, and view results through the EOA SDK", async () => {
    const provider = createProvider();

    await expect(
      provider.getBalance({ chainId: "AELF", address: "ELF_EOAADDRESSFIXTURE_AELF", symbol: "ELF" })
    ).resolves.toMatchObject({ rawAmount: "125000000", decimals: 8 });
    await expect(
      provider.getPortfolio({ walletId: "wallet_fixture", chainId: "AELF", address: "EOAADDRESSFIXTURE" })
    ).resolves.toMatchObject({
      walletId: "wallet_fixture",
      tokens: [{ symbol: "ELF" }],
      nfts: [{ collection: "Forest", tokenId: "42", amountRaw: "1" }]
    });
    await expect(
      provider.getTokenList({ walletId: "wallet_fixture", chainId: "AELF", address: "EOAADDRESSFIXTURE" })
    ).resolves.toMatchObject({ tokens: [{ symbol: "ELF" }] });
    await expect(provider.estimateTransferFee(transferPayload())).resolves.toEqual({
      symbol: "ELF",
      amount: "0.01",
      rawAmount: "1000000",
      decimals: 8
    });
    await expect(
      provider.viewContract({
        chainId: "AELF",
        contractAddress: "CONTRACTADDRESSFIXTURE",
        methodName: "GetBalance",
        params: { symbol: "ELF", owner: "EOAADDRESSFIXTURE" }
      })
    ).resolves.toEqual({ value: { balance: "125000000" } });
  });

  it("fails loudly when the official token-list response has no array", async () => {
    sdk.tokenListOutput = { totalRecordCount: 0 };
    await expect(
      createProvider().getTokenList({
        walletId: "wallet_fixture",
        chainId: "AELF",
        address: "EOAADDRESSFIXTURE"
      })
    ).rejects.toMatchObject({ code: "PROVIDER_ERROR" });
  });

  it("validates provider timing, wallet type, missing provision, and provider failures", async () => {
    for (const options of [
      { provisionWaitTimeoutMs: 0 },
      { provisionWaitTimeoutMs: 30_001 },
      { provisionWaitTimeoutMs: 1.5 },
      { provisionPollIntervalMs: 0 },
      { provisionPollIntervalMs: 1_001 },
      { provisionPollIntervalMs: 1.5 }
    ]) {
      expect(() => new EoaWorkerProvider({ journal, sdk, ...options })).toThrow(/EOA worker/u);
    }

    const provider = createProvider();
    await expect(
      provider.provisionWallet({ provisioningId: "provision_wrong_type", walletType: "CA" })
    ).rejects.toMatchObject({ code: "METHOD_NOT_SUPPORTED" });
    await expect(provider.getProvision("provision_missing")).rejects.toMatchObject({
      code: "RESOURCE_NOT_FOUND"
    });

    sdk.balanceError = new WorkerRpcError("PROVIDER_ERROR", false);
    await expect(
      provider.getBalance({ chainId: "AELF", address: "EOAADDRESSFIXTURE", symbol: "ELF" })
    ).rejects.toMatchObject({ code: "PROVIDER_ERROR", retriable: false });
    sdk.balanceError = new Error("opaque balance provider failure");
    await expect(
      provider.getBalance({ chainId: "AELF", address: "EOAADDRESSFIXTURE", symbol: "ELF" })
    ).rejects.toMatchObject({ code: "PROVIDER_UNAVAILABLE", retriable: true });
    sdk.balanceError = undefined;

    sdk.createError = new Error("opaque create provider failure");
    await expect(
      provider.provisionWallet({ provisioningId: "provision_create_failure", walletType: "EOA" })
    ).rejects.toMatchObject({ code: "PROVIDER_UNAVAILABLE", retriable: true });
  });

  it("coalesces matching in-flight identities and rejects conflicting provision, sign, and submit calls", async () => {
    const provider = createProvider();
    const provisionRequest = {
      provisioningId: "provision_inflight_identity",
      walletType: "EOA" as const,
      label: "Primary"
    };
    sdk.createDelayMs = 25;
    const firstProvision = provider.provisionWallet(provisionRequest);
    const duplicateProvision = provider.provisionWallet(provisionRequest);
    await expect(
      provider.provisionWallet({ ...provisionRequest, label: "Different" })
    ).rejects.toMatchObject({ code: "DISPATCH_INTEGRITY_ERROR" });
    const [provisioned, duplicateProvisioned] = await Promise.all([firstProvision, duplicateProvision]);
    expect(duplicateProvisioned).toEqual(provisioned);

    sdk.prepareDelayMs = 25;
    const request = { ...prepareRequest(), dispatchRef: "dispatch_inflight_identity", prepareId: "prep_inflight_identity" };
    const firstPrepare = provider.prepareDispatch(request);
    const duplicatePrepare = provider.prepareDispatch(request);
    await expect(
      provider.prepareDispatch({ ...request, payloadHash: "f".repeat(64) })
    ).rejects.toMatchObject({ code: "DISPATCH_INTEGRITY_ERROR" });
    const [prepared, duplicatePrepared] = await Promise.all([firstPrepare, duplicatePrepare]);
    expect(duplicatePrepared).toEqual(prepared);

    const submit = {
      dispatchRef: request.dispatchRef,
      prepareId: request.prepareId,
      payloadHash: request.payloadHash,
      txId: prepared.txId,
      signedDigest: prepared.signedDigest
    };
    sdk.submitDelayMs = 25;
    const firstSubmit = provider.submitDispatch(submit);
    const duplicateSubmit = provider.submitDispatch(submit);
    await expect(
      provider.submitDispatch({ ...submit, signedDigest: "e".repeat(64) })
    ).rejects.toMatchObject({ code: "DISPATCH_INTEGRITY_ERROR" });
    const [submitted, duplicateSubmitted] = await Promise.all([firstSubmit, duplicateSubmit]);
    expect(duplicateSubmitted).toEqual(submitted);
  });

  it("rejects invalid signed transaction output and formats zero-decimal fees", async () => {
    const provider = createProvider();
    sdk.signedResult = { txId: "invalid", signedTransaction: Buffer.from("signed") };
    await expect(
      provider.prepareDispatch({ ...prepareRequest(), dispatchRef: "dispatch_bad_txid", prepareId: "prep_bad_txid" })
    ).rejects.toMatchObject({ code: "PROVIDER_ERROR" });

    sdk.signedResult = { txId, signedTransaction: Buffer.alloc(0) };
    await expect(
      provider.prepareDispatch({ ...prepareRequest(), dispatchRef: "dispatch_empty_signed", prepareId: "prep_empty_signed" })
    ).rejects.toMatchObject({ code: "PROVIDER_ERROR" });
    sdk.signedResult = undefined;

    sdk.feeOutput = { symbol: "ELF", rawAmount: "100", decimals: 0 };
    await expect(provider.estimateTransferFee({ symbol: "ELF" })).resolves.toEqual({
      symbol: "ELF",
      amount: "100",
      rawAmount: "100",
      decimals: 0
    });
    sdk.feeOutput = { symbol: "ELF", fee: { ELF: "100" }, decimals: 2 };
    await expect(provider.estimateTransferFee({ symbol: "ELF" })).resolves.toEqual({
      symbol: "ELF",
      amount: "1",
      rawAmount: "100",
      decimals: 2
    });

    sdk.feeOutput = { symbol: "ELF", fee: {}, decimals: 8 };
    await expect(provider.estimateTransferFee({ symbol: "ELF" })).resolves.toEqual({
      symbol: "ELF",
      amount: "0",
      rawAmount: "0",
      decimals: 8
    });
  });

  it("normalizes supported provider aliases and default metadata", async () => {
    sdk.balanceOutput = { balance: 7, decimals: "8" };
    sdk.tokenListOutput = {
      tokens: [{ symbol: "ELF", rawAmount: 7, decimals: "8" }]
    };
    sdk.nftOutput = {
      nfts: [{ collectionName: "Forest", tokenId: "7", balance: 2 }]
    };
    sdk.feeOutput = { symbol: "ELF", fee: { ELF: "100000000" } };
    const provider = new EoaWorkerProvider({ journal, sdk });

    await expect(
      provider.provisionWallet({ provisioningId: "provision_eoa_without_label", walletType: "EOA" })
    ).resolves.toMatchObject({ status: "ACTIVE" });
    await expect(
      provider.getBalance({ chainId: "AELF", address: "EOAADDRESSFIXTURE", symbol: "ELF" })
    ).resolves.toMatchObject({ rawAmount: "7", decimals: 8 });
    await expect(
      provider.getPortfolio({ walletId: "wallet_alias", chainId: "AELF", address: "EOAADDRESSFIXTURE" })
    ).resolves.toMatchObject({
      tokens: [{ symbol: "ELF", balanceRaw: "7", decimals: 8 }],
      nfts: [{ collection: "Forest", tokenId: "7", amountRaw: "2" }],
      updatedAt: expect.any(String)
    });
    await expect(provider.estimateTransferFee({ symbol: "ELF" })).resolves.toEqual({
      symbol: "ELF",
      amount: "1",
      rawAmount: "100000000",
      decimals: 8
    });
  });

  it("fails closed on oversized or malformed portfolio provider output", async () => {
    const provider = createProvider();
    sdk.tokenListOutput = { tokens: Array.from({ length: 101 }, () => ({ symbol: "ELF" })) };
    await expect(
      provider.getTokenList({ walletId: "wallet_fixture", chainId: "AELF", address: "EOAADDRESSFIXTURE" })
    ).rejects.toMatchObject({ code: "PROVIDER_ERROR" });

    sdk.tokenListOutput = { tokens: [{ symbol: "ELF", rawAmount: "01", decimals: 8 }] };
    await expect(
      provider.getTokenList({ walletId: "wallet_fixture", chainId: "AELF", address: "EOAADDRESSFIXTURE" })
    ).rejects.toMatchObject({ code: "PROVIDER_ERROR" });

    sdk.tokenListOutput = { tokens: [] };
    sdk.nftOutput = { nfts: Array.from({ length: 101 }, () => ({ collection: "Forest" })) };
    await expect(
      provider.getPortfolio({ walletId: "wallet_fixture", chainId: "AELF", address: "EOAADDRESSFIXTURE" })
    ).rejects.toMatchObject({ code: "PROVIDER_ERROR" });

    sdk.nftOutput = { totalRecordCount: 0 };
    await expect(
      provider.getPortfolio({ walletId: "wallet_fixture", chainId: "AELF", address: "EOAADDRESSFIXTURE" })
    ).rejects.toMatchObject({ code: "PROVIDER_ERROR" });
  });

  it("signs once, journals before returning, and reuses one immutable transaction after restart", async () => {
    const provider = createProvider();
    const request = prepareRequest();

    const concurrent = await Promise.all(
      Array.from({ length: 100 }, async () => await provider.prepareDispatch(request))
    );
    const first = concurrent[0];
    if (first === undefined) {
      throw new Error("Expected a prepared dispatch");
    }
    const second = await provider.prepareDispatch(request);
    const restarted = createProvider();
    const third = await restarted.prepareDispatch(request);

    expect(first).toEqual(second);
    expect(second).toEqual(third);
    expect(first).toMatchObject({
      dispatchRef: request.dispatchRef,
      prepareId: request.prepareId,
      payloadHash,
      txId,
      signedDigest: expectedSignedDigest,
      state: "SIGNED"
    });
    expect(sdk.prepareCount).toBe(1);
    expect(new Set(concurrent.map((result) => result.txId))).toEqual(new Set([txId]));
    expect(JSON.stringify(first)).not.toMatch(/raw|signedTransaction|signedBytes|privateKey|mnemonic/iu);
  });

  it("never rebuilds on identity mismatch, unknown submit, or journal corruption", async () => {
    const provider = createProvider();
    const request = prepareRequest();
    const prepared = await provider.prepareDispatch(request);

    await expect(
      provider.prepareDispatch({ ...request, prepareId: "prep_other" })
    ).rejects.toMatchObject({ code: "DISPATCH_INTEGRITY_ERROR" });
    await expect(
      provider.submitDispatch({
        dispatchRef: "dispatch_unknown",
        prepareId: request.prepareId,
        payloadHash,
        txId: prepared.txId,
        signedDigest: prepared.signedDigest
      })
    ).rejects.toMatchObject({ code: "DISPATCH_NOT_FOUND" });
    expect(sdk.prepareCount).toBe(1);
  });

  it.each([
    { point: "after-preparation-claim" as const, expectedSignatures: 0, recoverable: false },
    { point: "after-sign-before-journal" as const, expectedSignatures: 1, recoverable: false },
    { point: "after-journal-before-response" as const, expectedSignatures: 1, recoverable: true }
  ])(
    "fails closed across restart at $point without a second signature",
    async ({ point, expectedSignatures, recoverable }) => {
      let injected = false;
      const provider = createProvider(journal, async (current) => {
        if (!injected && current === point) {
          injected = true;
          throw new Error(`TEST_FAILPOINT:${point}`);
        }
      });
      const request = prepareRequest();

      await expect(provider.prepareDispatch(request)).rejects.toThrow(`TEST_FAILPOINT:${point}`);
      const restartedJournal = await EncryptedDispatchJournal.open({ dataDir, key: journalKey });
      const restarted = createProvider(restartedJournal);
      if (recoverable) {
        await expect(restarted.prepareDispatch(request)).resolves.toMatchObject({ txId });
      } else {
        await expect(restarted.prepareDispatch(request)).rejects.toMatchObject({
          code: "DISPATCH_INTEGRITY_ERROR"
        });
      }
      expect(sdk.prepareCount).toBe(expectedSignatures);
    }
  );

  it("resubmits the exact journaled bytes and normalizes duplicate node acceptance", async () => {
    const provider = createProvider();
    const request = prepareRequest();
    const prepared = await provider.prepareDispatch(request);
    sdk.duplicateOnSubmit = true;

    const submitted = await provider.submitDispatch({
      dispatchRef: request.dispatchRef,
      prepareId: request.prepareId,
      payloadHash,
      txId: prepared.txId,
      signedDigest: prepared.signedDigest
    });

    expect(submitted).toEqual({
      dispatchRef: request.dispatchRef,
      txId,
      signedDigest: prepared.signedDigest,
      state: "SUBMITTED"
    });
    expect(sdk.submittedDigests).toEqual([expectedSignedDigest]);
  });

  it("coalesces one hundred concurrent submits onto the same journaled bytes", async () => {
    const provider = createProvider();
    const request = prepareRequest();
    const prepared = await provider.prepareDispatch(request);
    const submit = {
      dispatchRef: request.dispatchRef,
      prepareId: request.prepareId,
      payloadHash,
      txId: prepared.txId,
      signedDigest: prepared.signedDigest
    };

    const submitted = await Promise.all(
      Array.from({ length: 100 }, async () => await provider.submitDispatch(submit))
    );

    expect(new Set(submitted.map((result) => result.txId))).toEqual(new Set([txId]));
    expect(sdk.submittedDigests).toEqual([expectedSignedDigest]);
  });

  it("executes pinned SDK fee and contract-write signing against a controlled node", async () => {
    const aelfModule = requireRuntimeRecord(await importRuntimeForTest("aelf-sdk"));
    const RealAElf = aelfModule.default as unknown as ControlledAElfRuntime;
    const descriptor = buildControlledContractDescriptor(RealAElf);
    const node = await startControlledAelfNode(
      descriptor,
      (rawTransaction) => RealAElf.utils.transaction.getTransactionId(rawTransaction)
    );
    const previousApiUrl = process.env.PORTKEY_API_URL;
    process.env.PORTKEY_API_URL = node.url;
    const tokenContractAddress = RealAElf.wallet.createNewWallet().address;
    const writeContractAddress = RealAElf.wallet.createNewWallet().address;
    node.chainInfo = [
      {
        chainId: "AELF",
        endPoint: node.url,
        defaultToken: { address: tokenContractAddress }
      },
      {
        chainId: "tDVV",
        endPoint: node.url,
        defaultToken: { address: tokenContractAddress }
      }
    ];

    try {
      const runtimeSdk = await createPortkeyEoaSdk({
        network: "mainnet",
        walletPasswordSource: "env:PINNED_EOA_PASSWORD",
        walletDir: join(dataDir, "pinned-wallets"),
        walletContextPath: join(dataDir, "pinned-context.json"),
        rpcUrls: {
          AELF: node.url,
          tDVV: node.url
        },
        environment: { PINNED_EOA_PASSWORD: "test-only-password" }
      });
      const created = requireRuntimeRecord(await runtimeSdk.createWallet({
        provisioningId: "provision_pinned_sdk",
        label: "Pinned SDK"
      }));
      const walletAddress = String(created.address);

      await expect(runtimeSdk.getNfts({
        walletId: "wallet_pinned_sdk",
        chainId: "AELF",
        address: `ELF_${walletAddress}_AELF`
      })).resolves.toEqual({
        data: [{ collection: "Forest", tokenId: "42", amountRaw: "1" }]
      });

      node.feeResponse = {
        Success: true,
        TransactionFee: { ELF: 1_000_000 },
        ResourceFee: { ELF: 250_000, READ: 10 }
      };
      await expect(runtimeSdk.estimateTransferFee({
        ...transferPayload(),
        fromAddress: `ELF_${walletAddress}_AELF`,
        toAddress: `ELF_${walletAddress}_AELF`
      })).resolves.toEqual({ fee: { ELF: 1_250_000, READ: 10 } });

      node.feeResponse = {
        Success: true,
        TransactionFee: {},
        ResourceFee: {}
      };
      await expect(runtimeSdk.estimateTransferFee({
        ...transferPayload(),
        fromAddress: `ELF_${walletAddress}_AELF`,
        toAddress: `ELF_${walletAddress}_AELF`
      })).resolves.toEqual({ fee: {} });

      const contractRequest: PrepareDispatchRequest = {
        dispatchRef: "dispatch_contract_write_sdk",
        prepareId: "prep_contract_write_sdk",
        payloadHash: "4".repeat(64),
        walletType: "EOA",
        walletRef: `portkey-eoa://wallets/${walletAddress}`,
        operation: "CONTRACT_WRITE",
        chainId: "AELF",
        immutablePayload: {
          ownerNyxUserId: "nyx_contract_sdk",
          walletId: "wallet_contract_sdk",
          operation: "CONTRACT_WRITE",
          chainId: "AELF",
          contractAddress: `ELF_${writeContractAddress}_AELF`,
          methodName: "SetValue",
          params: { value: "42" }
        }
      };
      const prepared = await runtimeSdk.prepareSignedTransaction(contractRequest);
      expect(prepared.txId).toBe(
        RealAElf.utils.transaction.getTransactionId(prepared.signedTransaction.toString("hex"))
      );
      expect(prepared.signedTransaction.byteLength).toBeGreaterThan(0);

      expect(node.descriptorAddresses).toContain(tokenContractAddress);
      expect(node.descriptorAddresses).toContain(writeContractAddress);
      expect(node.descriptorAddresses).not.toContain(`ELF_${writeContractAddress}_AELF`);

      node.sendError = {
        Error: {
          Code: "TransactionAlreadyExists",
          Message: `transaction already known ${prepared.txId}`
        }
      };
      await expect(
        runtimeSdk.submitSignedTransaction({
          chainId: "AELF",
          signedTransaction: prepared.signedTransaction,
          txId: prepared.txId
        })
      ).resolves.toEqual({ duplicate: true });

      for (const message of [
        "transaction is unknown",
        "transaction is not known",
        "transaction not found",
        "transaction rejected",
        `transaction already known ${"f".repeat(64)}`
      ]) {
        node.sendError = { Error: { Code: "NodeError", Message: message } };
        await expect(
          runtimeSdk.submitSignedTransaction({
            chainId: "AELF",
            signedTransaction: prepared.signedTransaction,
            txId: prepared.txId
          })
        ).rejects.toMatchObject({ code: "PROVIDER_UNAVAILABLE" });
      }
    } finally {
      if (previousApiUrl === undefined) {
        delete process.env.PORTKEY_API_URL;
      } else {
        process.env.PORTKEY_API_URL = previousApiUrl;
      }
      await node.close();
    }
  });

  it("rejects broad or non-file EOA secret storage paths in production", async () => {
    const walletDir = join(dataDir, "production-wallets");
    const walletContextPath = join(dataDir, "production-context.json");
    await mkdir(walletDir, { mode: 0o755 });
    const options = {
      network: "mainnet" as const,
      walletPasswordSource: "env:PRODUCTION_EOA_PASSWORD",
      walletDir,
      walletContextPath,
      rpcUrls: {
        AELF: "http://aelf.invalid",
        tDVV: "http://tdvv.invalid"
      },
      environment: { PRODUCTION_EOA_PASSWORD: "test-only-password" },
      production: true,
      moduleImporter: async () => {
        throw new Error("module import must not precede permission validation");
      }
    };

    await expect(createPortkeyEoaSdk(options)).rejects.toMatchObject({
      code: "PROVIDER_UNAVAILABLE"
    });
    await chmod(walletDir, 0o700);
    await writeFile(walletContextPath, "{}\n", { mode: 0o644 });
    await expect(createPortkeyEoaSdk(options)).rejects.toMatchObject({
      code: "PROVIDER_UNAVAILABLE"
    });
    await chmod(walletContextPath, 0o600);
    await writeFile(join(walletDir, "wallet.json"), "{}\n", { mode: 0o644 });
    await expect(createPortkeyEoaSdk(options)).rejects.toMatchObject({
      code: "PROVIDER_UNAVAILABLE"
    });
  });

  function createProvider(
    nextJournal: EncryptedDispatchJournal = journal,
    onFailpoint?: (point: EoaWorkerFailpoint) => void | Promise<void>
  ): EoaWorkerProvider {
    return new EoaWorkerProvider({
      journal: nextJournal,
      sdk,
      now: () => new Date("2030-01-01T00:00:00.000Z"),
      ...(onFailpoint === undefined ? {} : { onFailpoint })
    });
  }
});

describe("Gateway EOA worker adapter", () => {
  it("uses the versioned worker RPC without invoking the legacy process bridge", async () => {
    const methods: string[] = [];
    const provisioningIds: string[] = [];
    const worker = {
      request: async (request: { requestId: string; method: string; payload: Record<string, unknown> }) => {
        methods.push(request.method);
        if (request.method === "provisionWallet") {
          provisioningIds.push(String(request.payload.provisioningId));
        }
        const result = request.method === "provisionWallet"
          ? {
              provisioningId: "provision_adapter",
              walletType: "EOA",
              status: "ACTIVE",
              providerRef: "EOAADDRESSFIXTURE",
              baseAddress: "EOAADDRESSFIXTURE",
              aelfAddress: "ELF_EOAADDRESSFIXTURE_AELF",
              tdvvAddress: "ELF_EOAADDRESSFIXTURE_tDVV",
              expiresAt: "2030-01-01T00:00:00.000Z"
            }
          : request.method === "getBalance"
            ? {
                chainId: "AELF",
                address: "ELF_EOAADDRESSFIXTURE_AELF",
                symbol: "ELF",
                rawAmount: "125000000",
                decimals: 8
              }
            : {
                symbol: "ELF",
                amount: "0.01",
                rawAmount: "1000000",
                decimals: 8
              };
        return { version: 1, requestId: request.requestId, ok: true, result };
      }
    } as ProviderWorkerRpc;
    const provider = new PortkeyEoaRuntimeProvider(
      {
        providerMode: "real",
        network: "mainnet",
        realModeConfigured: true,
        keystore: {
          network: "mainnet",
          walletDir: "/tmp/worker-adapter-wallets",
          walletContextPath: "/tmp/worker-adapter-context.json",
          passwordSource: "env:UNUSED_BY_WORKER_ADAPTER"
        }
      },
      {
        worker,
        requestIdFactory: () => "request_worker_adapter",
        traceIdFactory: () => "trace_worker_adapter"
      }
    );

    await expect(provider.createWallet({
      ownerNyxUserId: "nyx_adapter",
      provisioningId: "provision_owner_scoped_adapter"
    })).resolves.toMatchObject({
      providerWalletId: "EOAADDRESSFIXTURE",
      storageRef: "portkey-eoa://wallets/EOAADDRESSFIXTURE"
    });
    await expect(provider.createWallet({
      ownerNyxUserId: "nyx_adapter",
      provisioningId: "provision_owner_scoped_adapter"
    })).resolves.toMatchObject({
      providerWalletId: "EOAADDRESSFIXTURE"
    });
    await provider.createWallet({ ownerNyxUserId: "nyx_adapter", label: "Primary" });
    await provider.createWallet({ ownerNyxUserId: "nyx_adapter", label: "Primary" });
    await expect(
      provider.getBalance({
        chainId: "AELF",
        address: "ELF_EOAADDRESSFIXTURE_AELF",
        symbol: "ELF"
      })
    ).resolves.toMatchObject({ rawAmount: "125000000", decimals: 8 });
    await expect(provider.estimateTransferFee(transferPayload())).resolves.toMatchObject({
      rawAmount: "1000000",
      decimals: 8
    });
    expect(methods).toEqual([
      "provisionWallet",
      "provisionWallet",
      "provisionWallet",
      "provisionWallet",
      "getBalance",
      "estimateTransferFee"
    ]);
    expect(provisioningIds.slice(0, 2)).toEqual([
      "provision_owner_scoped_adapter",
      "provision_owner_scoped_adapter"
    ]);
    expect(new Set(provisioningIds)).toHaveLength(3);
  });

  it("composes worker-backed portfolio and contract view providers into Gateway routes", async () => {
    const methods: string[] = [];
    const tokenDecimals: number[] = [];
    const viewContractAddresses: string[] = [];
    const baseAddress = "A".repeat(48);
    const aelfAddress = `ELF_${baseAddress}_AELF`;
    const contractAddress = `ELF_${"B".repeat(48)}_AELF`;
    const awakenTokenContract = `ELF_${"C".repeat(48)}_AELF`;
    const awakenSwapHookContract = `ELF_${"D".repeat(48)}_AELF`;
    const awakenRpcUrl = "https://aelf-node.example/rpc/";
    const worker = {
      request: async (request: {
        requestId: string;
        method: string;
        payload: Record<string, unknown>;
      }) => {
        methods.push(request.method);
        let result: unknown;
        if (request.method === "getPortfolio") {
          result = {
              walletId: "wallet_composed_worker",
              chainId: "AELF",
              address: aelfAddress,
              tokens: [{ symbol: "ELF", balanceRaw: "125000000", decimals: 8 }],
              nfts: [{ collection: "Forest", tokenId: "42", amountRaw: "1" }],
              updatedAt: "2030-01-01T00:00:00.000Z"
            };
        } else if (request.method === "viewContract") {
          const methodName = String(request.payload.methodName);
          const params = request.payload.params as Record<string, unknown>;
          const contractAddress = String(request.payload.contractAddress);
          viewContractAddresses.push(contractAddress);
          if (contractAddress.startsWith("ELF_")) {
            throw new Error("Official contract views require a base contract address");
          }
          result = {
            value: methodName === "GetTokenInfo"
              ? { symbol: params.symbol, decimals: params.symbol === "ELF" ? 8 : 6 }
              : { balance: "125000000" }
          };
        } else {
          throw new Error(`Unexpected composed worker method: ${request.method}`);
        }
        return { version: 1, requestId: request.requestId, ok: true, result };
      }
    } as ProviderWorkerRpc;
    const awakenReadSdk: AwakenReadSdk = {
      async getAwakenSwapQuote(config, params, viewInvoker) {
        if (viewInvoker === undefined) throw new Error("Awaken view invoker is required");
        const symbols = [String(params.symbolIn), String(params.symbolOut)];
        for (const symbol of symbols) {
          const tokenInfo = await viewInvoker({
            rpcUrl: config.rpcUrl,
            contractAddress: config.tokenContract,
            methodName: "GetTokenInfo",
            args: { symbol }
          }) as Record<string, unknown>;
          if (typeof tokenInfo.decimals !== "number") {
            throw new Error("Worker contract view leaked its transport wrapper");
          }
          tokenDecimals.push(tokenInfo.decimals);
        }
        return {
          amountIn: params.amountIn,
          amountOut: "0.5",
          splits: 1,
          distributions: [{
            percent: 100,
            amountIn: params.amountIn,
            amountOut: "0.5",
            tokens: symbols.map((symbol) => ({ symbol })),
            feeRates: [0.003]
          }]
        };
      },
      async getAwakenPair() {
        throw new Error("not used");
      },
      async getAwakenLiquidityPositions() {
        throw new Error("not used");
      }
    };
    const db = await bootstrapDatabase({ filename: ":memory:" });
    await createWalletProfileRepository(db).create({
      id: "wallet_composed_worker",
      ownerNyxUserId: "nyx_composed_worker",
      walletType: "EOA",
      baseAddress,
      aelfAddress,
      tdvvAddress: `ELF_${baseAddress}_tDVV`,
      storageRef: `portkey-eoa://wallets/${baseAddress}`,
      active: true
    });
    const app = await buildApp({
      config: {
        host: "127.0.0.1",
        port: 8787,
        logLevel: "silent",
        nodeEnv: "test",
        gatewayBearerToken: "gateway-composition-token"
      },
      database: db,
      eoaRuntimeConfig: {
        providerMode: "real",
        network: "mainnet",
        realModeConfigured: true,
        keystore: {
          network: "mainnet",
          walletDir: "/tmp/composed-worker-wallets",
          walletContextPath: "/tmp/composed-worker-context.json",
          passwordSource: "env:COMPOSED_WORKER_PASSWORD"
        }
      },
      portkeyEoaRuntimeProviderOptions: { worker },
      domainProviderConfig: loadDomainProviderConfig({
        AWAKEN_PROVIDER_ENABLED: "true",
        AWAKEN_API_BASE_URL: "https://awaken.example/api/",
        AWAKEN_AELF_TOKEN_CONTRACT: awakenTokenContract,
        AWAKEN_AELF_SWAP_HOOK_CONTRACT: awakenSwapHookContract,
        EFOREST_PROVIDER_ENABLED: "true",
        EFOREST_API_BASE_URL: "https://forest.example/api/",
        EFOREST_AELF_COLLECTION_CONTRACT: `ELF_${"E".repeat(48)}_AELF`,
        EFOREST_AELF_MULTITOKEN_CONTRACT: contractAddress,
        EFOREST_AELF_MARKET_CONTRACT: `ELF_${"F".repeat(48)}_AELF`
      }),
      readProviderEndpointConfig: loadReadProviderEndpointConfig({
        AELF_NODE_AELF_RPC_URL: awakenRpcUrl
      }),
      awakenReadSdk,
      policy: loadGatewayPolicyConfig({
        CONTRACT_ALLOWLIST_JSON: JSON.stringify([
          {
            chainId: "AELF",
            contractAddress,
            methodName: "GetBalance",
            methodType: "view",
            riskLevel: "LOW"
          }
        ])
      })
    });
    const headers = {
      authorization: "Bearer gateway-composition-token",
      "x-nyxid-user-id": "nyx_composed_worker",
      "x-nyxid-agent-id": "agent_composed_worker"
    };

    try {
      await app.ready();
      const portfolio = await app.inject({
        method: "GET",
        url: "/wallets/wallet_composed_worker/portfolio?chainId=AELF",
        headers
      });
      const view = await app.inject({
        method: "POST",
        url: "/contracts/view",
        headers,
        payload: {
          chainId: "AELF",
          contractAddress,
          methodName: "GetBalance",
          params: { symbol: "ELF", owner: aelfAddress }
        }
      });
      const balance = await app.inject({
        method: "GET",
        url: `/balances?address=${encodeURIComponent(aelfAddress)}&chainId=AELF&symbol=ELF`,
        headers
      });
      const quote = await app.inject({
        method: "GET",
        url: "/defi/awaken/quotes?chainId=AELF&symbolIn=ELF&symbolOut=USDT&amountIn=0.001",
        headers
      });

      expect(portfolio.statusCode).toBe(200);
      expect(portfolio.json()).toMatchObject({
        tokens: [{ symbol: "ELF", balance: "1.25" }],
        nfts: [{ collection: "Forest", tokenId: "42", amountRaw: "1" }]
      });
      expect(view.statusCode).toBe(200);
      expect(view.json()).toMatchObject({ result: { balance: "125000000" } });
      expect(view.json()).not.toHaveProperty("result.value");
      expect(balance.statusCode, balance.body).toBe(200);
      expect(balance.json()).toMatchObject({
        symbol: "ELF",
        amount: "1.25",
        rawAmount: "125000000",
        decimals: 8
      });
      expect(quote.statusCode, quote.body).toBe(200);
      expect(quote.json()).toMatchObject({
        ok: true,
        quote: {
          chainId: "AELF",
          symbolIn: "ELF",
          symbolOut: "USDT",
          amountIn: "0.001",
          amountOut: "0.5",
          splits: 1
        }
      });
      expect(quote.json()).not.toHaveProperty("error.code", "DOMAIN_PROVIDER_UNAVAILABLE");
      expect(tokenDecimals).toEqual([8, 6]);
      expect(viewContractAddresses).toEqual([
        "B".repeat(48),
        "B".repeat(48),
        "C".repeat(48),
        "C".repeat(48)
      ]);
      expect(methods).toEqual([
        "getPortfolio",
        "viewContract",
        "viewContract",
        "viewContract",
        "viewContract"
      ]);
    } finally {
      await app.close();
      await closeDatabaseClient(db);
    }
  });
});

class FixtureEoaSdk implements EoaWorkerSdk {
  createCount = 0;
  createDelayMs = 0;
  prepareDelayMs = 0;
  submitDelayMs = 0;
  prepareCount = 0;
  duplicateOnSubmit = false;
  createError: Error | undefined;
  balanceError: Error | undefined;
  signedResult: PreparedSignedTransaction | undefined;
  readonly submittedDigests: string[] = [];
  private readonly provisionedWallets = new Map<string, { address: string }>();
  tokenListOutput: unknown = {
    data: [
      {
        symbol: "ELF",
        balance: "125000000",
        decimals: 8,
        tokenContractAddress: "TOKENCONTRACTFIXTURE"
      }
    ],
    totalRecordCount: 1,
    totalBalanceInUsd: "0"
  };
  nftOutput: unknown = {
    data: [
      {
        collection: "Forest",
        tokenId: "42",
        amountRaw: "1"
      }
    ]
  };
  balanceOutput: unknown = { rawAmount: "125000000", decimals: 8 };
  feeOutput: unknown = { fee: { ELF: 1000000 } };

  constructor(private readonly signedTransaction: Buffer) {}

  async createWallet(input: { provisioningId: string }) {
    if (this.createDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.createDelayMs));
    }
    if (this.createError !== undefined) {
      throw this.createError;
    }
    this.createCount += 1;
    const address = this.createCount === 1
      ? "EOAADDRESSFIXTURE"
      : `EOAADDRESSFIXTURE${this.createCount}`;
    this.provisionedWallets.set(input.provisioningId, { address });
    return {
      address,
      mnemonic: randomBytes(32).toString("base64"),
      privateKey: randomBytes(32).toString("hex")
    };
  }

  async recoverWallet(input: { provisioningId: string }) {
    return this.provisionedWallets.get(input.provisioningId);
  }

  async getBalance() {
    if (this.balanceError !== undefined) {
      throw this.balanceError;
    }
    return this.balanceOutput;
  }

  async getTokenList() {
    return this.tokenListOutput;
  }

  async getNfts() {
    return this.nftOutput;
  }

  async estimateTransferFee() {
    return this.feeOutput;
  }

  async viewContract() {
    return { balance: "125000000" };
  }

  async prepareSignedTransaction(): Promise<PreparedSignedTransaction> {
    if (this.prepareDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.prepareDelayMs));
    }
    this.prepareCount += 1;
    return this.signedResult ?? { txId, signedTransaction: this.signedTransaction };
  }

  async submitSignedTransaction(input: { signedTransaction: Buffer; txId: string }) {
    if (this.submitDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.submitDelayMs));
    }
    this.submittedDigests.push(createHash("sha256").update(input.signedTransaction).digest("hex"));
    if (this.duplicateOnSubmit) {
      return { duplicate: true as const };
    }
    return { txId: input.txId };
  }
}

function prepareRequest(): PrepareDispatchRequest {
  return {
    dispatchRef: "dispatch_eoa_contract",
    prepareId: "prep_eoa_contract",
    payloadHash,
    walletType: "EOA",
    walletRef: "EOAADDRESSFIXTURE",
    operation: "TRANSFER",
    chainId: "AELF",
    immutablePayload: transferPayload()
  };
}

function transferPayload() {
  return {
    ownerNyxUserId: "nyx_eoa_contract",
    walletId: "wallet_eoa_contract",
    operation: "TRANSFER" as const,
    chainId: "AELF" as const,
    fromAddress: "ELF_EOAADDRESSFIXTURE_AELF",
    toAddress: "ELF_DESTINATIONFIXTURE_AELF",
    symbol: "ELF",
    humanAmount: "1.25",
    rawAmount: "125000000",
    memo: "provider-contract"
  };
}

async function importRuntimeForTest(specifier: string): Promise<unknown> {
  return await import(specifier);
}

function requireRuntimeRecord(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Expected a runtime module record");
  }
  return value as Record<string, unknown>;
}

interface ControlledAElfRuntime {
  wallet: {
    createNewWallet(): { address: string };
  };
  utils: {
    transaction: {
      getTransactionId(rawTransaction: string): string;
    };
  };
  pbjs: {
    Root: {
      fromJSON(value: Record<string, unknown>): {
        toDescriptor(syntax: "proto3"): {
          file?: Array<{
            service?: Array<{
              method?: Array<Record<string, unknown>>;
            }>;
          }>;
          $type: {
            encode(value: unknown): { finish(): Uint8Array };
          };
        };
      };
    };
  };
}

interface ControlledAelfNode {
  url: string;
  chainInfo: unknown[];
  feeResponse: unknown;
  sendError: unknown;
  descriptorAddresses: string[];
  close(): Promise<void>;
}

function buildControlledContractDescriptor(aelf: ControlledAElfRuntime): string {
  const root = aelf.pbjs.Root.fromJSON({
    nested: {
      controlled: {
        nested: {
          TransferInput: {
            fields: {
              symbol: { type: "string", id: 1 },
              to: { type: "string", id: 2 },
              amount: { type: "string", id: 3 },
              memo: { type: "string", id: 4 }
            }
          },
          SetValueInput: {
            fields: { value: { type: "string", id: 1 } }
          },
          Empty: { fields: {} },
          ControlledContract: {
            methods: {
              Transfer: { requestType: "TransferInput", responseType: "Empty" },
              SetValue: { requestType: "SetValueInput", responseType: "Empty" }
            }
          }
        }
      }
    }
  });
  const descriptor = root.toDescriptor("proto3");
  const service = descriptor.file?.[0]?.service?.[0];
  if (service === undefined) {
    throw new Error("Controlled contract descriptor service is unavailable");
  }
  service.method = [
    {
      name: "Transfer",
      inputType: ".controlled.TransferInput",
      outputType: ".controlled.Empty"
    },
    {
      name: "SetValue",
      inputType: ".controlled.SetValueInput",
      outputType: ".controlled.Empty"
    }
  ];
  return Buffer.from(descriptor.$type.encode(descriptor).finish()).toString("base64");
}

async function startControlledAelfNode(
  descriptor: string,
  calculateTxId: (rawTransaction: string) => string
): Promise<ControlledAelfNode> {
  const state: { chainInfo: unknown[]; feeResponse: unknown; sendError: unknown } = {
    chainInfo: [],
    feeResponse: {
      Success: true,
      TransactionFee: { ELF: 1_000_000 },
      ResourceFee: {}
    },
    sendError: undefined
  };
  const descriptorAddresses: string[] = [];
  const server = createHttpServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://controlled.invalid");
    const body = await readJsonBody(request);
    if (url.pathname === "/api/app/search/chainsinfoindex") {
      writeJson(response, 200, { data: state.chainInfo });
      return;
    }
    if (url.pathname === "/api/app/user/assets/nftCollections") {
      writeJson(response, 200, {
        data: {
          data: [{
            chainId: "AELF",
            collectionName: "Forest",
            symbol: "FOREST"
          }],
          totalRecordCount: 1
        }
      });
      return;
    }
    if (url.pathname === "/api/app/user/assets/nftItems") {
      writeJson(response, 200, {
        data: {
          data: [{ chainId: "AELF", tokenId: "42", balance: "1" }],
          totalRecordCount: 1
        }
      });
      return;
    }
    if (url.pathname === "/api/contract/systemContractAddressByName") {
      const chain = state.chainInfo.find(
        (value) => typeof value === "object" && value !== null &&
          (value as Record<string, unknown>).chainId === "AELF"
      ) as Record<string, unknown> | undefined;
      const defaultToken = chain?.defaultToken as Record<string, unknown> | undefined;
      writeJson(response, 200, defaultToken?.address ?? "");
      return;
    }
    if (url.pathname === "/api/blockChain/contractFileDescriptorSet") {
      descriptorAddresses.push(url.searchParams.get("address") ?? "");
      writeJson(response, 200, descriptor);
      return;
    }
    if (url.pathname === "/api/blockChain/chainStatus") {
      writeJson(response, 200, {
        BestChainHeight: 100,
        BestChainHash: "a".repeat(64)
      });
      return;
    }
    if (url.pathname === "/api/blockChain/calculateTransactionFee") {
      writeJson(response, 200, state.feeResponse);
      return;
    }
    if (url.pathname === "/api/blockChain/sendTransaction") {
      if (state.sendError !== undefined) {
        writeJson(response, 500, state.sendError);
        return;
      }
      const rawTransaction = typeof body.rawTransaction === "string" ? body.rawTransaction : "";
      writeJson(response, 200, { TransactionId: calculateTxId(rawTransaction) });
      return;
    }
    writeJson(response, 404, { Error: { Message: "controlled endpoint not found" } });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address() as AddressInfo;
  const node: ControlledAelfNode = {
    url: `http://127.0.0.1:${address.port}`,
    get chainInfo() {
      return state.chainInfo;
    },
    set chainInfo(value: unknown[]) {
      state.chainInfo = value;
    },
    get feeResponse() {
      return state.feeResponse;
    },
    set feeResponse(value: unknown) {
      state.feeResponse = value;
    },
    get sendError() {
      return state.sendError;
    },
    set sendError(value: unknown) {
      state.sendError = value;
    },
    descriptorAddresses,
    close: async () => await closeHttpServer(server)
  };
  return node;
}

async function readJsonBody(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
  }
  if (chunks.length === 0) {
    return {} as Record<string, unknown>;
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
}

function writeJson(response: ServerResponse, status: number, value: unknown): void {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(value));
}

async function closeHttpServer(server: HttpServer): Promise<void> {
  if (!server.listening) {
    return;
  }
  await new Promise<void>((resolve) => server.close(() => resolve()));
}
