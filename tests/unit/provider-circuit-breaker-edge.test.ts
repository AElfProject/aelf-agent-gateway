import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ProviderCircuitBreaker,
  ProviderCircuitDisposedError,
  ProviderCircuitOpenError,
  providerCircuitKey
} from "../../src/adapters/provider-circuit-breaker.js";

afterEach(() => {
  vi.useRealTimers();
});

describe("ProviderCircuitBreaker edge contract", () => {
  it("validates positive configuration and builds stable capability keys", () => {
    expect(providerCircuitKey("aelfscan", "transaction", "AELF")).toBe(
      "aelfscan:transaction:AELF"
    );
    for (const options of [
      { timeoutMs: 0 },
      { timeoutMs: 1.5 },
      { timeoutMs: 10, failureThreshold: 0 },
      { timeoutMs: 10, openDurationMs: -1 }
    ]) {
      expect(() => new ProviderCircuitBreaker(options)).toThrow(/positive integer/u);
    }
  });

  it("allows one half-open probe and rejects a concurrent probe", async () => {
    let now = 0;
    const breaker = new ProviderCircuitBreaker({
      timeoutMs: 100,
      failureThreshold: 1,
      openDurationMs: 50,
      now: () => now
    });
    await expect(breaker.execute("provider:key", async () => Promise.reject(new Error("down")))).rejects.toThrow(
      "down"
    );
    now = 50;
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const probe = breaker.execute("provider:key", async () => {
      await gate;
      return "recovered";
    });
    await expect(breaker.execute("provider:key", async () => "second")).rejects.toBeInstanceOf(
      ProviderCircuitOpenError
    );

    release?.();
    await expect(probe).resolves.toBe("recovered");
    expect(breaker.getState("provider:key")).toBe("CLOSED");
  });

  it("reopens after a failed half-open probe", async () => {
    let now = 0;
    const breaker = new ProviderCircuitBreaker({
      timeoutMs: 100,
      failureThreshold: 1,
      openDurationMs: 50,
      now: () => now
    });
    const fail = async () => Promise.reject(new Error("provider down"));
    await expect(breaker.execute("provider:key", fail)).rejects.toThrow("provider down");
    expect(breaker.getState("missing:key")).toBe("CLOSED");
    now = 50;
    expect(breaker.getState("provider:key")).toBe("HALF_OPEN");
    await expect(breaker.execute("provider:key", fail)).rejects.toThrow("provider down");
    expect(breaker.getState("provider:key")).toBe("OPEN");
  });

  it("cancels active calls on dispose and rejects all later execution", async () => {
    vi.useFakeTimers();
    const breaker = new ProviderCircuitBreaker({ timeoutMs: 10_000 });
    const active = breaker.execute("provider:key", async () => await new Promise<never>(() => undefined));
    await vi.advanceTimersByTimeAsync(0);

    breaker.dispose();
    breaker.dispose();
    await expect(active).rejects.toBeInstanceOf(ProviderCircuitDisposedError);
    await expect(breaker.execute("provider:key", async () => "late")).rejects.toBeInstanceOf(
      ProviderCircuitDisposedError
    );
    expect(breaker.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});
