import { createHash, randomBytes } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  EncryptedDispatchJournal
} from "../../provider-worker/journal.js";

const dispatchRef = "dispatch_journal_contract";
const prepareId = "prep_journal_contract";
const payloadHash = "a".repeat(64);
const txId = "b".repeat(64);
let signedDigest: string;

describe("encrypted worker dispatch journal", () => {
  let dataDir: string;
  let key: Buffer;
  let signedTransaction: Buffer;

  beforeEach(async () => {
    dataDir = await mkdtemp(join(tmpdir(), "provider-worker-journal-"));
    key = randomBytes(32);
    signedTransaction = randomBytes(192);
    signedDigest = createHash("sha256").update(signedTransaction).digest("hex");
  });

  afterEach(async () => {
    await rm(dataDir, { recursive: true, force: true });
  });

  it("durably restores the exact encrypted signed record after restart", async () => {
    const journal = await openJournal(key);
    const prepared = await claimAndPersist(journal, signedTransaction);

    expect(prepared).toEqual({
      dispatchRef,
      prepareId,
      payloadHash,
      txId,
      signedDigest,
      state: "SIGNED"
    });

    const files = await readdir(dataDir);
    const recordFile = files.find((file) => file.endsWith(".json"));
    expect(recordFile).toBeDefined();
    const durableText = await readFile(join(dataDir, recordFile as string), "utf8");
    expect(durableText).not.toContain(signedTransaction.toString("hex"));
    expect(durableText).not.toContain(signedTransaction.toString("base64"));
    expect(durableText).not.toContain("signedTransaction");

    const restarted = await openJournal(key);
    const restored = await restarted.loadSigned({
      dispatchRef,
      prepareId,
      payloadHash,
      txId,
      signedDigest
    });
    expect(restored.signedTransaction.equals(signedTransaction)).toBe(true);
    expect(restored.record.state).toBe("SIGNED");
  });

  it("persists and restores a closed domain dispatch operation", async () => {
    const journal = await openJournal(key);
    const preparation = {
      ...createPreparationInput(),
      dispatchRef: "dispatch_journal_nft_transfer",
      prepareId: "prep_journal_nft_transfer",
      operation: "NFT_TRANSFER" as const
    };
    const claim = await journal.claimPreparation(preparation);
    expect(claim.outcome).toBe("CLAIMED");
    if (claim.outcome !== "CLAIMED") throw new Error("Expected domain journal claim");
    await journal.persistSigned({
      ...createSignedInput(signedTransaction),
      ...preparation
    }, claim.claimToken);

    await expect(journal.getPublic(preparation.dispatchRef)).resolves.toMatchObject({
      state: "SIGNED"
    });
    await expect(journal.claimPreparation(preparation)).resolves.toMatchObject({ outcome: "EXISTING" });
    await expect(
      journal.claimPreparation({ ...preparation, operation: "AWAKEN_SWAP" })
    ).rejects.toMatchObject({ code: "DISPATCH_INTEGRITY_ERROR" });
  });

  it("permanently binds a dispatchRef and refuses replacement bytes or identity", async () => {
    const journal = await openJournal(key);
    await claimAndPersist(journal, signedTransaction);

    await expect(journal.persistSigned(createSignedInput(randomBytes(192)), "invalid-claim-token")).rejects.toMatchObject({
      code: "DISPATCH_INTEGRITY_ERROR"
    });
    await expect(
      journal.loadSigned({
        dispatchRef,
        prepareId: "prep_other",
        payloadHash,
        txId,
        signedDigest
      })
    ).rejects.toMatchObject({
      code: "DISPATCH_INTEGRITY_ERROR"
    });
  });

  it("publishes one immutable winner across concurrent journal instances", async () => {
    const first = await openJournal(key);
    const second = await openJournal(key);
    const journals = [first, second] as const;
    const attempts = await Promise.allSettled([
      first.claimPreparation(createPreparationInput()),
      second.claimPreparation(createPreparationInput())
    ]);

    expect(attempts.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const rejected = attempts.find((result) => result.status === "rejected");
    expect(rejected).toMatchObject({
      status: "rejected",
      reason: { code: "DISPATCH_INTEGRITY_ERROR" }
    });

    const winnerIndex = attempts.findIndex((result) => result.status === "fulfilled");
    const winner = attempts[winnerIndex];
    if (winner?.status !== "fulfilled" || winner.value.outcome !== "CLAIMED") {
      throw new Error("Expected one durable preparation claim");
    }
    const winnerJournal = journals[winnerIndex];
    if (winnerJournal === undefined) {
      throw new Error("Expected a journal for the durable claim winner");
    }
    await winnerJournal.persistSigned(createSignedInput(signedTransaction), winner.value.claimToken);
    const restored = await winnerJournal.loadSigned({
      dispatchRef,
      prepareId,
      payloadHash,
      txId,
      signedDigest
    });
    expect(createHash("sha256").update(restored.signedTransaction).digest("hex")).toBe(
      signedDigest
    );
    restored.signedTransaction.fill(0);
  });

  it("fails closed for unknown, tampered, and wrong-key records", async () => {
    const journal = await openJournal(key);
    await expect(journal.getPublic("dispatch_unknown")).rejects.toMatchObject({
      code: "DISPATCH_NOT_FOUND"
    });

    await claimAndPersist(journal, signedTransaction);
    const recordFile = (await readdir(dataDir)).find((file) => file.endsWith(".json"));
    const recordPath = join(dataDir, recordFile as string);
    const parsed = JSON.parse(await readFile(recordPath, "utf8")) as {
      encryptedSignedTransaction: { ciphertext: string };
    };
    parsed.encryptedSignedTransaction.ciphertext = Buffer.from(randomBytes(48)).toString("base64");
    await writeFile(recordPath, `${JSON.stringify(parsed)}\n`, { mode: 0o600 });

    await expect(journal.getPublic(dispatchRef)).rejects.toMatchObject({
      code: "DISPATCH_INTEGRITY_ERROR"
    });

    const freshDir = await mkdtemp(join(tmpdir(), "provider-worker-wrong-key-"));
    try {
      const first = await EncryptedDispatchJournal.open({ dataDir: freshDir, key });
      await claimAndPersist(first, signedTransaction);
      await expect(
        EncryptedDispatchJournal.open({ dataDir: freshDir, key: randomBytes(32) })
      ).rejects.toMatchObject({
        code: "DISPATCH_INTEGRITY_ERROR"
      });
    } finally {
      await rm(freshDir, { recursive: true, force: true });
    }
  });

  it("enforces owner-only data and journal permissions in production", async () => {
    await chmod(dataDir, 0o755);
    await expect(
      EncryptedDispatchJournal.open({ dataDir, key, production: true })
    ).rejects.toMatchObject({ code: "JOURNAL_UNAVAILABLE" });

    await chmod(dataDir, 0o700);
    const journal = await EncryptedDispatchJournal.open({ dataDir, key, production: true });
    await claimAndPersist(journal, signedTransaction);
    const recordFile = (await readdir(dataDir)).find((file) => file.endsWith(".json"));
    await chmod(join(dataDir, recordFile as string), 0o644);

    await expect(
      EncryptedDispatchJournal.open({ dataDir, key, production: true })
    ).rejects.toMatchObject({
      code: "JOURNAL_UNAVAILABLE"
    });
  });

  it("refuses readiness when an existing record is corrupt or the record path is not a regular file", async () => {
    const journal = await openJournal(key);
    await claimAndPersist(journal, signedTransaction);
    const recordFile = (await readdir(dataDir)).find((file) => file.endsWith(".json"));
    const recordPath = join(dataDir, recordFile as string);

    await writeFile(recordPath, "{corrupt-json}\n", { mode: 0o600 });
    await expect(
      EncryptedDispatchJournal.open({ dataDir, key, production: true })
    ).rejects.toMatchObject({ code: "DISPATCH_INTEGRITY_ERROR" });

    await rm(recordPath, { force: true });
    await mkdir(recordPath, { mode: 0o700 });
    await expect(
      EncryptedDispatchJournal.open({ dataDir, key, production: true })
    ).rejects.toMatchObject({ code: "JOURNAL_UNAVAILABLE" });
  });

  it("leaves a durable pre-sign marker that fails closed after restart", async () => {
    const journal = await openJournal(key);
    await expect(journal.claimPreparation(createPreparationInput())).resolves.toMatchObject({
      outcome: "CLAIMED"
    });

    const restarted = await openJournal(key);
    await expect(restarted.getPublic(dispatchRef)).rejects.toMatchObject({
      code: "DISPATCH_INTEGRITY_ERROR"
    });
    await expect(restarted.claimPreparation(createPreparationInput())).rejects.toMatchObject({
      code: "DISPATCH_INTEGRITY_ERROR"
    });
  });

  it("seals before key zeroing so a late signer cannot write with a cleared key", async () => {
    const journal = await openJournal(key);
    await journal.claimPreparation(createPreparationInput());
    await journal.close();

    await expect(
      journal.persistSigned(createSignedInput(signedTransaction), "late-claim-token")
    ).rejects.toMatchObject({
      code: "JOURNAL_UNAVAILABLE"
    });
    const restarted = await openJournal(key);
    await expect(restarted.getPublic(dispatchRef)).rejects.toMatchObject({
      code: "DISPATCH_INTEGRITY_ERROR"
    });
  });

  function openJournal(nextKey: Buffer): Promise<EncryptedDispatchJournal> {
    return EncryptedDispatchJournal.open({ dataDir, key: nextKey });
  }
});

function createSignedInput(signedTransaction: Buffer) {
  return {
    dispatchRef,
    prepareId,
    payloadHash,
    walletRef: "wallet_journal_contract",
    operation: "TRANSFER" as const,
    chainId: "AELF" as const,
    txId,
    signedDigest,
    signedTransaction,
    createdAt: new Date("2030-01-01T00:00:00.000Z")
  };
}

function createPreparationInput() {
  return {
    dispatchRef,
    prepareId,
    payloadHash,
    walletRef: "wallet_journal_contract",
    operation: "TRANSFER" as const,
    chainId: "AELF" as const,
    createdAt: new Date("2030-01-01T00:00:00.000Z")
  };
}

async function claimAndPersist(journal: EncryptedDispatchJournal, bytes: Buffer) {
  const claim = await journal.claimPreparation(createPreparationInput());
  if (claim.outcome !== "CLAIMED") {
    return claim.prepared;
  }
  return await journal.persistSigned(createSignedInput(bytes), claim.claimToken);
}
