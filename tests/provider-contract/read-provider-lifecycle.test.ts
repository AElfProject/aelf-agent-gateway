import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../../src/app.js";
import type { AelfNodeAdapter } from "../../src/adapters/aelf-node-adapter.js";

const txId = "d".repeat(64);
const providerEnvKeys = [
  "AELF_NODE_AELF_RPC_URL",
  "AELF_NODE_TDVV_RPC_URL",
  "AELF_NODE_TIMEOUT_MS",
  "AELF_NODE_RETRY",
  "READ_PROVIDER_TIMEOUT_MS"
] as const;

describe("Gateway read-provider lifecycle", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("aborts a hung internally owned official provider and clears provider timers on app close", async () => {
    execFileSync(process.execPath, ["scripts/build-provider-skills.mjs"], {
      cwd: process.cwd(),
      stdio: "pipe"
    });
    const snapshot = snapshotProviderEnv();
    let markRequestStarted: () => void = () => undefined;
    let markRequestClosed: () => void = () => undefined;
    const requestStarted = new Promise<void>((resolve) => {
      markRequestStarted = resolve;
    });
    const requestClosed = new Promise<void>((resolve) => {
      markRequestClosed = resolve;
    });
    const server = createServer((request) => {
      markRequestStarted();
      request.once("close", markRequestClosed);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const serverAddress = server.address();
    if (serverAddress === null || typeof serverAddress === "string") {
      throw new Error("Test provider server did not bind a TCP port");
    }

    const providerTimeouts = new Set<ReturnType<typeof setTimeout>>();
    const originalSetTimeout = globalThis.setTimeout;
    const originalClearTimeout = globalThis.clearTimeout;
    vi.spyOn(globalThis, "setTimeout").mockImplementation(
      ((...args: Parameters<typeof setTimeout>) => {
        const handle = originalSetTimeout(...args);
        if (args[1] === 60_000) {
          providerTimeouts.add(handle);
        }
        return handle;
      }) as typeof setTimeout
    );
    vi.spyOn(globalThis, "clearTimeout").mockImplementation(
      ((handle: Parameters<typeof clearTimeout>[0]) => {
        providerTimeouts.delete(handle as ReturnType<typeof setTimeout>);
        return originalClearTimeout(handle);
      }) as typeof clearTimeout
    );

    const baseUrl = `http://127.0.0.1:${serverAddress.port}`;
    process.env.AELF_NODE_AELF_RPC_URL = `${baseUrl}/aelf`;
    process.env.AELF_NODE_TDVV_RPC_URL = `${baseUrl}/tdvv`;
    process.env.AELF_NODE_TIMEOUT_MS = "60000";
    process.env.AELF_NODE_RETRY = "0";
    process.env.READ_PROVIDER_TIMEOUT_MS = "60000";

    const app = await buildApp({
      config: testGatewayConfig()
    });

    try {
      await app.ready();
      const responsePromise = app.inject({
        method: "GET",
        url: `/transactions/${txId}?chainId=AELF`,
        headers: {
          authorization: "Bearer test-gateway-token",
          "x-nyxid-user-id": "lifecycle-user",
          "x-nyxid-agent-id": "lifecycle-agent"
        }
      });
      await requestStarted;

      const closePromise = app.close();
      const [response] = await Promise.all([responsePromise, closePromise.then(() => undefined)]);
      await requestClosed;

      expect(response.statusCode).toBe(503);
      expect(providerTimeouts.size).toBe(0);
    } finally {
      await app.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      restoreProviderEnv(snapshot);
    }
  }, 10_000);

  it("does not dispose caller-owned injected providers", async () => {
    const dispose = vi.fn();
    const callerOwnedAdapter: AelfNodeAdapter = {
      async getTransactionResult(input) {
        return { ...input, status: "PENDING", rawDetails: {} };
      },
      dispose
    };
    const app = await buildApp({
      config: testGatewayConfig(),
      aelfNodeAdapter: callerOwnedAdapter
    });

    await app.close();

    expect(dispose).not.toHaveBeenCalled();
  });
});

function testGatewayConfig() {
  return {
    host: "127.0.0.1" as const,
    port: 8787,
    logLevel: "silent" as const,
    nodeEnv: "test" as const,
    gatewayBearerToken: "test-gateway-token"
  };
}

type ProviderEnvSnapshot = Record<(typeof providerEnvKeys)[number], string | undefined>;

function snapshotProviderEnv(): ProviderEnvSnapshot {
  return Object.fromEntries(providerEnvKeys.map((key) => [key, process.env[key]])) as ProviderEnvSnapshot;
}

function restoreProviderEnv(snapshot: ProviderEnvSnapshot): void {
  for (const key of providerEnvKeys) {
    const value = snapshot[key];
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
}
