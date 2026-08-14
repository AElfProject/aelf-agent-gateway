import { createHash, randomBytes } from "node:crypto";
import { chmod, link, lstat, mkdir, open, readFile, readdir, rename, unlink } from "node:fs/promises";
import { basename, join } from "node:path";
import type {
  PreparedDispatchResult,
  RecoveredDispatchResult,
  WorkerChainId,
  WorkerDispatchOperation
} from "../src/adapters/provider-worker-contract.js";
import { workerDispatchOperationValues } from "../src/adapters/provider-worker-contract.js";
import {
  buffersEqual,
  decryptSignedBytes,
  encryptSignedBytes,
  type EncryptedSignedTransaction,
  WorkerCryptoError
} from "./crypto.js";

export type WorkerJournalErrorCode =
  | "DISPATCH_NOT_FOUND"
  | "DISPATCH_INTEGRITY_ERROR"
  | "JOURNAL_UNAVAILABLE";

export class WorkerJournalError extends Error {
  readonly retriable: boolean;

  constructor(
    readonly code: WorkerJournalErrorCode,
    message: string,
    retriable = false
  ) {
    super(message);
    this.name = "WorkerJournalError";
    this.retriable = retriable;
  }
}

export interface PersistSignedDispatchInput {
  dispatchRef: string;
  prepareId: string;
  payloadHash: string;
  walletRef: string;
  operation: WorkerDispatchOperation;
  chainId: WorkerChainId;
  txId: string;
  signedDigest: string;
  signedTransaction: Uint8Array;
  createdAt: Date;
}

export interface DispatchIdentityExpectation {
  dispatchRef: string;
  prepareId: string;
  payloadHash: string;
  txId: string;
  signedDigest: string;
}

export interface DispatchPreparationExpectation {
  dispatchRef: string;
  prepareId: string;
  payloadHash: string;
  walletRef: string;
  operation: WorkerDispatchOperation;
  chainId: WorkerChainId;
}

export interface ClaimDispatchPreparationInput extends DispatchPreparationExpectation {
  createdAt: Date;
}

export type DispatchPreparationClaim =
  | { outcome: "CLAIMED"; claimToken: string }
  | { outcome: "EXISTING"; prepared: PreparedDispatchResult };

interface WorkerDispatchPreparingRecord {
  version: 1;
  dispatchRef: string;
  prepareId: string;
  payloadHash: string;
  walletRef: string;
  operation: WorkerDispatchOperation;
  chainId: WorkerChainId;
  claimTokenHash: string;
  state: "PREPARING";
  createdAt: string;
}

export interface WorkerDispatchJournalRecord {
  version: 1;
  dispatchRef: string;
  prepareId: string;
  payloadHash: string;
  walletRef: string;
  operation: WorkerDispatchOperation;
  chainId: WorkerChainId;
  txId: string;
  signedDigest: string;
  encryptedSignedTransaction: EncryptedSignedTransaction;
  state: "SIGNED" | "SUBMITTED";
  createdAt: string;
  submittedAt?: string;
}

type WorkerDispatchRecord = WorkerDispatchPreparingRecord | WorkerDispatchJournalRecord;

export interface LoadedSignedDispatch {
  record: WorkerDispatchJournalRecord;
  signedTransaction: Buffer;
}

export interface WorkerProvisionPublicResult {
  provisioningId: string;
  walletType: "EOA";
  status: "ACTIVE";
  providerRef: string;
  baseAddress: string;
  aelfAddress: string;
  tdvvAddress: string;
  expiresAt: string;
}

export interface ClaimWalletProvisionInput {
  provisioningId: string;
  identityHash: string;
  createdAt: Date;
}

export type WalletProvisionClaim =
  | { outcome: "CLAIMED"; claimToken: string; createdAt: string }
  | { outcome: "EXISTING"; provision: WorkerProvisionPublicResult }
  | { outcome: "IN_PROGRESS"; identityHash: string; createdAt: string };

export type WalletProvisionSnapshot =
  | {
      state: "PREPARING";
      provisioningId: string;
      identityHash: string;
      createdAt: string;
    }
  | { state: "ACTIVE"; provision: WorkerProvisionPublicResult };

interface WorkerProvisionPreparingRecord {
  version: 1;
  provisioningId: string;
  identityHash: string;
  claimTokenHash: string;
  state: "PREPARING";
  createdAt: string;
}

interface WorkerProvisionActiveRecord {
  version: 1;
  provisioningId: string;
  identityHash: string;
  state: "ACTIVE";
  createdAt: string;
  result: WorkerProvisionPublicResult;
}

type WorkerProvisionRecord = WorkerProvisionPreparingRecord | WorkerProvisionActiveRecord;

export interface EncryptedDispatchJournalOptions {
  dataDir: string;
  key: Uint8Array;
  production?: boolean;
}

const identifierPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
const digestPattern = /^[a-f0-9]{64}$/iu;
const claimTokenPattern = /^[a-f0-9]{64}$/u;
const ownerDirectoryMode = 0o700;
const ownerFileMode = 0o600;
const maximumRecordBytes = 16_777_216;
const journalRecordNamePattern = /^(?:provision-)?[a-f0-9]{64}\.json$/u;

export class EncryptedDispatchJournal {
  private readonly key: Buffer;
  private readonly production: boolean;
  private activeOperations = 0;
  private closing = false;
  private closePromise: Promise<void> | undefined;
  private readonly idleWaiters = new Set<() => void>();

  private constructor(
    private readonly dataDir: string,
    key: Uint8Array,
    production: boolean
  ) {
    this.key = Buffer.from(key);
    this.production = production;
  }

  static async open(options: EncryptedDispatchJournalOptions): Promise<EncryptedDispatchJournal> {
    if (options.key.byteLength !== 32) {
      throw journalUnavailable();
    }
    const journal = new EncryptedDispatchJournal(
      options.dataDir,
      options.key,
      options.production ?? false
    );
    await journal.initialize();
    return journal;
  }

  async close(): Promise<void> {
    if (this.closePromise !== undefined) {
      return await this.closePromise;
    }
    this.closing = true;
    this.closePromise = (async () => {
      if (this.activeOperations > 0) {
        await new Promise<void>((resolve) => this.idleWaiters.add(resolve));
      }
      this.key.fill(0);
    })();
    return await this.closePromise;
  }

  seal(): void {
    this.closing = true;
  }

  async claimPreparation(input: ClaimDispatchPreparationInput): Promise<DispatchPreparationClaim> {
    return await this.withOperation(async () => {
      validatePreparationInput(input);
      const existing = await this.readDispatchRecordIfPresent(input.dispatchRef);
      if (existing !== undefined) {
        return this.resolveExistingPreparation(existing, input);
      }

      const claimToken = randomBytes(32).toString("hex");
      const record: WorkerDispatchPreparingRecord = {
        version: 1,
        dispatchRef: input.dispatchRef,
        prepareId: input.prepareId,
        payloadHash: input.payloadHash.toLowerCase(),
        walletRef: input.walletRef,
        operation: input.operation,
        chainId: input.chainId,
        claimTokenHash: sha256(claimToken),
        state: "PREPARING",
        createdAt: input.createdAt.toISOString()
      };
      try {
        await this.writeRecord(this.dispatchRecordPath(input.dispatchRef), record, false);
      } catch (error) {
        if (!(error instanceof WorkerJournalError) || error.code !== "DISPATCH_INTEGRITY_ERROR") {
          throw error;
        }
        const winner = await this.readDispatchRecordIfPresent(input.dispatchRef);
        if (winner !== undefined && isSignedRecord(winner) && matchesPreparation(winner, input)) {
          this.verifySignedRecord(winner);
          return { outcome: "EXISTING", prepared: toPublicRecord(winner) };
        }
        throw integrityError();
      }
      return { outcome: "CLAIMED", claimToken };
    });
  }

  async findPreparation(
    input: ClaimDispatchPreparationInput
  ): Promise<PreparedDispatchResult | undefined> {
    return await this.withOperation(async () => {
      validatePreparationInput(input);
      const existing = await this.readDispatchRecordIfPresent(input.dispatchRef);
      if (existing === undefined) {
        return undefined;
      }
      const resolved = this.resolveExistingPreparation(existing, input);
      return resolved.outcome === "EXISTING" ? resolved.prepared : undefined;
    });
  }

  async persistSigned(
    input: PersistSignedDispatchInput,
    claimToken: string
  ): Promise<PreparedDispatchResult> {
    return await this.withOperation(async () => {
      validatePersistInput(input);
      if (!claimTokenPattern.test(claimToken)) {
        throw integrityError();
      }
      const existing = await this.requireDispatchRecord(input.dispatchRef);
      if (isSignedRecord(existing)) {
        const existingBytes = this.decrypt(existing);
        const sameIdentity = matchesSignedInput(existing, input);
        const sameBytes = buffersEqual(existingBytes, input.signedTransaction);
        existingBytes.fill(0);
        if (!sameIdentity || !sameBytes) {
          throw integrityError();
        }
        return toPublicRecord(existing);
      }
      if (
        !matchesPreparation(existing, input) ||
        !buffersEqual(Buffer.from(existing.claimTokenHash), Buffer.from(sha256(claimToken)))
      ) {
        throw integrityError();
      }

      const recordBase = {
        version: 1 as const,
        dispatchRef: input.dispatchRef,
        prepareId: input.prepareId,
        payloadHash: input.payloadHash.toLowerCase(),
        walletRef: input.walletRef,
        operation: input.operation,
        chainId: input.chainId,
        txId: input.txId.toLowerCase(),
        signedDigest: input.signedDigest.toLowerCase(),
        state: "SIGNED" as const,
        createdAt: input.createdAt.toISOString()
      };
      const record: WorkerDispatchJournalRecord = {
        ...recordBase,
        encryptedSignedTransaction: encryptSignedBytes(
          input.signedTransaction,
          this.key,
          authenticatedData(recordBase)
        )
      };
      await this.writeRecord(this.dispatchRecordPath(input.dispatchRef), record, true);
      return toPublicRecord(record);
    });
  }

  async getPublic(dispatchRef: string): Promise<RecoveredDispatchResult> {
    return await this.withOperation(async () => {
      const record = await this.requireSignedRecord(dispatchRef);
      this.verifySignedRecord(record);
      return toRecoveredPublicRecord(record);
    });
  }

  async loadSigned(expectation: DispatchIdentityExpectation): Promise<LoadedSignedDispatch> {
    return await this.withOperation(async () => {
      validateExpectation(expectation);
      const record = await this.requireSignedRecord(expectation.dispatchRef);
      if (!matchesExpectation(record, expectation)) {
        throw integrityError();
      }
      return { record, signedTransaction: this.decrypt(record) };
    });
  }

  async markSubmitted(
    expectation: DispatchIdentityExpectation,
    submittedAt: Date
  ): Promise<PreparedDispatchResult> {
    return await this.withOperation(async () => {
      validateExpectation(expectation);
      validateDate(submittedAt);
      const record = await this.requireSignedRecord(expectation.dispatchRef);
      if (!matchesExpectation(record, expectation)) {
        throw integrityError();
      }
      const signedTransaction = this.decrypt(record);
      try {
        if (record.state === "SUBMITTED") {
          return toPublicRecord(record);
        }
        const submittedBase = {
          version: record.version,
          dispatchRef: record.dispatchRef,
          prepareId: record.prepareId,
          payloadHash: record.payloadHash,
          walletRef: record.walletRef,
          operation: record.operation,
          chainId: record.chainId,
          txId: record.txId,
          signedDigest: record.signedDigest,
          state: "SUBMITTED" as const,
          createdAt: record.createdAt,
          submittedAt: submittedAt.toISOString()
        };
        const submitted: WorkerDispatchJournalRecord = {
          ...submittedBase,
          encryptedSignedTransaction: encryptSignedBytes(
            signedTransaction,
            this.key,
            authenticatedData(submittedBase)
          )
        };
        await this.writeRecord(this.dispatchRecordPath(record.dispatchRef), submitted, true);
        return toPublicRecord(submitted);
      } finally {
        signedTransaction.fill(0);
      }
    });
  }

  async claimProvision(input: ClaimWalletProvisionInput): Promise<WalletProvisionClaim> {
    return await this.withOperation(async () => {
      validateIdentifier(input.provisioningId);
      validateDigest(input.identityHash);
      validateDate(input.createdAt);
      const existing = await this.readProvisionRecordIfPresent(input.provisioningId);
      if (existing !== undefined) {
        assertProvisionIdentity(existing, input.identityHash);
        if (existing.state === "ACTIVE") {
          return { outcome: "EXISTING", provision: existing.result };
        }
        return {
          outcome: "IN_PROGRESS",
          identityHash: existing.identityHash,
          createdAt: existing.createdAt
        };
      }

      const claimToken = randomBytes(32).toString("hex");
      const record: WorkerProvisionPreparingRecord = {
        version: 1,
        provisioningId: input.provisioningId,
        identityHash: input.identityHash.toLowerCase(),
        claimTokenHash: sha256(claimToken),
        state: "PREPARING",
        createdAt: input.createdAt.toISOString()
      };
      try {
        await this.writeRecord(this.provisionRecordPath(input.provisioningId), record, false);
      } catch (error) {
        if (error instanceof WorkerJournalError && error.code === "DISPATCH_INTEGRITY_ERROR") {
          const winner = await this.readProvisionRecordIfPresent(input.provisioningId);
          if (winner === undefined) {
            throw integrityError();
          }
          assertProvisionIdentity(winner, input.identityHash);
          if (winner.state === "ACTIVE") {
            return { outcome: "EXISTING", provision: winner.result };
          }
          return {
            outcome: "IN_PROGRESS",
            identityHash: winner.identityHash,
            createdAt: winner.createdAt
          };
        }
        throw error;
      }
      return { outcome: "CLAIMED", claimToken, createdAt: record.createdAt };
    });
  }

  async completeProvision(input: {
    provisioningId: string;
    identityHash: string;
    claimToken: string;
    result: WorkerProvisionPublicResult;
  }): Promise<WorkerProvisionPublicResult> {
    return await this.withOperation(async () => {
      validateIdentifier(input.provisioningId);
      validateDigest(input.identityHash);
      validateProvisionResult(input.result, input.provisioningId);
      if (!claimTokenPattern.test(input.claimToken)) {
        throw integrityError();
      }
      const existing = await this.requireProvisionRecord(input.provisioningId);
      assertProvisionIdentity(existing, input.identityHash);
      if (existing.state === "ACTIVE") {
        if (JSON.stringify(existing.result) !== JSON.stringify(input.result)) {
          throw integrityError();
        }
        return existing.result;
      }
      if (
        !buffersEqual(
          Buffer.from(existing.claimTokenHash),
          Buffer.from(sha256(input.claimToken))
        )
      ) {
        throw integrityError();
      }
      const active: WorkerProvisionActiveRecord = {
        version: 1,
        provisioningId: input.provisioningId,
        identityHash: input.identityHash.toLowerCase(),
        state: "ACTIVE",
        createdAt: existing.createdAt,
        result: input.result
      };
      await this.writeRecord(this.provisionRecordPath(input.provisioningId), active, true);
      return active.result;
    });
  }

  async getProvision(provisioningId: string): Promise<WorkerProvisionPublicResult> {
    return await this.withOperation(async () => {
      validateIdentifier(provisioningId);
      const record = await this.requireProvisionRecord(provisioningId);
      if (record.state !== "ACTIVE") {
        throw integrityError();
      }
      return record.result;
    });
  }

  async inspectProvision(provisioningId: string): Promise<WalletProvisionSnapshot> {
    return await this.withOperation(async () => {
      validateIdentifier(provisioningId);
      const record = await this.requireProvisionRecord(provisioningId);
      if (record.state === "ACTIVE") {
        return { state: "ACTIVE", provision: record.result };
      }
      return {
        state: "PREPARING",
        provisioningId: record.provisioningId,
        identityHash: record.identityHash,
        createdAt: record.createdAt
      };
    });
  }

  async recoverProvision(input: {
    provisioningId: string;
    identityHash: string;
    result: WorkerProvisionPublicResult;
  }): Promise<WorkerProvisionPublicResult> {
    return await this.withOperation(async () => {
      validateIdentifier(input.provisioningId);
      validateDigest(input.identityHash);
      validateProvisionResult(input.result, input.provisioningId);
      const existing = await this.requireProvisionRecord(input.provisioningId);
      assertProvisionIdentity(existing, input.identityHash);
      if (existing.state === "ACTIVE") {
        if (JSON.stringify(existing.result) !== JSON.stringify(input.result)) {
          throw integrityError();
        }
        return existing.result;
      }
      const active: WorkerProvisionActiveRecord = {
        version: 1,
        provisioningId: input.provisioningId,
        identityHash: input.identityHash.toLowerCase(),
        state: "ACTIVE",
        createdAt: existing.createdAt,
        result: input.result
      };
      await this.writeRecord(this.provisionRecordPath(input.provisioningId), active, true);
      return active.result;
    });
  }

  private async withOperation<T>(operation: () => Promise<T>): Promise<T> {
    if (this.closing) {
      throw journalUnavailable();
    }
    this.activeOperations += 1;
    try {
      return await operation();
    } finally {
      this.activeOperations -= 1;
      if (this.activeOperations === 0) {
        for (const resolve of this.idleWaiters) {
          resolve();
        }
        this.idleWaiters.clear();
      }
    }
  }

  private resolveExistingPreparation(
    record: WorkerDispatchRecord,
    expectation: DispatchPreparationExpectation
  ): DispatchPreparationClaim {
    if (!matchesPreparation(record, expectation)) {
      throw integrityError();
    }
    if (!isSignedRecord(record)) {
      throw integrityError();
    }
    this.verifySignedRecord(record);
    return { outcome: "EXISTING", prepared: toPublicRecord(record) };
  }

  private async initialize(): Promise<void> {
    try {
      await mkdir(this.dataDir, { recursive: true, mode: ownerDirectoryMode });
      const stat = await lstat(this.dataDir);
      if (!stat.isDirectory()) {
        throw journalUnavailable();
      }
      this.assertOwner(stat.uid);
      const mode = stat.mode & 0o777;
      if (this.production && mode !== ownerDirectoryMode) {
        throw journalUnavailable();
      }
      if (!this.production && mode !== ownerDirectoryMode) {
        await chmod(this.dataDir, ownerDirectoryMode);
      }
      await this.validateExistingRecords();
    } catch (error) {
      if (error instanceof WorkerJournalError) {
        throw error;
      }
      throw journalUnavailable();
    }
  }

  private async validateExistingRecords(): Promise<void> {
    const entries = await readdir(this.dataDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!journalRecordNamePattern.test(entry.name)) {
        if (entry.name.startsWith("provision-") || /^[a-f0-9]{64}/u.test(entry.name)) {
          throw journalUnavailable();
        }
        continue;
      }
      const path = join(this.dataDir, entry.name);
      const value = await this.readJsonIfPresent(path);
      if (value === undefined) {
        throw journalUnavailable();
      }
      if (entry.name.startsWith("provision-")) {
        const record = parseProvisionRecord(value);
        if (basename(this.provisionRecordPath(record.provisioningId)) !== entry.name) {
          throw integrityError();
        }
        continue;
      }
      const record = parseDispatchRecord(value);
      if (basename(this.dispatchRecordPath(record.dispatchRef)) !== entry.name) {
        throw integrityError();
      }
      if (isSignedRecord(record)) {
        this.verifySignedRecord(record);
      }
    }
  }

  private async requireDispatchRecord(dispatchRef: string): Promise<WorkerDispatchRecord> {
    const record = await this.readDispatchRecordIfPresent(dispatchRef);
    if (record === undefined) {
      throw new WorkerJournalError("DISPATCH_NOT_FOUND", "Dispatch was not found");
    }
    return record;
  }

  private async requireSignedRecord(dispatchRef: string): Promise<WorkerDispatchJournalRecord> {
    const record = await this.requireDispatchRecord(dispatchRef);
    if (!isSignedRecord(record)) {
      throw integrityError();
    }
    return record;
  }

  private async readDispatchRecordIfPresent(
    dispatchRef: string
  ): Promise<WorkerDispatchRecord | undefined> {
    validateIdentifier(dispatchRef);
    const value = await this.readJsonIfPresent(this.dispatchRecordPath(dispatchRef));
    if (value === undefined) {
      return undefined;
    }
    const record = parseDispatchRecord(value);
    if (record.dispatchRef !== dispatchRef) {
      throw integrityError();
    }
    return record;
  }

  private async requireProvisionRecord(provisioningId: string): Promise<WorkerProvisionRecord> {
    const record = await this.readProvisionRecordIfPresent(provisioningId);
    if (record === undefined) {
      throw new WorkerJournalError("DISPATCH_NOT_FOUND", "Provision was not found");
    }
    return record;
  }

  private async readProvisionRecordIfPresent(
    provisioningId: string
  ): Promise<WorkerProvisionRecord | undefined> {
    validateIdentifier(provisioningId);
    const value = await this.readJsonIfPresent(this.provisionRecordPath(provisioningId));
    if (value === undefined) {
      return undefined;
    }
    const record = parseProvisionRecord(value);
    if (record.provisioningId !== provisioningId) {
      throw integrityError();
    }
    return record;
  }

  private async readJsonIfPresent(path: string): Promise<unknown | undefined> {
    try {
      const stat = await lstat(path);
      this.assertOwner(stat.uid);
      if (!stat.isFile()) {
        throw journalUnavailable();
      }
      if (stat.size < 1 || stat.size > maximumRecordBytes) {
        throw journalUnavailable();
      }
      if ((stat.mode & 0o777) !== ownerFileMode) {
        if (this.production) {
          throw journalUnavailable();
        }
        await chmod(path, ownerFileMode);
      }
      return JSON.parse(await readFile(path, "utf8")) as unknown;
    } catch (error) {
      if (isNodeError(error, "ENOENT")) {
        return undefined;
      }
      if (error instanceof WorkerJournalError) {
        throw error;
      }
      throw integrityError();
    }
  }

  private verifySignedRecord(record: WorkerDispatchJournalRecord): void {
    const bytes = this.decrypt(record);
    bytes.fill(0);
  }

  private decrypt(record: WorkerDispatchJournalRecord): Buffer {
    try {
      return decryptSignedBytes(
        record.encryptedSignedTransaction,
        this.key,
        authenticatedData(record)
      );
    } catch (error) {
      if (error instanceof WorkerCryptoError) {
        throw integrityError();
      }
      throw error;
    }
  }

  private async writeRecord(
    finalPath: string,
    record: WorkerDispatchRecord | WorkerProvisionRecord,
    replace: boolean
  ): Promise<void> {
    const temporaryPath = `${finalPath}.${process.pid}.${randomBytes(8).toString("hex")}.tmp`;
    let handle;
    try {
      handle = await open(temporaryPath, "wx", ownerFileMode);
      await handle.writeFile(`${JSON.stringify(record)}\n`, "utf8");
      await handle.sync();
      await handle.close();
      handle = undefined;
      await chmod(temporaryPath, ownerFileMode);
      if (replace) {
        await rename(temporaryPath, finalPath);
      } else {
        try {
          await link(temporaryPath, finalPath);
        } catch (error) {
          if (isNodeError(error, "EEXIST")) {
            throw integrityError();
          }
          throw error;
        }
        await unlink(temporaryPath);
      }
      await chmod(finalPath, ownerFileMode);
      const directoryHandle = await open(this.dataDir, "r");
      try {
        await directoryHandle.sync();
      } finally {
        await directoryHandle.close();
      }
    } catch (error) {
      await handle?.close().catch(() => undefined);
      await unlink(temporaryPath).catch(() => undefined);
      if (error instanceof WorkerJournalError) {
        throw error;
      }
      throw journalUnavailable();
    }
  }

  private dispatchRecordPath(dispatchRef: string): string {
    return join(this.dataDir, `${sha256(dispatchRef)}.json`);
  }

  private provisionRecordPath(provisioningId: string): string {
    return join(this.dataDir, `provision-${sha256(provisioningId)}.json`);
  }

  private assertOwner(uid: number): void {
    if (!this.production) {
      return;
    }
    const currentUid = process.getuid?.();
    if (currentUid === undefined || uid !== currentUid) {
      throw journalUnavailable();
    }
  }
}

function parseDispatchRecord(value: unknown): WorkerDispatchRecord {
  const record = requireRecord(value);
  if (record.state === "PREPARING") {
    assertExactFields(record, [
      "version",
      "dispatchRef",
      "prepareId",
      "payloadHash",
      "walletRef",
      "operation",
      "chainId",
      "claimTokenHash",
      "state",
      "createdAt"
    ]);
    validateCommonDispatchRecord(record);
    validateDigest(record.claimTokenHash);
    validateTimestamp(record.createdAt);
    return {
      version: 1,
      dispatchRef: record.dispatchRef,
      prepareId: record.prepareId,
      payloadHash: record.payloadHash.toLowerCase(),
      walletRef: record.walletRef,
      operation: record.operation,
      chainId: record.chainId,
      claimTokenHash: record.claimTokenHash.toLowerCase(),
      state: "PREPARING",
      createdAt: record.createdAt
    };
  }
  assertExactFields(record, [
    "version",
    "dispatchRef",
    "prepareId",
    "payloadHash",
    "walletRef",
    "operation",
    "chainId",
    "txId",
    "signedDigest",
    "encryptedSignedTransaction",
    "state",
    "createdAt",
    "submittedAt"
  ]);
  validateCommonDispatchRecord(record);
  if (record.state !== "SIGNED" && record.state !== "SUBMITTED") {
    throw integrityError();
  }
  validateDigest(record.txId);
  validateDigest(record.signedDigest);
  validateTimestamp(record.createdAt);
  if (record.state === "SUBMITTED") {
    validateTimestamp(record.submittedAt);
  } else if (record.submittedAt !== undefined) {
    throw integrityError();
  }
  return {
    version: 1,
    dispatchRef: record.dispatchRef,
    prepareId: record.prepareId,
    payloadHash: record.payloadHash.toLowerCase(),
    walletRef: record.walletRef,
    operation: record.operation,
    chainId: record.chainId,
    txId: record.txId.toLowerCase(),
    signedDigest: record.signedDigest.toLowerCase(),
    encryptedSignedTransaction: parseEncrypted(record.encryptedSignedTransaction),
    state: record.state,
    createdAt: record.createdAt,
    ...(record.submittedAt === undefined ? {} : { submittedAt: record.submittedAt })
  };
}

function validateCommonDispatchRecord(record: Record<string, unknown>): asserts record is Record<string, unknown> & {
  version: 1;
  dispatchRef: string;
  prepareId: string;
  payloadHash: string;
  walletRef: string;
  operation: WorkerDispatchOperation;
  chainId: WorkerChainId;
} {
  if (
    record.version !== 1 ||
    !workerDispatchOperationValues.includes(record.operation as WorkerDispatchOperation) ||
    (record.chainId !== "AELF" && record.chainId !== "tDVV")
  ) {
    throw integrityError();
  }
  validateIdentifier(record.dispatchRef);
  validateIdentifier(record.prepareId);
  validateIdentifier(record.walletRef);
  validateDigest(record.payloadHash);
}

function parseProvisionRecord(value: unknown): WorkerProvisionRecord {
  const record = requireRecord(value);
  if (record.state === "PREPARING") {
    assertExactFields(record, [
      "version",
      "provisioningId",
      "identityHash",
      "claimTokenHash",
      "state",
      "createdAt"
    ]);
    if (record.version !== 1) {
      throw integrityError();
    }
    validateIdentifier(record.provisioningId);
    validateDigest(record.identityHash);
    validateDigest(record.claimTokenHash);
    validateTimestamp(record.createdAt);
    return {
      version: 1,
      provisioningId: record.provisioningId,
      identityHash: record.identityHash.toLowerCase(),
      claimTokenHash: record.claimTokenHash.toLowerCase(),
      state: "PREPARING",
      createdAt: record.createdAt
    };
  }
  assertExactFields(record, [
    "version",
    "provisioningId",
    "identityHash",
    "state",
    "createdAt",
    "result"
  ]);
  if (record.version !== 1 || record.state !== "ACTIVE") {
    throw integrityError();
  }
  validateIdentifier(record.provisioningId);
  validateDigest(record.identityHash);
  validateTimestamp(record.createdAt);
  const result = parseProvisionResult(record.result, record.provisioningId);
  return {
    version: 1,
    provisioningId: record.provisioningId,
    identityHash: record.identityHash.toLowerCase(),
    state: "ACTIVE",
    createdAt: record.createdAt,
    result
  };
}

function parseProvisionResult(value: unknown, provisioningId: string): WorkerProvisionPublicResult {
  const record = requireRecord(value);
  assertExactFields(record, [
    "provisioningId",
    "walletType",
    "status",
    "providerRef",
    "baseAddress",
    "aelfAddress",
    "tdvvAddress",
    "expiresAt"
  ]);
  const result = {
    provisioningId: requireIdentifier(record.provisioningId),
    walletType: record.walletType,
    status: record.status,
    providerRef: requireIdentifier(record.providerRef),
    baseAddress: requirePublicText(record.baseAddress),
    aelfAddress: requirePublicText(record.aelfAddress),
    tdvvAddress: requirePublicText(record.tdvvAddress),
    expiresAt: requireTimestamp(record.expiresAt)
  };
  if (
    result.provisioningId !== provisioningId ||
    result.walletType !== "EOA" ||
    result.status !== "ACTIVE"
  ) {
    throw integrityError();
  }
  return result as WorkerProvisionPublicResult;
}

function validateProvisionResult(result: WorkerProvisionPublicResult, provisioningId: string): void {
  parseProvisionResult(result, provisioningId);
}

function parseEncrypted(value: unknown): EncryptedSignedTransaction {
  const record = requireRecord(value);
  assertExactFields(record, ["version", "nonce", "ciphertext", "authTag"]);
  if (
    record.version !== 1 ||
    typeof record.nonce !== "string" ||
    typeof record.ciphertext !== "string" ||
    typeof record.authTag !== "string"
  ) {
    throw integrityError();
  }
  return {
    version: 1,
    nonce: record.nonce,
    ciphertext: record.ciphertext,
    authTag: record.authTag
  };
}

function authenticatedData(
  record: Omit<WorkerDispatchJournalRecord, "encryptedSignedTransaction">
): Buffer {
  return Buffer.from(
    JSON.stringify({
      version: record.version,
      dispatchRef: record.dispatchRef,
      prepareId: record.prepareId,
      payloadHash: record.payloadHash,
      walletRef: record.walletRef,
      operation: record.operation,
      chainId: record.chainId,
      txId: record.txId,
      signedDigest: record.signedDigest,
      state: record.state,
      createdAt: record.createdAt,
      ...(record.submittedAt === undefined ? {} : { submittedAt: record.submittedAt })
    }),
    "utf8"
  );
}

function toPublicRecord(record: WorkerDispatchJournalRecord): PreparedDispatchResult {
  return {
    dispatchRef: record.dispatchRef,
    prepareId: record.prepareId,
    payloadHash: record.payloadHash,
    txId: record.txId,
    signedDigest: record.signedDigest,
    state: record.state
  };
}

function toRecoveredPublicRecord(record: WorkerDispatchJournalRecord): RecoveredDispatchResult {
  return {
    ...toPublicRecord(record),
    operation: record.operation,
    chainId: record.chainId
  };
}

function matchesSignedInput(
  record: WorkerDispatchJournalRecord,
  input: PersistSignedDispatchInput
): boolean {
  return (
    matchesPreparation(record, input) &&
    record.txId === input.txId.toLowerCase() &&
    record.signedDigest === input.signedDigest.toLowerCase()
  );
}

function matchesPreparation(
  record: WorkerDispatchRecord,
  expectation: DispatchPreparationExpectation
): boolean {
  return (
    record.dispatchRef === expectation.dispatchRef &&
    record.prepareId === expectation.prepareId &&
    record.payloadHash === expectation.payloadHash.toLowerCase() &&
    record.walletRef === expectation.walletRef &&
    record.operation === expectation.operation &&
    record.chainId === expectation.chainId
  );
}

function matchesExpectation(
  record: WorkerDispatchJournalRecord,
  expectation: DispatchIdentityExpectation
): boolean {
  return (
    record.dispatchRef === expectation.dispatchRef &&
    record.prepareId === expectation.prepareId &&
    record.payloadHash === expectation.payloadHash.toLowerCase() &&
    record.txId === expectation.txId.toLowerCase() &&
    record.signedDigest === expectation.signedDigest.toLowerCase()
  );
}

function validatePersistInput(input: PersistSignedDispatchInput): void {
  validatePreparationInput(input);
  validateDigest(input.txId);
  validateDigest(input.signedDigest);
  if (input.signedTransaction.byteLength === 0) {
    throw integrityError();
  }
  const actualSignedDigest = createHash("sha256").update(input.signedTransaction).digest("hex");
  if (!buffersEqual(Buffer.from(actualSignedDigest), Buffer.from(input.signedDigest.toLowerCase()))) {
    throw integrityError();
  }
}

function validatePreparationInput(input: ClaimDispatchPreparationInput): void {
  validatePreparationExpectation(input);
  validateDate(input.createdAt);
}

function validatePreparationExpectation(input: DispatchPreparationExpectation): void {
  validateIdentifier(input.dispatchRef);
  validateIdentifier(input.prepareId);
  validateIdentifier(input.walletRef);
  validateDigest(input.payloadHash);
  if (
    !workerDispatchOperationValues.includes(input.operation) ||
    (input.chainId !== "AELF" && input.chainId !== "tDVV")
  ) {
    throw integrityError();
  }
}

function validateExpectation(expectation: DispatchIdentityExpectation): void {
  validateIdentifier(expectation.dispatchRef);
  validateIdentifier(expectation.prepareId);
  validateDigest(expectation.payloadHash);
  validateDigest(expectation.txId);
  validateDigest(expectation.signedDigest);
}

function assertProvisionIdentity(record: WorkerProvisionRecord, identityHash: string): void {
  if (record.identityHash !== identityHash.toLowerCase()) {
    throw integrityError();
  }
}

function isSignedRecord(record: WorkerDispatchRecord): record is WorkerDispatchJournalRecord {
  return record.state === "SIGNED" || record.state === "SUBMITTED";
}

function validateIdentifier(value: unknown): asserts value is string {
  if (typeof value !== "string" || !identifierPattern.test(value)) {
    throw integrityError();
  }
}

function requireIdentifier(value: unknown): string {
  validateIdentifier(value);
  return value;
}

function validateDigest(value: unknown): asserts value is string {
  if (typeof value !== "string" || !digestPattern.test(value)) {
    throw integrityError();
  }
}

function validateTimestamp(value: unknown): asserts value is string {
  if (typeof value !== "string" || Number.isNaN(Date.parse(value))) {
    throw integrityError();
  }
}

function requireTimestamp(value: unknown): string {
  validateTimestamp(value);
  return value;
}

function validateDate(value: Date): void {
  if (Number.isNaN(value.getTime())) {
    throw integrityError();
  }
}

function requirePublicText(value: unknown): string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > 512 ||
    /[\u0000\r\n]/u.test(value)
  ) {
    throw integrityError();
  }
  return value;
}

function requireRecord(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw integrityError();
  }
  return value as Record<string, unknown>;
}

function assertExactFields(record: Record<string, unknown>, allowed: readonly string[]): void {
  const allowedSet = new Set(allowed);
  if (Object.keys(record).some((key) => !allowedSet.has(key))) {
    throw integrityError();
  }
}

function isNodeError(error: unknown, code: string): boolean {
  return error !== null && typeof error === "object" && (error as { code?: unknown }).code === code;
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function integrityError(): WorkerJournalError {
  return new WorkerJournalError(
    "DISPATCH_INTEGRITY_ERROR",
    "Dispatch integrity validation failed"
  );
}

function journalUnavailable(): WorkerJournalError {
  return new WorkerJournalError(
    "JOURNAL_UNAVAILABLE",
    "Worker journal is unavailable",
    true
  );
}
