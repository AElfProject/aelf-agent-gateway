import { createConnection, createServer, type Server, type Socket } from "node:net";
import { spawn as spawnProcess, spawnSync, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { chmod, lstat, mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  ProviderWorkerClient,
  UnixSocketProviderWorkerTransport
} from "../../src/adapters/provider-worker-client.js";
import { providerWorkerProtocolVersion } from "../../src/adapters/provider-worker-contract.js";
import {
  loadProviderWorkerConfig,
  type ProviderWorkerConfig
} from "../../src/config/provider-worker.js";
import {
  ProviderWorkerSupervisor,
  type WorkerProcessHandle,
  type WorkerProcessSpawner
} from "../../src/workers/provider-worker-supervisor.js";
import {
  ProviderWorkerServer,
  type ProviderWorkerRequestHandler
} from "../../provider-worker/server.js";

const healthResult = {
  healthy: true,
  protocolVersion: providerWorkerProtocolVersion,
  journalReady: true,
  methods: [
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
  ]
} as const;
const bunBinary = process.env.BUN_BINARY ?? "bun";
const bunAvailable = spawnSync(bunBinary, ["--version"], { stdio: "ignore" }).status === 0;

describe("provider worker Unix socket contract", () => {
  const cleanup: Array<() => Promise<void>> = [];

  afterEach(async () => {
    await Promise.allSettled(cleanup.splice(0).map((dispose) => dispose()));
  });

  it("serves one strict correlated NDJSON response on an owner-only socket", async () => {
    const { server, socketPath } = await startWorker(async (request) => {
      expect(request.method).toBe("health");
      return healthResult;
    });
    const client = createClient(socketPath);

    const response = await client.request({
      version: 1,
      requestId: "request_health_contract",
      traceId: "trace_health_contract",
      method: "health",
      payload: {}
    });

    expect(response).toEqual({
      version: 1,
      requestId: "request_health_contract",
      ok: true,
      result: healthResult
    });
    expect((await lstat(socketPath)).mode & 0o777).toBe(0o600);
    await server.stop();
    await expect(lstat(socketPath)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("rejects unknown, malformed, multi-frame, and oversized requests without leaking internals", async () => {
    const { socketPath } = await startWorker(async () => {
      throw new Error("provider failure with command, environment, and filesystem details");
    }, 512);

    const unknown = await exchangeRaw(
      socketPath,
      `${JSON.stringify({
        version: 1,
        requestId: "request_unknown",
        traceId: "trace_unknown",
        method: "unknownMethod",
        payload: {}
      })}\n`
    );
    expect(unknown).toMatchObject({
      requestId: "request_unknown",
      ok: false,
      error: { code: "METHOD_NOT_SUPPORTED", retriable: false }
    });

    const malformed = await exchangeRaw(socketPath, "{not-json}\n");
    expect(malformed).toMatchObject({ ok: false, error: { code: "INVALID_REQUEST" } });

    const multiFrame = await exchangeRaw(socketPath, "{}\n{}\n");
    expect(multiFrame).toMatchObject({ ok: false, error: { code: "INVALID_REQUEST" } });

    const oversized = await exchangeRaw(socketPath, `${"x".repeat(513)}\n`);
    expect(oversized).toMatchObject({ ok: false, error: { code: "INVALID_REQUEST" } });

    const internalFailure = await createClient(socketPath).request({
      version: 1,
      requestId: "request_internal_failure",
      traceId: "trace_internal_failure",
      method: "health",
      payload: {}
    });
    expect(internalFailure).toMatchObject({
      ok: false,
      error: { code: "PROVIDER_ERROR", message: "Provider request failed" }
    });
    expect(JSON.stringify(internalFailure)).not.toMatch(/command|environment|filesystem|provider failure/iu);
  });

  it.each(["prepareDispatch", "submitDispatch"] as const)(
    "closes a split second frame without misreporting an invalid %s side effect",
    async (method) => {
      let handlerCalls = 0;
      let releaseHandler: () => void = () => undefined;
      const handlerGate = new Promise<void>((resolve) => {
        releaseHandler = resolve;
      });
      const { socketPath } = await startWorker(async () => {
        handlerCalls += 1;
        await handlerGate;
      });
      const payload = method === "prepareDispatch"
        ? {
            dispatchRef: "dispatch_split_frame",
            prepareId: "prepare_split_frame",
            payloadHash: "1".repeat(64),
            walletType: "EOA",
            walletRef: "wallet_split_frame",
            operation: "TRANSFER",
            chainId: "AELF",
            immutablePayload: {
              ownerNyxUserId: "nyx_split_frame",
              walletId: "wallet_split_frame",
              operation: "TRANSFER",
              chainId: "AELF",
              fromAddress: "ELF_FROM_AELF",
              toAddress: "ELF_TO_AELF",
              symbol: "ELF",
              humanAmount: "1",
              rawAmount: "100000000",
              memo: ""
            }
          }
        : {
            dispatchRef: "dispatch_split_frame",
            prepareId: "prepare_split_frame",
            payloadHash: "1".repeat(64),
            txId: "2".repeat(64),
            signedDigest: "3".repeat(64)
          };
      const firstFrame = `${JSON.stringify({
        version: 1,
        requestId: `request_split_${method}`,
        traceId: `trace_split_${method}`,
        method,
        payload
      })}\n`;

      try {
        await expect(
          exchangeSplitFrames(socketPath, firstFrame, "{}\n")
        ).rejects.toThrow(/closed after handler ownership/iu);
      } finally {
        releaseHandler();
      }
      expect(handlerCalls).toBe(1);
    }
  );

  it("bounds valid oversized responses on the server before transmission", async () => {
    const { socketPath } = await startWorker(
      async () => ({ value: { payload: "x".repeat(2_000) } }),
      512
    );
    const response = await createClient(socketPath).request({
      version: 1,
      requestId: "request_oversized_response",
      traceId: "trace_oversized_response",
      method: "viewContract",
      payload: {
        chainId: "AELF",
        contractAddress: "CONTRACTADDRESSFIXTURE",
        methodName: "GetValue",
        params: {}
      }
    });

    expect(response).toMatchObject({
      ok: false,
      error: { code: "PROVIDER_ERROR" }
    });
  });

  it("drains an in-flight node-acceptance handler before closing its socket", async () => {
    let release: () => void = () => undefined;
    let markStarted: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const { server, socketPath } = await startWorker(async (workerRequest) => {
      expect(workerRequest.method).toBe("submitDispatch");
      markStarted();
      await gate;
      return {
        dispatchRef: "dispatch_drain",
        txId: "2".repeat(64),
        signedDigest: "3".repeat(64),
        state: "SUBMITTED"
      };
    });
    const request = createClient(socketPath).request({
      version: 1,
      requestId: "request_drain",
      traceId: "trace_drain",
      method: "submitDispatch",
      payload: {
        dispatchRef: "dispatch_drain",
        prepareId: "prepare_drain",
        payloadHash: "1".repeat(64),
        txId: "2".repeat(64),
        signedDigest: "3".repeat(64)
      }
    });
    await started;

    let stopped = false;
    const stopping = server.stop().then(() => {
      stopped = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(stopped).toBe(false);
    release();
    await expect(request).resolves.toMatchObject({ ok: true });
    await stopping;
  });

  it("correlates concurrent requests and bounds client timeouts with connection cleanup", async () => {
    const { socketPath } = await startWorker(async (request) => {
      await new Promise((resolve) => setTimeout(resolve, Number(request.requestId.split("_").at(-1)) % 4));
      return healthResult;
    });
    const client = createClient(socketPath);
    const responses = await Promise.all(
      Array.from({ length: 40 }, async (_, index) =>
        client.request({
          version: 1,
          requestId: `request_concurrent_${index}`,
          traceId: `trace_concurrent_${index}`,
          method: "health",
          payload: {}
        })
      )
    );
    expect(new Set(responses.map((response) => response.requestId))).toHaveLength(40);

    const directory = await mkdtemp(join(tmpdir(), "provider-worker-timeout-"));
    const hangingPath = join(directory, "worker.sock");
    let peer: Socket | undefined;
    let peerClosed = false;
    let trickle: NodeJS.Timeout | undefined;
    const hanging = createServer({ allowHalfOpen: true }, (socket) => {
      peer = socket;
      socket.resume();
      trickle = setInterval(() => {
        if (!socket.destroyed) {
          socket.write(" ");
        }
      }, 5);
      socket.on("error", () => undefined);
      socket.once("close", () => {
        peerClosed = true;
        if (trickle !== undefined) {
          clearInterval(trickle);
        }
      });
    });
    await listen(hanging, hangingPath);
    cleanup.push(async () => {
      peer?.destroy();
      if (trickle !== undefined) {
        clearInterval(trickle);
      }
      await close(hanging);
      await rm(directory, { recursive: true, force: true });
    });

    const transport = new UnixSocketProviderWorkerTransport({
      socketPath: hangingPath,
      requestTimeoutMs: 25,
      maxFrameBytes: 4_096
    });
    await expect(transport.exchange("{}")).rejects.toThrow("Provider worker request timed out");
    await expect.poll(() => peerClosed).toBe(true);
  });

  it("rejects an unsafe pre-existing production socket instead of replacing it", async () => {
    const directory = await mkdtemp(join(tmpdir(), "provider-worker-unsafe-socket-"));
    const socketPath = join(directory, "worker.sock");
    const existing = createServer();
    await listen(existing, socketPath);
    await chmod(socketPath, 0o666);
    cleanup.push(async () => {
      await close(existing);
      await rm(directory, { recursive: true, force: true });
    });

    const server = new ProviderWorkerServer({
      socketPath,
      production: true,
      handler: async () => healthResult
    });
    await expect(server.start()).rejects.toThrow("Provider worker socket is unsafe");
  });

  it("fails closed for safe live and wrong-type production endpoints without unlinking either", async () => {
    const directory = await mkdtemp(join(tmpdir(), "provider-worker-existing-socket-"));
    const socketPath = join(directory, "worker.sock");
    const existing = createServer();
    await listen(existing, socketPath);
    await chmod(socketPath, 0o600);
    cleanup.push(async () => {
      await close(existing);
      await rm(directory, { recursive: true, force: true });
    });

    const liveServer = new ProviderWorkerServer({
      socketPath,
      production: true,
      handler: async () => healthResult
    });
    await expect(liveServer.start()).rejects.toThrow(/already exists|already in use/iu);
    expect((await lstat(socketPath)).isSocket()).toBe(true);

    await close(existing);
    await writeFile(socketPath, "operator-owned sentinel\n", { mode: 0o600 });
    const wrongTypeServer = new ProviderWorkerServer({
      socketPath,
      production: true,
      handler: async () => healthResult
    });
    await expect(wrongTypeServer.start()).rejects.toThrow(/already exists|unsafe/iu);
    expect((await lstat(socketPath)).isFile()).toBe(true);

    await rm(socketPath, { force: true });
    const temporarySocketPath = join(directory, "temporary.sock");
    const staleOwner = createServer();
    await listen(staleOwner, temporarySocketPath);
    await chmod(temporarySocketPath, 0o600);
    await rename(temporarySocketPath, socketPath);
    await close(staleOwner);
    expect((await lstat(socketPath)).isSocket()).toBe(true);
    const staleServer = new ProviderWorkerServer({
      socketPath,
      production: true,
      handler: async () => healthResult
    });
    await expect(staleServer.start()).rejects.toThrow(/already exists|unsafe/iu);
    expect((await lstat(socketPath)).isSocket()).toBe(true);
  });

  it("holds an owner-only lifecycle lease and preserves a replacement endpoint during shutdown", async () => {
    const directory = await mkdtemp(join(tmpdir(), "provider-worker-socket-lease-"));
    const socketPath = join(directory, "worker.sock");
    const originalPath = join(directory, "worker-original.sock");
    const first = new ProviderWorkerServer({ socketPath, handler: async () => healthResult });
    await first.start();
    cleanup.push(async () => {
      await first.stop();
      await rm(directory, { recursive: true, force: true });
    });

    const contender = new ProviderWorkerServer({ socketPath, handler: async () => healthResult });
    await expect(contender.start()).rejects.toThrow(/lease|already in use/iu);

    await rename(socketPath, originalPath);
    const replacement = createServer((socket) => socket.end("replacement"));
    await listen(replacement, socketPath);
    cleanup.push(async () => await close(replacement));

    await first.stop();
    expect((await lstat(socketPath)).isSocket()).toBe(true);
    await expect(connectAndRead(socketPath)).resolves.toBe("replacement");
  });

  async function startWorker(handler: ProviderWorkerRequestHandler, maxFrameBytes = 4_096) {
    const directory = await mkdtemp(join(tmpdir(), "provider-worker-server-"));
    const socketPath = join(directory, "worker.sock");
    const server = new ProviderWorkerServer({ socketPath, handler, maxFrameBytes });
    await server.start();
    cleanup.push(async () => {
      await server.stop();
      await rm(directory, { recursive: true, force: true });
    });
    return { server, socketPath };
  }
});

describe("provider worker managed lifecycle", () => {
  it("keeps disabled mode inert and read-only safe", async () => {
    let spawnCount = 0;
    let healthCount = 0;
    const supervisor = new ProviderWorkerSupervisor(
      workerConfig("disabled"),
      healthClient(async () => {
        healthCount += 1;
        return true;
      }),
      {
        spawn: () => {
          spawnCount += 1;
          return new FixtureWorkerProcess();
        }
      }
    );

    await expect(supervisor.start()).resolves.toEqual({
      mode: "disabled",
      running: false,
      healthy: false
    });
    await supervisor.stop();
    expect(spawnCount).toBe(0);
    expect(healthCount).toBe(0);
  });

  it("probes external mode with a bounded timeout without taking Gateway startup down", async () => {
    const supervisor = new ProviderWorkerSupervisor(
      { ...workerConfig("external"), startupTimeoutMs: 40, requestTimeoutMs: 20 },
      healthClient(async () => false),
      { retryIntervalMs: 5 }
    );
    const startedAt = Date.now();

    await expect(supervisor.start()).resolves.toEqual({
      mode: "external",
      running: false,
      healthy: false
    });
    expect(Date.now() - startedAt).toBeLessThan(250);
    await supervisor.stop();
  });

  it("enforces the startup wall-clock deadline around a hanging health request", async () => {
    const supervisor = new ProviderWorkerSupervisor(
      { ...workerConfig("external"), startupTimeoutMs: 25, requestTimeoutMs: 250 },
      healthClient(async () => {
        await new Promise((resolve) => setTimeout(resolve, 150));
        return false;
      }),
      { retryIntervalMs: 5 }
    );
    const startedAt = Date.now();

    await expect(supervisor.start()).resolves.toMatchObject({ healthy: false });
    expect(Date.now() - startedAt).toBeLessThan(100);
  });

  it("handles a missing managed command without an unhandled child error", async () => {
    const supervisor = new ProviderWorkerSupervisor(
      {
        ...workerConfig("managed"),
        command: join(tmpdir(), "definitely-missing-provider-worker"),
        startupTimeoutMs: 50
      },
      healthClient(async () => false),
      { retryIntervalMs: 5, shutdownTimeoutMs: 20 }
    );

    await expect(supervisor.start()).resolves.toEqual({
      mode: "managed",
      running: false,
      healthy: false
    });
    await supervisor.stop();
  });

  it("starts managed mode, waits for strict health, and drains child shutdown", async () => {
    const child = new FixtureWorkerProcess();
    let healthCount = 0;
    let spawnedEnvironment: NodeJS.ProcessEnv | undefined;
    let spawnedCommand: string | undefined;
    let spawnedArgs: readonly string[] | undefined;
    let spawnedCwd: string | undefined;
    const spawn: WorkerProcessSpawner = (command, args, options) => {
      spawnedCommand = command;
      spawnedArgs = args;
      spawnedCwd = options.cwd as string | undefined;
      spawnedEnvironment = options.env as NodeJS.ProcessEnv;
      return child;
    };
    const config = loadProviderWorkerConfig({
      NODE_ENV: "test",
      PORTKEY_WORKER_MODE: "managed"
    });
    const supervisor = new ProviderWorkerSupervisor(
      { ...config, startupTimeoutMs: 100, requestTimeoutMs: 20 },
      healthClient(async () => {
        healthCount += 1;
        return healthCount >= 2;
      }),
      {
        spawn,
        retryIntervalMs: 5,
        shutdownTimeoutMs: 50,
        environment: {
          PATH: "/usr/bin:/bin",
          NODE_ENV: "test",
          GATEWAY_BEARER_TOKEN: "must-not-cross-worker-boundary",
          PORTKEY_CA_UNRELATED_SECRET: "must-not-cross-worker-boundary",
          PORTKEY_CA_ENABLED: "true",
          PORTKEY_WORKER_JOURNAL_KEY: "journal-key-material",
          PORTKEY_EOA_WALLET_PASSWORD_SOURCE: "env:PORTKEY_EOA_WALLET_PASSWORD",
          PORTKEY_EOA_WALLET_PASSWORD: "wallet-password-material",
          PORTKEY_CA_WALLET_PASSWORD_SOURCE: "env:PORTKEY_CA_WALLET_PASSWORD",
          PORTKEY_CA_WALLET_PASSWORD: "ca-wallet-password-material",
          AELF_NODE_AELF_RPC_URL: "https://aelf.invalid",
          AELF_NODE_TDVV_RPC_URL: "https://tdvv.invalid"
        }
      }
    );

    await expect(supervisor.start()).resolves.toEqual({
      mode: "managed",
      running: true,
      healthy: true
    });
    expect(spawnedCommand).toBe("bun");
    expect(spawnedArgs?.[0]).toBe("run");
    expect(spawnedArgs?.[1]).toBeDefined();
    expect(isAbsolute(spawnedArgs?.[1] ?? "")).toBe(true);
    expect(isAbsolute(spawnedCwd ?? "")).toBe(true);
    expect(spawnedEnvironment).toMatchObject({
      PATH: "/usr/bin:/bin",
      NODE_ENV: "test",
      PORTKEY_CA_ENABLED: "true",
      PORTKEY_WORKER_JOURNAL_KEY: "journal-key-material",
      PORTKEY_EOA_WALLET_PASSWORD_SOURCE: "env:PORTKEY_EOA_WALLET_PASSWORD",
      PORTKEY_EOA_WALLET_PASSWORD: "wallet-password-material",
      PORTKEY_CA_WALLET_PASSWORD_SOURCE: "env:PORTKEY_CA_WALLET_PASSWORD",
      PORTKEY_CA_WALLET_PASSWORD: "ca-wallet-password-material",
      AELF_NODE_AELF_RPC_URL: "https://aelf.invalid",
      AELF_NODE_TDVV_RPC_URL: "https://tdvv.invalid"
    });
    expect(spawnedEnvironment?.GATEWAY_BEARER_TOKEN).toBeUndefined();
    expect(spawnedEnvironment?.PORTKEY_CA_UNRELATED_SECRET).toBeUndefined();

    const stopping = supervisor.stop();
    expect(child.signals).toEqual(["SIGTERM"]);
    child.emit("exit", 0, null);
    await stopping;
    expect(supervisor.snapshot()).toEqual({
      mode: "managed",
      running: false,
      healthy: false
    });
  });

  it("does not pass CA configuration or password material when CA is disabled", async () => {
    const child = new FixtureWorkerProcess();
    let spawnedEnvironment: NodeJS.ProcessEnv | undefined;
    const supervisor = new ProviderWorkerSupervisor(
      { ...workerConfig("managed"), startupTimeoutMs: 50 },
      healthClient(async () => true),
      {
        spawn: (_command, _args, options) => {
          spawnedEnvironment = options.env as NodeJS.ProcessEnv;
          return child;
        },
        environment: {
          NODE_ENV: "test",
          PORTKEY_CA_ENABLED: "false",
          PORTKEY_CA_WALLET_PASSWORD_SOURCE: "env:PORTKEY_CA_DISABLED_PASSWORD",
          PORTKEY_CA_DISABLED_PASSWORD: "must-not-cross-disabled-boundary",
          PORTKEY_CA_HOME_DIR: "/tmp/disabled-ca-home"
        }
      }
    );

    await expect(supervisor.start()).resolves.toMatchObject({ healthy: true });
    expect(spawnedEnvironment?.PORTKEY_CA_ENABLED).toBe("false");
    expect(spawnedEnvironment?.PORTKEY_CA_WALLET_PASSWORD_SOURCE).toBeUndefined();
    expect(spawnedEnvironment?.PORTKEY_CA_DISABLED_PASSWORD).toBeUndefined();
    expect(spawnedEnvironment?.PORTKEY_CA_HOME_DIR).toBeUndefined();
    const stopping = supervisor.stop();
    child.emit("exit", 0, null);
    await stopping;
  });

  it("escalates a bounded managed shutdown to SIGKILL when SIGTERM is ignored", async () => {
    const child = new FixtureWorkerProcess("SIGKILL");
    const supervisor = new ProviderWorkerSupervisor(
      { ...workerConfig("managed"), startupTimeoutMs: 50 },
      healthClient(async () => true),
      {
        spawn: () => child,
        retryIntervalMs: 5,
        shutdownTimeoutMs: 10
      }
    );

    await expect(supervisor.start()).resolves.toMatchObject({ healthy: true });
    await supervisor.stop();
    expect(child.signals).toEqual(["SIGTERM", "SIGKILL"]);
  });

  it("fails loudly and retains truthful running state when SIGKILL is unconfirmed", async () => {
    const child = new FixtureWorkerProcess();
    const supervisor = new ProviderWorkerSupervisor(
      { ...workerConfig("managed"), startupTimeoutMs: 50 },
      healthClient(async () => true),
      {
        spawn: () => child,
        retryIntervalMs: 5,
        shutdownTimeoutMs: 10
      }
    );

    await expect(supervisor.start()).resolves.toMatchObject({ healthy: true });
    await expect(supervisor.stop()).rejects.toThrow(/did not exit|SIGKILL/iu);
    expect(child.signals).toEqual(["SIGTERM", "SIGKILL"]);
    expect(supervisor.snapshot()).toEqual({
      mode: "managed",
      running: true,
      healthy: false
    });
  });
});

describe.skipIf(!bunAvailable)("provider worker built Bun runtime", () => {
  it("refuses to publish production health when an existing journal record is broad", async () => {
    const runtimeDirectory = await mkdtemp(join(tmpdir(), "pwr-unsafe-journal-"));
    const socketPath = join(runtimeDirectory, "socket", "worker.sock");
    const dataDir = join(runtimeDirectory, "data");
    await mkdir(dataDir, { recursive: true, mode: 0o700 });
    const dispatchRef = "dispatch_unsafe_startup";
    const recordPath = join(
      dataDir,
      `${createHash("sha256").update(dispatchRef).digest("hex")}.json`
    );
    await writeFile(recordPath, `${JSON.stringify({
      version: 1,
      dispatchRef,
      prepareId: "prepare_unsafe_startup",
      payloadHash: "1".repeat(64),
      walletRef: "wallet_unsafe_startup",
      operation: "TRANSFER",
      chainId: "AELF",
      claimTokenHash: "2".repeat(64),
      state: "PREPARING",
      createdAt: "2030-01-01T00:00:00.000Z"
    })}\n`, { mode: 0o644 });
    const entrypoint = loadProviderWorkerConfig({
      NODE_ENV: "test",
      PORTKEY_WORKER_MODE: "managed"
    }).args[1];
    if (entrypoint === undefined) {
      throw new Error("Expected an absolute provider worker entrypoint");
    }
    const child = spawnProcess(bunBinary, [entrypoint], {
      cwd: runtimeDirectory,
      env: {
        PATH: process.env.PATH,
        NODE_ENV: "production",
        PORTKEY_WORKER_SOCKET_PATH: socketPath,
        PORTKEY_WORKER_DATA_DIR: dataDir,
        PORTKEY_WORKER_JOURNAL_KEY_SOURCE: "env:WP04_UNSAFE_JOURNAL_KEY",
        WP04_UNSAFE_JOURNAL_KEY: "1".repeat(64),
        PORTKEY_EOA_WALLET_PASSWORD_SOURCE: "env:WP04_UNSAFE_WALLET_PASSWORD",
        WP04_UNSAFE_WALLET_PASSWORD: "worker-unsafe-fixture-password",
        PORTKEY_EOA_NETWORK: "mainnet",
        AELF_NODE_AELF_RPC_URL: "http://127.0.0.1:18000",
        AELF_NODE_TDVV_RPC_URL: "http://127.0.0.1:18001"
      },
      stdio: "ignore"
    });

    try {
      await expect(waitForChildExit(child, 2_000)).resolves.toBe(true);
      expect(child.exitCode).toBe(1);
      await expect(lstat(socketPath)).rejects.toMatchObject({ code: "ENOENT" });
      expect((await lstat(recordPath)).mode & 0o777).toBe(0o644);
    } finally {
      await stopChild(child);
      await rm(runtimeDirectory, { recursive: true, force: true });
    }
  }, 10_000);

  it("starts the managed worker from a non-repository child cwd through the real supervisor", async () => {
    const runtimeDirectory = await mkdtemp(join(tmpdir(), "pwr-managed-cwd-"));
    const socketPath = join(runtimeDirectory, "socket", "worker.sock");
    const dataDir = join(runtimeDirectory, "data");
    const loaded = loadProviderWorkerConfig({
      NODE_ENV: "test",
      PORTKEY_WORKER_MODE: "managed"
    });
    const config: ProviderWorkerConfig = {
      ...loaded,
      command: bunBinary,
      workingDirectory: runtimeDirectory,
      socketPath,
      dataDir,
      startupTimeoutMs: 5_000,
      requestTimeoutMs: 1_000
    };
    const supervisor = new ProviderWorkerSupervisor(config, createClient(socketPath), {
      retryIntervalMs: 25,
      shutdownTimeoutMs: 2_000,
      environment: {
        PATH: process.env.PATH,
        NODE_ENV: "test",
        PORTKEY_WORKER_JOURNAL_KEY: "1".repeat(64),
        PORTKEY_EOA_WALLET_PASSWORD_SOURCE: "env:WP04_MANAGED_WALLET_PASSWORD",
        WP04_MANAGED_WALLET_PASSWORD: "worker-managed-fixture-password",
        PORTKEY_EOA_NETWORK: "mainnet",
        AELF_NODE_AELF_RPC_URL: "http://127.0.0.1:18000",
        AELF_NODE_TDVV_RPC_URL: "http://127.0.0.1:18001"
      }
    });

    try {
      await expect(supervisor.start()).resolves.toEqual({
        mode: "managed",
        running: true,
        healthy: true
      });
      expect(isAbsolute(config.args[1] ?? "")).toBe(true);
    } finally {
      await supervisor.stop();
      await rm(runtimeDirectory, { recursive: true, force: true });
    }
  }, 15_000);

  it("bundles the pinned SDK imports and serves health over the real Unix socket", async () => {
    const buildRoot = join(process.cwd(), "dist");
    await mkdir(buildRoot, { recursive: true });
    const directory = await mkdtemp(join(buildRoot, "provider-worker-bun-runtime-"));
    const runtimeDirectory = await mkdtemp(join(tmpdir(), "pwr-bun-"));
    const outputPath = join(directory, "worker.js");
    const socketPath = join(runtimeDirectory, "socket", "worker.sock");
    const dataDir = join(runtimeDirectory, "data");
    const build = spawnSync(
      bunBinary,
      ["build", "provider-worker/index.ts", "--outfile", outputPath, "--target", "bun"],
      { cwd: process.cwd(), encoding: "utf8" }
    );
    expect(build.status, `${build.stdout}\n${build.stderr}`).toBe(0);

    const child = spawnProcess(bunBinary, [outputPath], {
      cwd: process.cwd(),
      env: {
        PATH: process.env.PATH,
        NODE_ENV: "test",
        PORTKEY_WORKER_SOCKET_PATH: socketPath,
        PORTKEY_WORKER_DATA_DIR: dataDir,
        PORTKEY_WORKER_JOURNAL_KEY_SOURCE: "env:WP04_RUNTIME_JOURNAL_KEY",
        WP04_RUNTIME_JOURNAL_KEY: "1".repeat(64),
        PORTKEY_EOA_WALLET_PASSWORD_SOURCE: "env:WP04_RUNTIME_WALLET_PASSWORD",
        WP04_RUNTIME_WALLET_PASSWORD: "worker-runtime-fixture-password",
        PORTKEY_EOA_NETWORK: "mainnet",
        AELF_NODE_AELF_RPC_URL: "http://127.0.0.1:18000",
        AELF_NODE_TDVV_RPC_URL: "http://127.0.0.1:18001"
      },
      stdio: "ignore"
    });

    try {
      const response = await waitForWorkerHealth(socketPath, child);
      expect(response).toMatchObject({
        ok: true,
        result: {
          healthy: true,
          protocolVersion: providerWorkerProtocolVersion,
          journalReady: true
        }
      });
    } finally {
      await stopChild(child);
      await rm(directory, { recursive: true, force: true });
      await rm(runtimeDirectory, { recursive: true, force: true });
    }
  }, 15_000);
});

function createClient(socketPath: string): ProviderWorkerClient {
  return new ProviderWorkerClient(
    new UnixSocketProviderWorkerTransport({
      socketPath,
      requestTimeoutMs: 1_000,
      maxFrameBytes: 4_096
    }),
    4_096
  );
}

async function exchangeRaw(socketPath: string, frame: string): Promise<Record<string, unknown>> {
  return await new Promise((resolve, reject) => {
    const socket = createConnection({ path: socketPath });
    let response = "";
    socket.setEncoding("utf8");
    socket.once("connect", () => socket.write(frame));
    socket.on("data", (chunk: string) => {
      response += chunk;
      const newline = response.indexOf("\n");
      if (newline >= 0) {
        socket.destroy();
        resolve(JSON.parse(response.slice(0, newline)) as Record<string, unknown>);
      }
    });
    socket.once("error", reject);
  });
}

async function exchangeSplitFrames(
  socketPath: string,
  firstFrame: string,
  secondFrame: string
): Promise<Record<string, unknown>> {
  return await new Promise((resolve, reject) => {
    const socket = createConnection({ path: socketPath });
    let response = "";
    socket.setEncoding("utf8");
    socket.once("connect", () => {
      socket.write(firstFrame);
      setTimeout(() => socket.end(secondFrame), 10);
    });
    socket.on("data", (chunk: string) => {
      response += chunk;
      const newline = response.indexOf("\n");
      if (newline >= 0) {
        socket.destroy();
        resolve(JSON.parse(response.slice(0, newline)) as Record<string, unknown>);
      }
    });
    socket.once("error", () => {
      reject(new Error("Provider worker connection closed after handler ownership"));
    });
    socket.once("close", () => {
      if (!response.includes("\n")) {
        reject(new Error("Provider worker connection closed after handler ownership"));
      }
    });
  });
}

async function connectAndRead(socketPath: string): Promise<string> {
  return await new Promise((resolve, reject) => {
    const socket = createConnection({ path: socketPath });
    let response = "";
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => {
      response += chunk;
    });
    socket.once("end", () => resolve(response));
    socket.once("error", reject);
  });
}

async function listen(server: Server, socketPath: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(socketPath, resolve);
  });
}

async function close(server: Server): Promise<void> {
  if (!server.listening) {
    return;
  }
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

class FixtureWorkerProcess extends EventEmitter implements WorkerProcessHandle {
  readonly signals: NodeJS.Signals[] = [];
  exitCode: number | null = null;
  signalCode: NodeJS.Signals | null = null;

  constructor(private readonly exitOnSignal?: NodeJS.Signals) {
    super();
  }

  kill(signal: NodeJS.Signals): boolean {
    this.signals.push(signal);
    if (signal === this.exitOnSignal) {
      this.signalCode = signal;
      this.emit("exit", null, signal);
    }
    return true;
  }
}

function workerConfig(mode: ProviderWorkerConfig["mode"]): ProviderWorkerConfig {
  const loaded = loadProviderWorkerConfig({
    NODE_ENV: "test",
    PORTKEY_WORKER_MODE: mode
  });
  return {
    ...loaded,
    socketPath: join(tmpdir(), "provider-worker-supervisor.sock"),
    dataDir: join(tmpdir(), "provider-worker-supervisor"),
    journalKeySource: "env:PORTKEY_WORKER_JOURNAL_KEY",
    startupTimeoutMs: 100,
    requestTimeoutMs: 50
  };
}

function healthClient(check: () => Promise<boolean>) {
  return {
    request: async () => {
      if (!(await check())) {
        throw new Error("unavailable");
      }
      return {
        version: 1 as const,
        requestId: "supervisor_health",
        ok: true as const,
        result: healthResult
      };
    }
  } as never;
}

async function waitForWorkerHealth(socketPath: string, child: ChildProcess) {
  const deadline = Date.now() + 5_000;
  const client = createClient(socketPath);
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error("Built provider worker exited before health became ready");
    }
    try {
      return await client.request({
        version: providerWorkerProtocolVersion,
        requestId: "request_bun_runtime_health",
        traceId: "trace_bun_runtime_health",
        method: "health",
        payload: {}
      });
    } catch {
      await new Promise<void>((resolve) => setTimeout(resolve, 25));
    }
  }
  throw new Error("Built provider worker did not become healthy before the deadline");
}

async function stopChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return;
  }
  child.kill("SIGTERM");
  if (await waitForChildExit(child, 2_000)) {
    return;
  }
  child.kill("SIGKILL");
  await waitForChildExit(child, 2_000);
}

async function waitForChildExit(child: ChildProcess, timeoutMs: number): Promise<boolean> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return true;
  }
  return await new Promise<boolean>((resolve) => {
    const onExit = (): void => finish(true);
    const timer = setTimeout(() => finish(false), timeoutMs);
    const finish = (exited: boolean): void => {
      clearTimeout(timer);
      child.off("exit", onExit);
      resolve(exited);
    };
    child.once("exit", onExit);
  });
}
