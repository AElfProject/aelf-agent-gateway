import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { EoaRuntimeConfig } from "../../src/config/eoa-runtime.js";
import {
  JsonProcessPortkeyEoaBridgeRunner,
  PortkeyEoaRuntimeProvider,
  probePortkeyEoaRuntimeCompatibility,
  type PortkeyEoaBridgeInvocation,
  type PortkeyEoaBridgeRunner
} from "../../src/adapters/portkey-eoa-runtime-provider.js";

const baseAddress = "RUNTIMEBASEADDRESS123456";
const env = {
  PATH: "/usr/bin:/bin",
  PORTKEY_TEST_WALLET_PASSWORD: "test-wallet-password"
};

describe("Portkey EOA runtime provider bridge", () => {
  it("selects direct SDK import metadata when the package can be loaded", async () => {
    await expect(
      probePortkeyEoaRuntimeCompatibility(async () => ({ zeta: true, alpha: true }))
    ).resolves.toEqual({
      packageName: "@portkey/eoa-agent-skills",
      directImport: "available",
      selectedBridge: "direct_sdk",
      exportedKeys: ["alpha", "zeta"]
    });
    const unavailable = await probePortkeyEoaRuntimeCompatibility(async () => {
      throw new Error("unavailable");
    });
    expect(unavailable).toMatchObject({ directImport: "unsupported" });
    expect(unavailable).not.toHaveProperty("reasonCode");
  });

  it("proves the selected package direct import is isolated behind a process bridge when Node cannot load it", async () => {
    const result = await probePortkeyEoaRuntimeCompatibility(async () => {
      const error = Object.assign(new Error("Stripping types is currently unsupported for files under node_modules"), {
        code: "ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING"
      });
      throw error;
    });

    expect(result).toMatchObject({
      packageName: "@portkey/eoa-agent-skills",
      directImport: "unsupported",
      reasonCode: "ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING",
      selectedBridge: "json_process_bridge"
    });
  });

  it("creates public wallet metadata through the bridge without putting password material in the request", async () => {
    const calls: PortkeyEoaBridgeInvocation[] = [];
    const provider = createProvider(async (invocation) => {
      calls.push(invocation);
      expect(invocation.request).toEqual({
        operation: "createWallet",
        network: "mainnet",
        payload: {
          ownerNyxUserId: "nyx_runtime_user",
          label: "Primary"
        }
      });
      expect(JSON.stringify(invocation.request)).not.toContain(env.PORTKEY_TEST_WALLET_PASSWORD);
      expect(invocation.env.PORTKEY_WALLET_PASSWORD).toBe(env.PORTKEY_TEST_WALLET_PASSWORD);

      return {
        address: baseAddress
      };
    });

    await expect(
      provider.createWallet({ ownerNyxUserId: "nyx_runtime_user", label: "Primary" })
    ).resolves.toEqual({
      providerWalletId: baseAddress,
      baseAddress,
      aelfAddress: `ELF_${baseAddress}_AELF`,
      tdvvAddress: `ELF_${baseAddress}_tDVV`,
      storageRef: `portkey-eoa://wallets/${baseAddress}`
    });
    expect(calls).toHaveLength(1);
  });

  it("rejects secret-bearing bridge wallet output before public metadata extraction", async () => {
    const provider = createProvider(async () => ({
      address: baseAddress,
      privateKey: "provider-private-key"
    }));

    await expect(provider.createWallet({ ownerNyxUserId: "nyx_runtime_user" })).rejects.toMatchObject({
      code: "PORTKEY_EOA_SECRET_RESPONSE",
      retriable: false
    });
  });

  it("normalizes balance responses from the bridge into adapter-compatible raw amounts", async () => {
    const provider = createProvider(async () => ({
      balance: "125000000",
      decimals: "8"
    }));

    await expect(
      provider.getBalance({
        chainId: "AELF",
        address: `ELF_${baseAddress}_AELF`,
        symbol: "ELF"
      })
    ).resolves.toEqual({
      chainId: "AELF",
      address: `ELF_${baseAddress}_AELF`,
      symbol: "ELF",
      rawAmount: "125000000",
      decimals: 8
    });
  });

  it("normalizes fee estimates and maps fee provider failures to a safe Gateway error", async () => {
    const provider = createProvider(async (invocation) => {
      expect(invocation.request.operation).toBe("estimateTransferFee");
      return {
        fee: {
          ELF: 1000000
        }
      };
    });

    await expect(provider.estimateTransferFee(preparedPayload())).resolves.toEqual({
      symbol: "ELF",
      amount: "0.01",
      rawAmount: "1000000",
      decimals: 8
    });

    const unavailable = createProvider(async () => {
      throw new Error("raw provider output mentions /secret/wallet-dir");
    });
    await expect(unavailable.estimateTransferFee(preparedPayload())).rejects.toMatchObject({
      code: "TRANSFER_FEE_ESTIMATE_UNAVAILABLE",
      statusCode: 503,
      retriable: true
    });
    await expect(unavailable.estimateTransferFee(preparedPayload())).rejects.not.toThrow("/secret/wallet-dir");
  });

  it("normalizes signer broadcast output and rejects invalid tx ids safely", async () => {
    const txId = "a".repeat(64);
    const provider = createProvider(async (invocation) => {
      expect(invocation.request.operation).toBe("signAndBroadcastTransfer");
      expect(invocation.request.payload).toMatchObject({
        prepareId: "prep_runtime",
        signerAddress: baseAddress,
        storageRef: `portkey-eoa://wallets/${baseAddress}`
      });
      expect(JSON.stringify(invocation.request.payload)).not.toContain(env.PORTKEY_TEST_WALLET_PASSWORD);

      return {
        transactionId: txId,
        status: "MINED"
      };
    });

    await expect(
      provider.signAndBroadcastTransfer({
        ...preparedPayload(),
        storageRef: `portkey-eoa://wallets/${baseAddress}`,
        prepareId: "prep_runtime"
      })
    ).resolves.toEqual({
      txId,
      status: "CONFIRMED"
    });

    const invalid = createProvider(async () => ({ transactionId: "not-a-tx-id" }));
    await expect(
      invalid.signAndBroadcastTransfer({
        ...preparedPayload(),
        storageRef: `portkey-eoa://wallets/${baseAddress}`,
        prepareId: "prep_runtime"
      })
    ).rejects.toMatchObject({
      code: "TRANSFER_SIGNER_INVALID_RESPONSE",
      statusCode: 502,
      retriable: true
    });
  });

  it("fails closed when real mode is configured but the local password source is missing", async () => {
    const provider = new PortkeyEoaRuntimeProvider(realRuntimeConfig(), {
      runner: asyncRunner(async () => ({ address: baseAddress })),
      env: { PATH: "/usr/bin:/bin" }
    });

    await expect(provider.createWallet({ ownerNyxUserId: "nyx_runtime_user" })).rejects.toMatchObject({
      code: "PORTKEY_EOA_PROVIDER_UNAVAILABLE",
      retriable: true
    });
    await expect(provider.estimateTransferFee(preparedPayload())).rejects.toMatchObject({
      code: "TRANSFER_FEE_ESTIMATE_UNAVAILABLE",
      statusCode: 503
    });
  });

  it("normalizes alternate wallet, balance, fee, and signer response shapes", async () => {
    const responses: Record<string, unknown> = {
      createWallet: {
        status: "success",
        data: {
          providerRef: "provider-wallet-1",
          base_address: baseAddress,
          addresses: {
            AELF: `ELF_${baseAddress}_AELF`,
            tDVV: `ELF_${baseAddress}_tDVV`
          },
          storage_ref: "portkey-eoa://wallets/provider-wallet-1"
        }
      },
      getBalance: { raw_amount: "7", decimals: 0 },
      estimateTransferFee: { symbol: "CPU", amount: "12", decimals: "0" },
      signAndBroadcastTransfer: { transaction_id: "b".repeat(64), status: "pending" }
    };
    const provider = createProvider(async (invocation) => responses[invocation.request.operation]);

    await expect(provider.createWallet({ ownerNyxUserId: "nyx_runtime_user" })).resolves.toEqual({
      providerWalletId: "provider-wallet-1",
      baseAddress,
      aelfAddress: `ELF_${baseAddress}_AELF`,
      tdvvAddress: `ELF_${baseAddress}_tDVV`,
      storageRef: "portkey-eoa://wallets/provider-wallet-1"
    });
    await expect(
      provider.getBalance({ chainId: "AELF", address: `ELF_${baseAddress}_AELF`, symbol: "ELF" })
    ).resolves.toMatchObject({ rawAmount: "7", decimals: 0 });
    await expect(provider.estimateTransferFee(preparedPayload())).resolves.toEqual({
      symbol: "CPU",
      amount: "12",
      rawAmount: "12",
      decimals: 0
    });
    await expect(
      provider.signAndBroadcastTransfer({
        ...preparedPayload(),
        storageRef: "not-a-url",
        prepareId: "prep_runtime"
      })
    ).resolves.toEqual({ txId: "b".repeat(64), status: "TX_PENDING" });
  });

  it("rejects malformed and secret-bearing bridge responses without leaking material", async () => {
    for (const response of [null, {}, { address: "ELF_WRONG_tDVV" }]) {
      const provider = createProvider(async () => response);
      await expect(provider.createWallet({ ownerNyxUserId: "nyx_runtime_user" })).rejects.toMatchObject({
        code: "PORTKEY_EOA_INVALID_RESPONSE"
      });
    }
    for (const response of [{ rawAmount: "1" }, { decimals: 8 }, { rawAmount: "1", decimals: 1.5 }]) {
      const provider = createProvider(async () => response);
      await expect(
        provider.getBalance({ chainId: "AELF", address: `ELF_${baseAddress}_AELF`, symbol: "ELF" })
      ).rejects.toMatchObject({ code: "PORTKEY_EOA_INVALID_RESPONSE" });
    }

    const unsafeFee = createProvider(async () => ({ rawAmount: "1", privateKey: "do-not-return" }));
    await expect(unsafeFee.estimateTransferFee(preparedPayload())).rejects.toMatchObject({
      code: "TRANSFER_FEE_ESTIMATE_INVALID_RESPONSE",
      retriable: false
    });
    const unsafeSigner = createProvider(async () => ({
      txId: "c".repeat(64),
      mnemonic: "one two three four"
    }));
    await expect(
      unsafeSigner.signAndBroadcastTransfer({
        ...preparedPayload(),
        storageRef: `portkey-eoa://wallets/${baseAddress}`,
        prepareId: "prep_runtime"
      })
    ).rejects.toMatchObject({ code: "TRANSFER_SIGNER_INVALID_RESPONSE", retriable: false });
  });

  it("routes curated operations through worker RPC with normalized correlation ids", async () => {
    const requests: Array<Record<string, unknown>> = [];
    const contractResult = { balance: "125000000", decimals: 8 };
    const worker = {
      async request(request: Record<string, unknown>) {
        requests.push(request);
        const resultByMethod: Record<string, unknown> = {
          provisionWallet: { address: baseAddress },
          getBalance: { balance: "99", decimals: 8 },
          estimateTransferFee: { rawAmount: "100", decimals: 8 },
          getPortfolio: { assets: [] },
          viewContract: { value: contractResult }
        };
        return {
          version: 1,
          requestId: request.requestId,
          traceId: request.traceId,
          ok: true,
          result: resultByMethod[String(request.method)]
        };
      }
    };
    const provider = new PortkeyEoaRuntimeProvider(mockRuntimeConfig(), {
      worker: worker as never,
      requestIdFactory: () => " bad/request id",
      traceIdFactory: () => " trace/id"
    });

    await expect(
      provider.createWallet({
        ownerNyxUserId: "nyx_runtime_user",
        provisioningId: "provision_worker",
        label: "Worker wallet"
      })
    ).resolves.toMatchObject({ baseAddress });
    await expect(
      provider.getBalance({ chainId: "AELF", address: `ELF_${baseAddress}_AELF`, symbol: "ELF" })
    ).resolves.toMatchObject({ rawAmount: "99" });
    await expect(provider.estimateTransferFee(preparedPayload())).resolves.toMatchObject({ rawAmount: "100" });
    await expect(
      provider.getPortfolio({
        address: `ELF_${baseAddress}_AELF`,
        walletId: "wlt_runtime",
        chainId: "AELF"
      })
    ).resolves.toEqual({ assets: [] });
    const viewResult = await provider.viewContract({
      chainId: "AELF",
      contractAddress: "ELF_CONTRACT_AELF",
      methodName: "GetBalance",
      params: { symbol: "ELF" }
    });
    expect(viewResult).toEqual(contractResult);
    expect(viewResult).not.toHaveProperty("value");
    await expect(
      provider.signAndBroadcastTransfer({
        ...preparedPayload(),
        storageRef: `portkey-eoa://wallets/${baseAddress}`,
        prepareId: "prep_runtime"
      })
    ).rejects.toMatchObject({ code: "TRANSFER_BROADCAST_UNAVAILABLE" });

    expect(requests).toHaveLength(5);
    expect(requests[0]).toMatchObject({ requestId: "id__bad_request_id", traceId: "id__trace_id" });
  });

  it("maps worker transport and provider errors by operation boundary", async () => {
    const failedWorker = (errorCode: string, retriable: boolean) => ({
      async request(request: Record<string, unknown>) {
        return {
          version: 1,
          requestId: request.requestId,
          traceId: request.traceId,
          ok: false,
          error: { code: errorCode, message: "safe worker error", retriable }
        };
      }
    });
    const invalid = new PortkeyEoaRuntimeProvider(mockRuntimeConfig(), {
      worker: failedWorker("PROVIDER_ERROR", false) as never
    });
    await expect(invalid.createWallet({ ownerNyxUserId: "nyx_runtime_user" })).rejects.toMatchObject({
      code: "PORTKEY_EOA_INVALID_RESPONSE",
      retriable: false
    });

    const unavailable = new PortkeyEoaRuntimeProvider(mockRuntimeConfig(), {
      worker: { request: async () => Promise.reject(new Error("socket closed")) } as never
    });
    await expect(
      unavailable.getBalance({ chainId: "AELF", address: `ELF_${baseAddress}_AELF`, symbol: "ELF" })
    ).rejects.toMatchObject({ code: "PORTKEY_EOA_PROVIDER_UNAVAILABLE", retriable: true });
    await expect(
      unavailable.getPortfolio({
        address: `ELF_${baseAddress}_AELF`,
        walletId: "wlt_runtime",
        chainId: "AELF"
      })
    ).rejects.toThrow("Portfolio provider unavailable");
    await expect(
      unavailable.viewContract({
        chainId: "AELF",
        contractAddress: "ELF_CONTRACT_AELF",
        methodName: "GetValue",
        params: {}
      })
    ).rejects.toMatchObject({ code: "WORKER_UNAVAILABLE", retriable: true });
  });

  it("fails portfolio and contract view clearly when no worker is configured", async () => {
    const provider = createProvider(async () => ({}));
    await expect(
      provider.getPortfolio({
        address: `ELF_${baseAddress}_AELF`,
        walletId: "wlt_runtime",
        chainId: "AELF"
      })
    ).rejects.toThrow("Portfolio provider unavailable");
    await expect(
      provider.viewContract({
        chainId: "AELF",
        contractAddress: "ELF_CONTRACT_AELF",
        methodName: "GetValue",
        params: {}
      })
    ).rejects.toMatchObject({ code: "CONTRACT_VIEW_PROVIDER_UNAVAILABLE" });
  });
});

describe("JSON process EOA bridge runner", () => {
  const invocation = (script: string, timeoutMs = 1_000): PortkeyEoaBridgeInvocation => ({
    command: process.execPath,
    args: ["-e", script],
    env: process.env,
    timeoutMs,
    request: { operation: "getBalance", network: "mainnet", payload: { symbol: "ELF" } }
  });

  it("parses one successful JSON response", async () => {
    const runner = new JsonProcessPortkeyEoaBridgeRunner();
    await expect(
      runner.run(
        invocation(
          "let input='';process.stdin.on('data',c=>input+=c);process.stdin.on('end',()=>process.stdout.write(JSON.stringify({ok:true,request:JSON.parse(input)})))"
        )
      )
    ).resolves.toMatchObject({ ok: true, request: { operation: "getBalance" } });
  });

  it("maps invalid JSON, non-zero exit, timeout, and spawn errors", async () => {
    const runner = new JsonProcessPortkeyEoaBridgeRunner();
    await expect(
      runner.run(invocation("process.stdin.resume();process.stdin.on('end',()=>process.stdout.write('not-json'))"))
    ).rejects.toMatchObject({ code: "PORTKEY_EOA_BRIDGE_INVALID_RESPONSE" });
    await expect(
      runner.run(invocation("process.stderr.write('private internal detail');process.exit(2)"))
    ).rejects.toMatchObject({ code: "PORTKEY_EOA_BRIDGE_UNAVAILABLE" });
    await expect(
      runner.run(invocation("setInterval(()=>{},1000)", 20))
    ).rejects.toMatchObject({ code: "PORTKEY_EOA_BRIDGE_UNAVAILABLE" });
    await expect(
      runner.run({ ...invocation(""), command: "/definitely/missing/eoa-bridge" })
    ).rejects.toMatchObject({ code: "PORTKEY_EOA_BRIDGE_UNAVAILABLE" });
  });
});

function createProvider(handler: (invocation: PortkeyEoaBridgeInvocation) => Promise<unknown>): PortkeyEoaRuntimeProvider {
  return new PortkeyEoaRuntimeProvider(realRuntimeConfig(), {
    runner: asyncRunner(handler),
    env
  });
}

function asyncRunner(handler: (invocation: PortkeyEoaBridgeInvocation) => Promise<unknown>): PortkeyEoaBridgeRunner {
  return {
    run: handler
  };
}

function realRuntimeConfig(): EoaRuntimeConfig {
  return {
    providerMode: "real",
    network: "mainnet",
    realModeConfigured: true,
    keystore: {
      network: "mainnet",
      walletDir: join("/tmp", "portkey-eoa-wallets"),
      walletContextPath: join("/tmp", "portkey-eoa-wallet-context.json"),
      passwordSource: "env:PORTKEY_TEST_WALLET_PASSWORD"
    }
  };
}

function mockRuntimeConfig(): EoaRuntimeConfig {
  return {
    providerMode: "mock",
    network: "mainnet",
    realModeConfigured: false
  };
}

function preparedPayload() {
  return {
    ownerNyxUserId: "nyx_runtime_user",
    walletId: "wlt_runtime",
    operation: "TRANSFER" as const,
    chainId: "AELF" as const,
    fromAddress: `ELF_${baseAddress}_AELF`,
    toAddress: "ELF_DESTINATION123456_AELF",
    symbol: "ELF",
    humanAmount: "1.25",
    rawAmount: "125000000",
    memo: "runtime-test"
  };
}
