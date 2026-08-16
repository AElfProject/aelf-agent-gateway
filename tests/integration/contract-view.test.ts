import { afterEach, describe, expect, it, vi } from "vitest";
import {
  OfficialAelfNodeContractViewProvider,
  type AelfNodeContractViewSdk
} from "../../src/adapters/contract-view-adapter.js";
import { buildApp } from "../../src/app.js";
import { loadGatewayPolicyConfig } from "../../src/config/policy.js";

const contractBaseAddress = "C".repeat(48);
const contractAddress = `ELF_${contractBaseAddress}_tDVV`;

describe("HTTP integration boundary: configured official contract view provider", () => {
  const apps: Array<Awaited<ReturnType<typeof buildApp>>> = [];

  afterEach(async () => {
    await Promise.all(apps.splice(0).map(async (app) => await app.close()));
  });

  it("uses only the tDVV read node and creates no write-side effects", async () => {
    const callContractView = vi.fn(async () => ({
      ok: true,
      data: { symbol: "ELF", balance: "100000000" },
      traceId: "official-node-trace"
    }));
    const sdk: AelfNodeContractViewSdk = {
      callContractView
    };
    const writeProvider = {
      prepareContractWrite: vi.fn(),
      signContractWrite: vi.fn(),
      broadcastContractWrite: vi.fn()
    };
    const signer = { signAndBroadcastTransfer: vi.fn() };
    const app = await buildApp({
      config: {
        host: "127.0.0.1",
        port: 8787,
        logLevel: "silent",
        nodeEnv: "test",
        gatewayBearerToken: "test-gateway-token"
      },
      policy: loadGatewayPolicyConfig({
        CONTRACT_ALLOWLIST_JSON: JSON.stringify([
          {
            chainId: "tDVV",
            contractAddress,
            methodName: "GetBalance",
            methodType: "view",
            riskLevel: "LOW"
          }
        ])
      }),
      contractViewProvider: new OfficialAelfNodeContractViewProvider({
        aelfRpcUrl: "https://aelf-node.example",
        tdvvRpcUrl: "https://tdvv-node.example",
        sdk
      }),
      contractWriteProvider: writeProvider,
      transferSigner: signer
    });
    apps.push(app);
    await app.ready();

    const response = await app.inject({
      method: "POST",
      url: "/contracts/view",
      headers: {
        authorization: "Bearer test-gateway-token",
        "x-nyxid-user-id": "contract-owner",
        "x-trace-id": "trace-official-contract-view"
      },
      payload: {
        chainId: "tDVV",
        contractAddress,
        methodName: "GetBalance",
        params: { symbol: "ELF", owner: "ELF_OWNER_tDVV" }
      }
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      ok: true,
      traceId: "trace-official-contract-view",
      chainId: "tDVV",
      result: { symbol: "ELF", balance: "100000000" }
    });
    expect(callContractView).toHaveBeenCalledWith(
      expect.objectContaining({
        chainId: "tDVV",
        rpcUrl: "https://tdvv-node.example/",
        contractAddress: contractBaseAddress
      })
    );
    expect(JSON.stringify(callContractView.mock.calls)).not.toContain("https://aelf-node.example");
    expect(writeProvider.prepareContractWrite).not.toHaveBeenCalled();
    expect(writeProvider.signContractWrite).not.toHaveBeenCalled();
    expect(writeProvider.broadcastContractWrite).not.toHaveBeenCalled();
    expect(signer.signAndBroadcastTransfer).not.toHaveBeenCalled();
  });
});
