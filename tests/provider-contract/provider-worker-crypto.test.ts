import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  buffersEqual,
  decryptSignedBytes,
  encryptSignedBytes,
  resolveJournalKey
} from "../../provider-worker/crypto.js";

describe("provider worker crypto boundary", () => {
  it("loads exact hex and canonical base64 keys from an environment indirection", () => {
    const hex = "ab".repeat(32);
    expect(resolveJournalKey("env:WORKER_KEY", { WORKER_KEY: ` ${hex} ` })).toEqual(Buffer.from(hex, "hex"));
    const bytes = randomBytes(32);
    expect(resolveJournalKey("env:WORKER_KEY", { WORKER_KEY: bytes.toString("base64") })).toEqual(bytes);
  });

  it.each([
    ["literal-key", {}],
    ["env:missing", {}],
    ["env:WORKER_KEY", { WORKER_KEY: "" }],
    ["env:WORKER_KEY", { WORKER_KEY: "not canonical base64!" }],
    ["env:WORKER_KEY", { WORKER_KEY: Buffer.alloc(31).toString("base64") }]
  ])("rejects invalid key source %s", (source, environment) => {
    expect(() => resolveJournalKey(source, environment)).toThrow(/Worker/u);
  });

  it("encrypts authenticated bytes and rejects wrong identity, keys, and malformed envelopes", () => {
    const key = randomBytes(32);
    const plaintext = Buffer.from("signed transaction bytes");
    const aad = Buffer.from("dispatch:one");
    const encrypted = encryptSignedBytes(plaintext, key, aad);

    expect(decryptSignedBytes(encrypted, key, aad)).toEqual(plaintext);
    expect(() => decryptSignedBytes(encrypted, key, Buffer.from("dispatch:two"))).toThrow(
      "Worker encrypted record is invalid"
    );
    expect(() => decryptSignedBytes(encrypted, randomBytes(32), aad)).toThrow(
      "Worker encrypted record is invalid"
    );
    expect(() => decryptSignedBytes({ ...encrypted, version: 2 as never }, key, aad)).toThrow();
    expect(() => decryptSignedBytes({ ...encrypted, nonce: "not-base64!" }, key, aad)).toThrow();
    expect(() => decryptSignedBytes({ ...encrypted, authTag: Buffer.alloc(15).toString("base64") }, key, aad)).toThrow();
    expect(() => decryptSignedBytes({ ...encrypted, ciphertext: "YQ===" }, key, aad)).toThrow();
    expect(() => encryptSignedBytes(Buffer.alloc(0), key, aad)).toThrow();
    expect(() => encryptSignedBytes(plaintext, Buffer.alloc(31), aad)).toThrow("exactly 32 bytes");
    expect(() => decryptSignedBytes(encrypted, Buffer.alloc(33), aad)).toThrow("exactly 32 bytes");
  });

  it("compares buffers without reading mismatched lengths", () => {
    expect(buffersEqual(Buffer.from("same"), Buffer.from("same"))).toBe(true);
    expect(buffersEqual(Buffer.from("same"), Buffer.from("diff"))).toBe(false);
    expect(buffersEqual(Buffer.from("short"), Buffer.from("longer"))).toBe(false);
  });
});
