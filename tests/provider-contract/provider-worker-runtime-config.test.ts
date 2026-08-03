import { lstat, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  loadProviderWorkerRuntime,
  startProviderWorker
} from "../../provider-worker/index.js";

const requiredEnvironment = {
  PORTKEY_WORKER_SOCKET_PATH: "/tmp/aelf-worker.sock",
  PORTKEY_WORKER_DATA_DIR: "/tmp/aelf-worker-data",
  PORTKEY_WORKER_JOURNAL_KEY_SOURCE: "env:TEST_WORKER_JOURNAL_KEY",
  PORTKEY_EOA_WALLET_PASSWORD_SOURCE: "env:TEST_EOA_PASSWORD",
  AELF_NODE_AELF_RPC_URL: "https://aelf-node.invalid/",
  AELF_NODE_TDVV_RPC_URL: "http://tdvv-node.invalid/"
} satisfies NodeJS.ProcessEnv;

describe("provider worker runtime config", () => {
  it("loads EOA defaults and normalizes independent chain URLs", () => {
    expect(loadProviderWorkerRuntime(requiredEnvironment)).toEqual({
      socketPath: "/tmp/aelf-worker.sock",
      dataDir: "/tmp/aelf-worker-data",
      journalKeySource: "env:TEST_WORKER_JOURNAL_KEY",
      walletPasswordSource: "env:TEST_EOA_PASSWORD",
      caEnabled: false,
      walletDir: "/tmp/aelf-worker-data/eoa-wallets",
      walletContextPath: "/tmp/aelf-worker-data/eoa-wallet-context.json",
      caHomeDir: "/tmp/aelf-worker-data/ca-home",
      network: "mainnet",
      rpcUrls: {
        AELF: "https://aelf-node.invalid",
        tDVV: "http://tdvv-node.invalid"
      },
      production: false
    });
  });

  it.each(["true", "1"])("enables CA from %s and uses explicit runtime paths", (enabled) => {
    expect(
      loadProviderWorkerRuntime({
        ...requiredEnvironment,
        PORTKEY_CA_ENABLED: enabled,
        PORTKEY_CA_WALLET_PASSWORD_SOURCE: "env:TEST_CA_PASSWORD",
        PORTKEY_EOA_WALLET_DIR: "/tmp/custom-eoa-wallets",
        PORTKEY_EOA_WALLET_CONTEXT_PATH: "/tmp/custom-eoa-context.json",
        PORTKEY_CA_HOME_DIR: "/tmp/custom-ca-home"
      })
    ).toMatchObject({
      caEnabled: true,
      caWalletPasswordSource: "env:TEST_CA_PASSWORD",
      walletDir: "/tmp/custom-eoa-wallets",
      walletContextPath: "/tmp/custom-eoa-context.json",
      caHomeDir: "/tmp/custom-ca-home"
    });
  });

  it.each(["false", "0", ""])("keeps CA disabled from %j", (enabled) => {
    expect(loadProviderWorkerRuntime({ ...requiredEnvironment, PORTKEY_CA_ENABLED: enabled }).caEnabled).toBe(false);
  });

  it("falls back to the EOA password source for non-production CA and requires a dedicated source in production", () => {
    expect(
      loadProviderWorkerRuntime({ ...requiredEnvironment, PORTKEY_CA_ENABLED: "true" }).caWalletPasswordSource
    ).toBe("env:TEST_EOA_PASSWORD");
    expect(() =>
      loadProviderWorkerRuntime({
        ...requiredEnvironment,
        NODE_ENV: "production",
        PORTKEY_CA_ENABLED: "true"
      })
    ).toThrow("Provider worker configuration is invalid");
    expect(
      loadProviderWorkerRuntime({
        ...requiredEnvironment,
        NODE_ENV: "production",
        PORTKEY_CA_ENABLED: "true",
        PORTKEY_CA_WALLET_PASSWORD_SOURCE: "env:TEST_CA_PASSWORD"
      })
    ).toMatchObject({ production: true, caWalletPasswordSource: "env:TEST_CA_PASSWORD" });
  });

  it.each([
    ["PORTKEY_WORKER_SOCKET_PATH", undefined],
    ["PORTKEY_WORKER_DATA_DIR", " "],
    ["PORTKEY_WORKER_JOURNAL_KEY_SOURCE", "bad\nsource"],
    ["PORTKEY_EOA_NETWORK", "testnet"],
    ["PORTKEY_CA_ENABLED", "maybe"],
    ["AELF_NODE_AELF_RPC_URL", "ftp://aelf.invalid"],
    ["AELF_NODE_TDVV_RPC_URL", "not-a-url"]
  ] as const)("rejects invalid %s", (name, value) => {
    const environment: NodeJS.ProcessEnv = { ...requiredEnvironment };
    if (value === undefined) {
      delete environment[name];
    } else {
      environment[name] = value;
    }
    expect(() => loadProviderWorkerRuntime(environment)).toThrow("Provider worker configuration is invalid");
  });

  it("starts the real EOA worker, publishes its private socket, and closes resources idempotently", async () => {
    const directory = await mkdtemp(join(tmpdir(), "provider-worker-direct-runtime-"));
    const socketPath = join(directory, "socket", "worker.sock");
    const environment: NodeJS.ProcessEnv = {
      ...requiredEnvironment,
      PORTKEY_WORKER_SOCKET_PATH: socketPath,
      PORTKEY_WORKER_DATA_DIR: join(directory, "data"),
      TEST_WORKER_JOURNAL_KEY: "1".repeat(64),
      TEST_EOA_PASSWORD: "worker-test-password"
    };
    let running: Awaited<ReturnType<typeof startProviderWorker>> | undefined;
    try {
      running = await startProviderWorker(environment);
      const socket = await lstat(socketPath);
      expect(socket.isSocket()).toBe(true);
      expect(socket.mode & 0o777).toBe(0o600);

      await running.stop();
      await running.stop();
      running = undefined;
      await expect(lstat(socketPath)).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      await running?.stop();
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("derives isolated CA stores and releases them when the Node test runtime rejects the Bun-only SDK", async () => {
    const directory = await mkdtemp(join(tmpdir(), "provider-worker-direct-ca-runtime-"));
    const environment: NodeJS.ProcessEnv = {
      ...requiredEnvironment,
      PORTKEY_WORKER_SOCKET_PATH: join(directory, "socket", "worker.sock"),
      PORTKEY_WORKER_DATA_DIR: join(directory, "data"),
      PORTKEY_CA_ENABLED: "true",
      PORTKEY_CA_WALLET_PASSWORD_SOURCE: "env:TEST_CA_PASSWORD",
      TEST_WORKER_JOURNAL_KEY: "2".repeat(64),
      TEST_EOA_PASSWORD: "worker-test-password",
      TEST_CA_PASSWORD: "ca-worker-test-password"
    };
    try {
      await expect(startProviderWorker(environment)).rejects.toThrow();
      expect((await lstat(join(directory, "data", "ca-dispatch"))).isDirectory()).toBe(true);
      expect((await lstat(join(directory, "data", "ca-state"))).isDirectory()).toBe(true);
      await expect(lstat(environment.PORTKEY_WORKER_SOCKET_PATH as string)).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("closes an opened journal when SDK initialization fails", async () => {
    const directory = await mkdtemp(join(tmpdir(), "provider-worker-sdk-failure-"));
    try {
      const environment: NodeJS.ProcessEnv = {
        ...requiredEnvironment,
        PORTKEY_WORKER_SOCKET_PATH: join(directory, "socket", "worker.sock"),
        PORTKEY_WORKER_DATA_DIR: join(directory, "data"),
        TEST_WORKER_JOURNAL_KEY: "3".repeat(64)
      };
      await expect(startProviderWorker(environment)).rejects.toThrow();
      await expect(lstat(environment.PORTKEY_WORKER_SOCKET_PATH as string)).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("fails closed and releases partial resources when an existing journal is corrupt", async () => {
    const directory = await mkdtemp(join(tmpdir(), "provider-worker-journal-failure-"));
    const dataDir = join(directory, "data");
    try {
      await mkdir(dataDir, { recursive: true });
      await writeFile(join(dataDir, `${"a".repeat(64)}.json`), "{invalid-json}\n", { mode: 0o600 });
      await expect(
        startProviderWorker({
          ...requiredEnvironment,
          PORTKEY_WORKER_SOCKET_PATH: join(directory, "socket", "worker.sock"),
          PORTKEY_WORKER_DATA_DIR: dataDir,
          TEST_WORKER_JOURNAL_KEY: "4".repeat(64),
          TEST_EOA_PASSWORD: "worker-test-password"
        })
      ).rejects.toMatchObject({ code: "DISPATCH_INTEGRITY_ERROR" });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
