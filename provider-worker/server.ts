import { isUtf8 } from "node:buffer";
import { randomBytes } from "node:crypto";
import { chmod, link, lstat, mkdir, open, unlink, type FileHandle } from "node:fs/promises";
import { createConnection, createServer, type Server, type Socket } from "node:net";
import { dirname, join } from "node:path";
import {
  parseWorkerRequest,
  parseWorkerResponse,
  providerWorkerProtocolVersion,
  type WorkerMethod,
  type WorkerRequestFor,
  type WorkerResponse
} from "../src/adapters/provider-worker-contract.js";
import { publicError, sanitizeWorkerError } from "./rpc.js";

export type ProviderWorkerRequestHandler = (
  request: WorkerRequestFor<WorkerMethod>
) => Promise<unknown>;

export interface ProviderWorkerServerOptions {
  socketPath: string;
  handler: ProviderWorkerRequestHandler;
  maxFrameBytes?: number;
  connectionTimeoutMs?: number;
  drainTimeoutMs?: number;
  production?: boolean;
  onDrainTimeout?(): void;
}

const defaultMaximumFrameBytes = 1_048_576;
const defaultConnectionTimeoutMs = 30_000;
const defaultDrainTimeoutMs = 30_000;
const ownerDirectoryMode = 0o700;
const ownerSocketMode = 0o600;
const rpcIdentifierPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;

export class ProviderWorkerServer {
  private readonly server: Server;
  private readonly sockets = new Set<Socket>();
  private readonly maxFrameBytes: number;
  private readonly connectionTimeoutMs: number;
  private readonly drainTimeoutMs: number;
  private readonly production: boolean;
  private readonly inFlightHandlers = new Set<Promise<void>>();
  private startedSocketIdentity: { dev: bigint; ino: bigint } | undefined;
  private leaseHandle: FileHandle | undefined;
  private leaseIdentity: { dev: bigint; ino: bigint } | undefined;
  private boundSocketPath: string | undefined;
  private started = false;
  private stopping: Promise<void> | undefined;
  private stoppingRequested = false;

  constructor(private readonly options: ProviderWorkerServerOptions) {
    assertSocketPath(options.socketPath);
    this.maxFrameBytes = options.maxFrameBytes ?? defaultMaximumFrameBytes;
    if (!Number.isInteger(this.maxFrameBytes) || this.maxFrameBytes < 256 || this.maxFrameBytes > 16_777_216) {
      throw new Error("Provider worker frame bound is invalid");
    }
    this.connectionTimeoutMs = options.connectionTimeoutMs ?? defaultConnectionTimeoutMs;
    if (
      !Number.isInteger(this.connectionTimeoutMs) ||
      this.connectionTimeoutMs < 10 ||
      this.connectionTimeoutMs > 300_000
    ) {
      throw new Error("Provider worker connection timeout is invalid");
    }
    this.production = options.production ?? false;
    this.drainTimeoutMs = options.drainTimeoutMs ?? defaultDrainTimeoutMs;
    if (
      !Number.isInteger(this.drainTimeoutMs) ||
      this.drainTimeoutMs < 10 ||
      this.drainTimeoutMs > 300_000
    ) {
      throw new Error("Provider worker drain timeout is invalid");
    }
    this.server = createServer({ allowHalfOpen: true }, (socket) => this.accept(socket));
  }

  async start(): Promise<void> {
    if (this.started) {
      return;
    }
    this.stoppingRequested = false;
    const parent = dirname(this.options.socketPath);
    await mkdir(parent, { recursive: true, mode: ownerDirectoryMode });
    await this.assertDirectorySafety(parent);
    await this.acquireLease();
    try {
      await this.prepareSocketPath();
      const boundSocketPath = join(
        dirname(this.options.socketPath),
        `.p${randomBytes(4).toString("hex")}`
      );
      this.boundSocketPath = boundSocketPath;
      await new Promise<void>((resolve, reject) => {
        const onError = (error: Error): void => {
          this.server.off("listening", onListening);
          reject(error);
        };
        const onListening = (): void => {
          this.server.off("error", onError);
          resolve();
        };
        this.server.once("error", onError);
        this.server.once("listening", onListening);
        this.server.listen(boundSocketPath);
      });
      await chmod(boundSocketPath, ownerSocketMode);
      const boundStat = await lstat(boundSocketPath, { bigint: true });
      if (!boundStat.isSocket() || Number(boundStat.mode & 0o777n) !== ownerSocketMode) {
        throw new Error("Provider worker socket is unsafe");
      }
      this.assertOwner(Number(boundStat.uid));
      await link(boundSocketPath, this.options.socketPath);
      const stat = await lstat(this.options.socketPath, { bigint: true });
      if (!stat.isSocket() || Number(stat.mode & 0o777n) !== ownerSocketMode) {
        throw new Error("Provider worker socket is unsafe");
      }
      this.assertOwner(Number(stat.uid));
      if (stat.dev !== boundStat.dev || stat.ino !== boundStat.ino) {
        throw new Error("Provider worker socket publication failed");
      }
      this.startedSocketIdentity = { dev: stat.dev, ino: stat.ino };
      await unlink(boundSocketPath);
      this.boundSocketPath = undefined;
      this.started = true;
    } catch (error) {
      await this.closeServer();
      await this.unlinkOwnedSocket();
      await this.unlinkBoundSocket();
      this.startedSocketIdentity = undefined;
      await this.releaseLease();
      throw error;
    }
  }

  async stop(): Promise<void> {
    if (this.stopping !== undefined) {
      return await this.stopping;
    }
    this.stopping = this.stopResources();
    try {
      await this.stopping;
    } finally {
      this.stopping = undefined;
    }
  }

  private async stopResources(): Promise<void> {
    this.stoppingRequested = true;
    const serverClosing = this.closeServer();
    const drained = await this.waitForHandlers();
    if (!drained) {
      this.options.onDrainTimeout?.();
    }
    for (const socket of this.sockets) {
      if (!drained || !socket.writableEnded) {
        socket.destroy();
      }
    }
    await serverClosing;
    await this.unlinkBoundSocket();
    this.sockets.clear();
    let cleanupError: unknown;
    try {
      await this.unlinkOwnedSocket();
    } catch (error) {
      cleanupError = error;
    }
    this.started = false;
    this.startedSocketIdentity = undefined;
    try {
      await this.releaseLease();
    } catch (error) {
      cleanupError ??= error;
    }
    if (!drained) {
      throw new Error("Provider worker handler drain timed out");
    }
    if (cleanupError !== undefined) {
      throw cleanupError;
    }
  }

  private accept(socket: Socket): void {
    this.sockets.add(socket);
    socket.setTimeout(this.connectionTimeoutMs);
    let buffered = Buffer.alloc(0);
    let completed = false;
    let handlingStarted = false;

    const finish = (response: WorkerResponse): void => {
      if (completed || socket.destroyed) {
        return;
      }
      completed = true;
      let serialized = `${JSON.stringify(response)}\n`;
      if (Buffer.byteLength(serialized, "utf8") > this.maxFrameBytes) {
        serialized = `${JSON.stringify({
          version: providerWorkerProtocolVersion,
          requestId: response.requestId,
          ok: false,
          error: publicError("PROVIDER_ERROR", false)
        })}\n`;
      }
      if (Buffer.byteLength(serialized, "utf8") > this.maxFrameBytes) {
        socket.destroy();
        return;
      }
      socket.end(serialized);
    };
    const failInvalid = (requestId = "invalid_request"): void => {
      finish({
        version: providerWorkerProtocolVersion,
        requestId,
        ok: false,
        error: publicError("INVALID_REQUEST", false)
      });
    };

    socket.on("data", (chunk: Buffer) => {
      if (completed || this.stoppingRequested) {
        socket.destroy();
        return;
      }
      if (handlingStarted) {
        socket.destroy();
        return;
      }
      buffered = Buffer.concat([buffered, chunk], buffered.length + chunk.length);
      const delimiterIndex = buffered.indexOf(0x0a);
      if (delimiterIndex < 0) {
        if (buffered.length > this.maxFrameBytes) {
          failInvalid(extractRequestId(buffered.subarray(0, this.maxFrameBytes)));
        }
        return;
      }
      const frameView = buffered.subarray(0, delimiterIndex);
      const trailing = buffered.subarray(delimiterIndex + 1);
      if (
        frameView.length === 0 ||
        frameView.length > this.maxFrameBytes ||
        trailing.length > 0 ||
        !isUtf8(frameView)
      ) {
        failInvalid(extractRequestId(frameView));
        return;
      }
      const frame = Buffer.from(frameView);
      handlingStarted = true;
      buffered.fill(0);
      buffered = Buffer.alloc(0);
      const handling = this.handleFrame(frame, finish).finally(() => frame.fill(0));
      this.inFlightHandlers.add(handling);
      void handling.then(
        () => this.inFlightHandlers.delete(handling),
        () => {
          this.inFlightHandlers.delete(handling);
          socket.destroy();
        }
      );
    });
    socket.once("timeout", () => socket.destroy());
    socket.once("error", () => socket.destroy());
    socket.once("close", () => {
      completed = true;
      buffered.fill(0);
      buffered = Buffer.alloc(0);
      this.sockets.delete(socket);
    });
  }

  private async handleFrame(
    frame: Buffer,
    finish: (response: WorkerResponse) => void
  ): Promise<void> {
    const requestId = extractRequestId(frame);
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(frame.toString("utf8")) as unknown;
    } catch {
      finish({
        version: providerWorkerProtocolVersion,
        requestId,
        ok: false,
        error: publicError("INVALID_REQUEST", false)
      });
      return;
    }

    let request: WorkerRequestFor<WorkerMethod>;
    try {
      request = parseWorkerRequest(parsedJson);
    } catch (error) {
      const methodNotSupported =
        error instanceof Error && error.message.includes("unknown worker method");
      finish({
        version: providerWorkerProtocolVersion,
        requestId,
        ok: false,
        error: publicError(
          methodNotSupported ? "METHOD_NOT_SUPPORTED" : "INVALID_REQUEST",
          false
        )
      });
      return;
    }

    let response: WorkerResponse;
    try {
      const result = await this.options.handler(request);
      response = {
        version: providerWorkerProtocolVersion,
        requestId: request.requestId,
        ok: true,
        result
      };
      response = parseWorkerResponse(response, {
        requestId: request.requestId,
        method: request.method
      });
    } catch (error) {
      response = {
        version: providerWorkerProtocolVersion,
        requestId: request.requestId,
        ok: false,
        error: sanitizeWorkerError(error)
      };
      response = parseWorkerResponse(response, {
        requestId: request.requestId,
        method: request.method
      });
    }
    finish(response);
  }

  private async assertDirectorySafety(path: string): Promise<void> {
    const stat = await lstat(path);
    if (!stat.isDirectory()) {
      throw new Error("Provider worker socket directory is unsafe");
    }
    this.assertOwner(stat.uid);
    const mode = stat.mode & 0o777;
    if (this.production && mode !== ownerDirectoryMode) {
      throw new Error("Provider worker socket directory is unsafe");
    }
    if (!this.production && mode !== ownerDirectoryMode) {
      await chmod(path, ownerDirectoryMode);
    }
  }

  private async prepareSocketPath(): Promise<void> {
    let stat;
    try {
      stat = await lstat(this.options.socketPath, { bigint: true });
    } catch (error) {
      if (isNodeError(error, "ENOENT")) {
        return;
      }
      throw new Error("Provider worker socket is unavailable");
    }
    if (!stat.isSocket()) {
      throw new Error("Provider worker socket is unsafe");
    }
    if (this.production) {
      throw new Error("Provider worker socket is unsafe or already exists");
    }
    if (await socketAcceptsConnections(this.options.socketPath)) {
      throw new Error("Provider worker socket is already in use");
    }
    const current = await lstat(this.options.socketPath, { bigint: true });
    if (!current.isSocket() || current.dev !== stat.dev || current.ino !== stat.ino) {
      throw new Error("Provider worker socket is unsafe");
    }
    await unlink(this.options.socketPath);
  }

  private async acquireLease(): Promise<void> {
    const leasePath = `${this.options.socketPath}.lock`;
    let handle: FileHandle | undefined;
    let openedIdentity: { dev: bigint; ino: bigint } | undefined;
    try {
      handle = await open(leasePath, "wx", ownerSocketMode);
      const stat = await handle.stat({ bigint: true });
      openedIdentity = { dev: stat.dev, ino: stat.ino };
      if (!stat.isFile() || Number(stat.mode & 0o777n) !== ownerSocketMode) {
        throw new Error("Provider worker socket lease is unsafe");
      }
      this.assertOwner(Number(stat.uid));
      await handle.writeFile(`${process.pid}\n`, "utf8");
      await handle.sync();
      this.leaseHandle = handle;
      this.leaseIdentity = openedIdentity;
    } catch (error) {
      await handle?.close().catch(() => undefined);
      if (openedIdentity !== undefined) {
        await this.unlinkPathWithIdentity(leasePath, openedIdentity).catch(() => undefined);
      }
      if (isNodeError(error, "EEXIST")) {
        throw new Error("Provider worker socket lease is already in use");
      }
      throw error;
    }
  }

  private async releaseLease(): Promise<void> {
    const handle = this.leaseHandle;
    const identity = this.leaseIdentity;
    this.leaseHandle = undefined;
    this.leaseIdentity = undefined;
    if (handle === undefined || identity === undefined) {
      return;
    }
    const leasePath = `${this.options.socketPath}.lock`;
    try {
      const stat = await lstat(leasePath, { bigint: true });
      if (!stat.isFile() || stat.dev !== identity.dev || stat.ino !== identity.ino) {
        throw new Error("Provider worker socket lease cleanup failed");
      }
      await unlink(leasePath);
    } catch (error) {
      if (!isNodeError(error, "ENOENT")) {
        throw error;
      }
    } finally {
      await handle.close();
    }
  }

  private async unlinkPathWithIdentity(
    path: string,
    identity: { dev: bigint; ino: bigint }
  ): Promise<void> {
    const stat = await lstat(path, { bigint: true });
    if (stat.dev !== identity.dev || stat.ino !== identity.ino) {
      throw new Error("Provider worker owned path changed before cleanup");
    }
    await unlink(path);
  }

  private async waitForHandlers(): Promise<boolean> {
    if (this.inFlightHandlers.size === 0) {
      return true;
    }
    let timer: NodeJS.Timeout | undefined;
    const timedOut = new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), this.drainTimeoutMs);
      timer.unref();
    });
    const drained = Promise.allSettled([...this.inFlightHandlers]).then(() => true as const);
    const result = await Promise.race([drained, timedOut]);
    if (timer !== undefined) {
      clearTimeout(timer);
    }
    return result;
  }

  private assertOwner(uid: number): void {
    if (!this.production) {
      return;
    }
    const currentUid = process.getuid?.();
    if (currentUid === undefined || uid !== currentUid) {
      throw new Error("Provider worker socket is unsafe");
    }
  }

  private async closeServer(): Promise<void> {
    if (!this.server.listening) {
      return;
    }
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  private async unlinkBoundSocket(): Promise<void> {
    const path = this.boundSocketPath;
    this.boundSocketPath = undefined;
    if (path === undefined) {
      return;
    }
    await unlink(path).catch((error: unknown) => {
      if (!isNodeError(error, "ENOENT")) {
        throw new Error("Provider worker private socket cleanup failed");
      }
    });
  }

  private async unlinkOwnedSocket(): Promise<void> {
    if (this.startedSocketIdentity === undefined) {
      return;
    }
    try {
      const stat = await lstat(this.options.socketPath, { bigint: true });
      if (
        stat.isSocket() &&
        stat.dev === this.startedSocketIdentity.dev &&
        stat.ino === this.startedSocketIdentity.ino
      ) {
        await unlink(this.options.socketPath);
      }
    } catch (error) {
      if (!isNodeError(error, "ENOENT")) {
        throw new Error("Provider worker socket cleanup failed");
      }
    }
  }
}

function extractRequestId(frame: Uint8Array): string {
  try {
    const value = JSON.parse(Buffer.from(frame).toString("utf8")) as unknown;
    if (isRecord(value) && typeof value.requestId === "string" && rpcIdentifierPattern.test(value.requestId)) {
      return value.requestId;
    }
  } catch {
    // Correlation is unavailable until a valid request ID has been parsed.
  }
  return "invalid_request";
}

async function socketAcceptsConnections(path: string): Promise<boolean> {
  return await new Promise<boolean>((resolve) => {
    const socket = createConnection({ path });
    const timer = setTimeout(() => {
      socket.destroy();
      resolve(false);
    }, 100);
    timer.unref();
    socket.once("connect", () => {
      clearTimeout(timer);
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => {
      clearTimeout(timer);
      socket.destroy();
      resolve(false);
    });
  });
}

function assertSocketPath(path: string): void {
  if (path.length === 0 || path.includes("\0") || path.includes("\n") || path.includes("\r")) {
    throw new Error("Provider worker socket path is invalid");
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isNodeError(error: unknown, code: string): boolean {
  return isRecord(error) && error.code === code;
}
