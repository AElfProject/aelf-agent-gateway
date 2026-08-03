import { isUtf8 } from "node:buffer";
import { createConnection, type Socket } from "node:net";
import {
  parseWorkerRequest,
  parseWorkerResponse,
  type ProviderWorkerRpc,
  type WorkerMethod,
  type WorkerRequestFor,
  type WorkerResponseFor
} from "./provider-worker-contract.js";

export const providerWorkerDefaultMaximumFrameBytes = 1_048_576 as const;

export interface ProviderWorkerTransport {
  exchange(frame: string, timeoutMs?: number): Promise<string>;
}

export interface UnixSocketProviderWorkerTransportOptions {
  socketPath: string;
  requestTimeoutMs: number;
  maxFrameBytes?: number;
}

export class ProviderWorkerClient implements ProviderWorkerRpc {
  constructor(
    private readonly transport: ProviderWorkerTransport,
    private readonly maxFrameBytes: number = providerWorkerDefaultMaximumFrameBytes
  ) {
    assertFrameBound(maxFrameBytes);
  }

  async request<M extends WorkerMethod>(
    request: WorkerRequestFor<M>
  ): Promise<WorkerResponseFor<M>> {
    return await this.requestWithin(request);
  }

  async requestWithin<M extends WorkerMethod>(
    request: WorkerRequestFor<M>,
    timeoutMs?: number
  ): Promise<WorkerResponseFor<M>> {
    const parsedRequest = parseWorkerRequest(request);
    const requestFrame = JSON.stringify(parsedRequest);
    assertFrame(requestFrame, this.maxFrameBytes, "request");

    const responseFrame = await this.transport.exchange(requestFrame, timeoutMs);
    assertFrame(responseFrame, this.maxFrameBytes, "response");
    const responseValue = parseResponseJson(responseFrame);

    return parseWorkerResponse(responseValue, {
      requestId: parsedRequest.requestId,
      method: parsedRequest.method as M
    });
  }
}

export class UnixSocketProviderWorkerTransport implements ProviderWorkerTransport {
  private readonly socketPath: string;
  private readonly requestTimeoutMs: number;
  private readonly maxFrameBytes: number;

  constructor(options: UnixSocketProviderWorkerTransportOptions) {
    if (
      options.socketPath.length === 0 ||
      options.socketPath.includes("\0") ||
      options.socketPath.includes("\n") ||
      options.socketPath.includes("\r")
    ) {
      throw new Error("Invalid provider worker transport: socket path is invalid");
    }
    if (!Number.isInteger(options.requestTimeoutMs) || options.requestTimeoutMs <= 0) {
      throw new Error("Invalid provider worker transport: request timeout must be a positive integer");
    }

    const maxFrameBytes = options.maxFrameBytes ?? providerWorkerDefaultMaximumFrameBytes;
    assertFrameBound(maxFrameBytes);
    this.socketPath = options.socketPath;
    this.requestTimeoutMs = options.requestTimeoutMs;
    this.maxFrameBytes = maxFrameBytes;
  }

  async exchange(frame: string, timeoutMs = this.requestTimeoutMs): Promise<string> {
    assertFrame(frame, this.maxFrameBytes, "request");
    if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) {
      throw new Error("Invalid provider worker transport: request timeout must be a positive integer");
    }

    return await new Promise<string>((resolve, reject) => {
      let socket: Socket;
      try {
        socket = createConnection({ path: this.socketPath });
      } catch {
        reject(new Error("Provider worker transport is unavailable"));
        return;
      }

      let settled = false;
      let deadlineTimer: NodeJS.Timeout | undefined;
      let responseBytes = 0;
      const responseChunks: Buffer[] = [];

      const fail = (message: string): void => {
        if (settled) {
          return;
        }
        settled = true;
        if (deadlineTimer !== undefined) {
          clearTimeout(deadlineTimer);
        }
        socket.destroy();
        reject(new Error(message));
      };

      const succeed = (responseFrame: string): void => {
        if (settled) {
          return;
        }
        settled = true;
        if (deadlineTimer !== undefined) {
          clearTimeout(deadlineTimer);
        }
        socket.destroy();
        resolve(responseFrame);
      };

      deadlineTimer = setTimeout(() => {
        fail("Provider worker request timed out");
      }, timeoutMs);
      deadlineTimer.unref();
      socket.once("connect", () => {
        socket.write(`${frame}\n`, "utf8", (error) => {
          if (error != null) {
            fail("Provider worker transport is unavailable");
          }
        });
      });
      socket.on("data", (chunk: Buffer) => {
        const delimiterIndex = chunk.indexOf(0x0a);
        if (delimiterIndex < 0) {
          responseBytes += chunk.length;
          if (responseBytes > this.maxFrameBytes) {
            fail("Provider worker response exceeds the frame size limit");
            return;
          }
          responseChunks.push(chunk);
          return;
        }

        const frameChunk = chunk.subarray(0, delimiterIndex);
        const trailingBytes = chunk.subarray(delimiterIndex + 1);
        responseBytes += frameChunk.length;
        if (responseBytes > this.maxFrameBytes) {
          fail("Provider worker response exceeds the frame size limit");
          return;
        }
        if (trailingBytes.length > 0) {
          fail("Provider worker response contains more than one frame");
          return;
        }
        if (responseBytes === 0) {
          fail("Provider worker response frame is empty");
          return;
        }

        responseChunks.push(frameChunk);
        const responseBuffer = Buffer.concat(responseChunks, responseBytes);
        if (!isUtf8(responseBuffer)) {
          fail("Provider worker response is not valid UTF-8");
          return;
        }
        succeed(responseBuffer.toString("utf8"));
      });
      socket.once("error", () => {
        fail("Provider worker transport is unavailable");
      });
      socket.once("end", () => {
        fail("Provider worker response ended before a newline delimiter");
      });
      socket.once("close", () => {
        fail("Provider worker response ended before a newline delimiter");
      });
    });
  }
}

function assertFrame(frame: unknown, maximumBytes: number, direction: "request" | "response"): asserts frame is string {
  if (typeof frame !== "string" || frame.length === 0 || frame.includes("\n") || frame.includes("\r")) {
    throw new Error(`Invalid provider worker ${direction}: expected one newline-free JSON frame`);
  }
  if (Buffer.byteLength(frame, "utf8") > maximumBytes) {
    throw new Error(`Invalid provider worker ${direction}: frame exceeds the size limit`);
  }
}

function assertFrameBound(value: number): void {
  if (!Number.isInteger(value) || value <= 0 || value > 16_777_216) {
    throw new Error("Invalid provider worker transport: frame bound is outside the supported range");
  }
}

function parseResponseJson(frame: string): unknown {
  try {
    return JSON.parse(frame) as unknown;
  } catch {
    throw new Error("Invalid provider worker response: expected valid JSON");
  }
}
