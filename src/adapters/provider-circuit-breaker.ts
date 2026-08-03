export type ProviderCircuitState = "CLOSED" | "OPEN" | "HALF_OPEN";

export interface ProviderCircuitBreakerOptions {
  timeoutMs: number;
  failureThreshold?: number;
  openDurationMs?: number;
  now?: () => number;
}

interface CircuitEntry {
  state: ProviderCircuitState;
  failures: number;
  openUntil: number;
  probeInFlight: boolean;
}

interface ActiveCall {
  cancel: () => void;
}

export class ProviderTimeoutError extends Error {
  constructor(readonly timeoutMs: number) {
    super(`Provider call exceeded ${timeoutMs}ms timeout`);
    this.name = "ProviderTimeoutError";
  }
}

export class ProviderCircuitOpenError extends Error {
  constructor(readonly circuitKey: string) {
    super("Provider circuit is open");
    this.name = "ProviderCircuitOpenError";
  }
}

export class ProviderCircuitDisposedError extends Error {
  constructor() {
    super("Provider circuit breaker is disposed");
    this.name = "ProviderCircuitDisposedError";
  }
}

export class ProviderCircuitBreaker {
  private readonly timeoutMs: number;
  private readonly failureThreshold: number;
  private readonly openDurationMs: number;
  private readonly now: () => number;
  private readonly circuits = new Map<string, CircuitEntry>();
  private readonly activeCalls = new Set<ActiveCall>();
  private disposed = false;

  constructor(options: ProviderCircuitBreakerOptions) {
    this.timeoutMs = requirePositiveInteger(options.timeoutMs, "timeoutMs");
    this.failureThreshold = requirePositiveInteger(options.failureThreshold ?? 3, "failureThreshold");
    this.openDurationMs = requirePositiveInteger(options.openDurationMs ?? 30_000, "openDurationMs");
    this.now = options.now ?? Date.now;
  }

  get size(): number {
    return this.circuits.size;
  }

  getState(circuitKey: string): ProviderCircuitState {
    const entry = this.circuits.get(circuitKey);
    if (entry === undefined) {
      return "CLOSED";
    }
    if (entry.state === "OPEN" && this.now() >= entry.openUntil) {
      return "HALF_OPEN";
    }
    return entry.state;
  }

  async execute<T>(circuitKey: string, operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (this.disposed) {
      throw new ProviderCircuitDisposedError();
    }
    const entry = this.getOrCreateEntry(circuitKey);
    this.beginCall(circuitKey, entry);

    try {
      const result = await this.runWithTimeout(operation);
      this.recordSuccess(entry);
      return result;
    } catch (error) {
      this.recordFailure(entry);
      throw error;
    } finally {
      if (entry.state !== "HALF_OPEN") {
        entry.probeInFlight = false;
      }
    }
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    for (const activeCall of [...this.activeCalls]) {
      activeCall.cancel();
    }
    this.activeCalls.clear();
    this.circuits.clear();
  }

  private getOrCreateEntry(circuitKey: string): CircuitEntry {
    const existing = this.circuits.get(circuitKey);
    if (existing !== undefined) {
      return existing;
    }
    const created: CircuitEntry = {
      state: "CLOSED",
      failures: 0,
      openUntil: 0,
      probeInFlight: false
    };
    this.circuits.set(circuitKey, created);
    return created;
  }

  private beginCall(circuitKey: string, entry: CircuitEntry): void {
    if (entry.state === "OPEN") {
      if (this.now() < entry.openUntil) {
        throw new ProviderCircuitOpenError(circuitKey);
      }
      entry.state = "HALF_OPEN";
    }
    if (entry.state === "HALF_OPEN") {
      if (entry.probeInFlight) {
        throw new ProviderCircuitOpenError(circuitKey);
      }
      entry.probeInFlight = true;
    }
  }

  private recordSuccess(entry: CircuitEntry): void {
    entry.state = "CLOSED";
    entry.failures = 0;
    entry.openUntil = 0;
    entry.probeInFlight = false;
  }

  private recordFailure(entry: CircuitEntry): void {
    entry.failures += 1;
    if (entry.state === "HALF_OPEN" || entry.failures >= this.failureThreshold) {
      entry.state = "OPEN";
      entry.openUntil = this.now() + this.openDurationMs;
    }
    entry.probeInFlight = false;
  }

  private async runWithTimeout<T>(operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const controller = new AbortController();

    return await new Promise<T>((resolve, reject) => {
      let settled = false;
      const finish = (callback: () => void) => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        this.activeCalls.delete(activeCall);
        callback();
      };
      const timer = setTimeout(() => {
        controller.abort();
        finish(() => reject(new ProviderTimeoutError(this.timeoutMs)));
      }, this.timeoutMs);
      const activeCall: ActiveCall = {
        cancel: () => {
          controller.abort();
          finish(() => reject(new ProviderCircuitDisposedError()));
        }
      };
      this.activeCalls.add(activeCall);

      Promise.resolve()
        .then(async () => await operation(controller.signal))
        .then(
          (value) => finish(() => resolve(value)),
          (error: unknown) => finish(() => reject(error))
        );
    });
  }
}

export function providerCircuitKey(provider: string, capability: string, chainId: string): string {
  return `${provider}:${capability}:${chainId}`;
}

function requirePositiveInteger(value: number, name: string): number {
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
  return value;
}
