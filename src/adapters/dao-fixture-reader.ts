import type { DaoContractSet } from "./dao-create-codec.js";

export interface GovernanceTokenFixture {
  readonly confirmed: boolean;
  readonly chainId: "tDVV";
  readonly symbol: string;
  readonly decimals: number;
  readonly owner: string;
  readonly issuer: string;
  readonly balanceRaw: string;
  readonly tokenContract: string;
  readonly observedAt: string;
}

export interface DaoFixture {
  readonly confirmed: boolean;
  readonly chainId: "tDVV";
  readonly daoId: string;
  readonly creator: string;
  readonly governanceToken: string;
  readonly governanceMechanism: "REFERENDUM";
  readonly voteMechanism: "TOKEN_BALLOT";
  readonly proposalTokenAmount: string;
  readonly voteTokenAmount: string;
  readonly proposalSchemeAddress: string;
  readonly voteSchemeId: string;
  readonly proposalToken: string;
  readonly contracts: DaoContractSet;
  readonly descriptorHash: string;
  readonly observedAt: string;
}

export interface DaoCreatedLog {
  readonly chainId: "tDVV";
  readonly txId: string;
  readonly contractAddress: string;
  readonly eventName: "DAOCreated";
  readonly daoId: string;
}

export interface DaoFixtureSource {
  readGovernanceToken(input: {
    chainId: "tDVV";
    creator: string;
    symbol: string;
  }): Promise<GovernanceTokenFixture>;
  readCreateLogs(input: { chainId: "tDVV"; txId: string }): Promise<readonly DaoCreatedLog[]>;
  readDaoFixture(input: { chainId: "tDVV"; daoId: string }): Promise<DaoFixture>;
}

export interface DaoFixtureReader {
  getGovernanceTokenFixture(input: {
    chainId: "tDVV";
    creator: string;
    symbol: string;
  }): Promise<GovernanceTokenFixture>;
  getDaoFixture(input: {
    chainId: "tDVV";
    daoId: string;
    creator: string;
    governanceToken: string;
    contracts: DaoContractSet;
    descriptorHash?: string;
  }): Promise<DaoFixture>;
  resolveConfirmedCreate(input: ConfirmedDaoCreateExpectation): Promise<DaoFixture>;
}

export interface ConfirmedDaoCreateExpectation {
  readonly chainId: "tDVV";
  readonly txId: string;
  readonly creator: string;
  readonly governanceToken: string;
  readonly governanceMechanism: "REFERENDUM";
  readonly voteMechanism: "TOKEN_BALLOT";
  readonly proposalTokenAmount: string;
  readonly voteTokenAmount: string;
  readonly contracts: DaoContractSet;
  readonly descriptorHash: string;
}

export class BoundedDaoFixtureReader implements DaoFixtureReader {
  private readonly timeoutMs: number;

  constructor(
    private readonly source: DaoFixtureSource,
    options: { timeoutMs?: number } = {}
  ) {
    const timeoutMs = options.timeoutMs ?? 15_000;
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 15_000) {
      throw new Error("DAO fixture reader timeout must be between 1 and 15000 milliseconds");
    }
    this.timeoutMs = timeoutMs;
  }

  async getGovernanceTokenFixture(input: {
    chainId: "tDVV";
    creator: string;
    symbol: string;
  }): Promise<GovernanceTokenFixture> {
    const fixture = await this.bounded(() => this.source.readGovernanceToken(input));
    if (!fixture.confirmed) {
      throw readerError("DAO_FIXTURE_UNCONFIRMED", "Governance Token is not confirmed by public-node state");
    }
    if (
      fixture.chainId !== input.chainId ||
      fixture.symbol !== input.symbol ||
      fixture.decimals !== 8 ||
      fixture.owner !== input.creator ||
      fixture.issuer !== input.creator ||
      !isPositiveAtomicAtLeast(fixture.balanceRaw, 100_000_000n) ||
      !isBoundedText(fixture.tokenContract, 512) ||
      !isTimestamp(fixture.observedAt)
    ) {
      throw readerError("DAO_FIXTURE_DRIFT", "Governance Token fixture does not match the reviewed identity");
    }
    return freezeFixture(fixture);
  }

  async getDaoFixture(input: {
    chainId: "tDVV";
    daoId: string;
    creator: string;
    governanceToken: string;
    contracts: DaoContractSet;
    descriptorHash?: string;
  }): Promise<DaoFixture> {
    const fixture = await this.bounded(() => this.source.readDaoFixture({
      chainId: input.chainId,
      daoId: input.daoId
    }));
    return validateDaoFixture(fixture, {
      ...input,
      governanceMechanism: "REFERENDUM",
      voteMechanism: "TOKEN_BALLOT",
      proposalTokenAmount: "100000000",
      voteTokenAmount: "100000000"
    });
  }

  async resolveConfirmedCreate(input: ConfirmedDaoCreateExpectation): Promise<DaoFixture> {
    if (!isHash(input.txId)) {
      throw readerError("DAO_FIXTURE_DRIFT", "DAO create transaction identity is invalid");
    }
    const logs = await this.bounded(() => this.source.readCreateLogs({
      chainId: input.chainId,
      txId: input.txId
    }));
    const allowed = logs.filter((log) =>
      log.chainId === input.chainId &&
      log.txId === input.txId &&
      log.contractAddress === input.contracts.dao &&
      log.eventName === "DAOCreated" &&
      isHash(log.daoId)
    );
    if (allowed.length !== 1) {
      throw readerError("DAO_FIXTURE_DRIFT", "DAO create logs are missing, mismatched, or ambiguous");
    }
    const daoId = allowed[0]!.daoId.toLowerCase();
    const fixture = await this.bounded(() => this.source.readDaoFixture({
      chainId: input.chainId,
      daoId
    }));
    return validateDaoFixture(fixture, { ...input, daoId });
  }

  private async bounded<Value>(operation: () => Promise<Value>): Promise<Value> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(readerError("DAO_READ_TIMEOUT", "DAO public-node read exceeded its bounded deadline"));
      }, this.timeoutMs);
      timer.unref?.();
    });
    try {
      return await Promise.race([operation(), timeout]);
    } catch (error) {
      if (isReaderError(error)) {
        throw error;
      }
      throw readerError("DAO_FIXTURE_UNCONFIRMED", "DAO public-node state could not be confirmed");
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    }
  }
}

function validateDaoFixture(
  fixture: DaoFixture,
  expected: Omit<ConfirmedDaoCreateExpectation, "txId" | "descriptorHash"> & {
    daoId: string;
    descriptorHash?: string;
  }
): DaoFixture {
  if (!fixture.confirmed) {
    throw readerError("DAO_FIXTURE_UNCONFIRMED", "DAO is not confirmed by public-node state");
  }
  if (
    fixture.chainId !== expected.chainId ||
    fixture.daoId.toLowerCase() !== expected.daoId.toLowerCase() ||
    fixture.creator !== expected.creator ||
    fixture.governanceToken !== expected.governanceToken ||
    fixture.governanceMechanism !== expected.governanceMechanism ||
    fixture.voteMechanism !== expected.voteMechanism ||
    fixture.proposalTokenAmount !== expected.proposalTokenAmount ||
    fixture.voteTokenAmount !== expected.voteTokenAmount ||
    fixture.contracts.dao !== expected.contracts.dao ||
    fixture.contracts.proposal !== expected.contracts.proposal ||
    fixture.contracts.vote !== expected.contracts.vote ||
    (expected.descriptorHash !== undefined && fixture.descriptorHash.toLowerCase() !== expected.descriptorHash.toLowerCase()) ||
    !isHash(fixture.daoId) ||
    !isHash(fixture.voteSchemeId) ||
    !isHash(fixture.proposalToken) ||
    !isHash(fixture.descriptorHash) ||
    !isBoundedText(fixture.proposalSchemeAddress, 512) ||
    !isTimestamp(fixture.observedAt)
  ) {
    throw readerError("DAO_FIXTURE_DRIFT", "DAO fixture readback does not match the immutable create intent");
  }
  return freezeFixture(fixture);
}

function isPositiveAtomicAtLeast(value: string, minimum: bigint): boolean {
  return /^(?:0|[1-9][0-9]*)$/u.test(value) && BigInt(value) >= minimum;
}

function isHash(value: string): boolean {
  return /^[a-f0-9]{64}$/iu.test(value);
}

function isTimestamp(value: string): boolean {
  return !Number.isNaN(Date.parse(value));
}

function isBoundedText(value: string, maximum: number): boolean {
  return value.length > 0 && value.length <= maximum;
}

function freezeFixture<Value extends object>(fixture: Value): Value {
  const clone = JSON.parse(JSON.stringify(fixture)) as Value;
  return deepFreeze(clone);
}

function deepFreeze<Value>(value: Value): Value {
  if (value !== null && typeof value === "object") {
    Object.freeze(value);
    for (const child of Object.values(value)) {
      deepFreeze(child);
    }
  }
  return value;
}

export interface DaoFixtureReaderError extends Error {
  readonly code: "DAO_FIXTURE_UNCONFIRMED" | "DAO_FIXTURE_DRIFT" | "DAO_READ_TIMEOUT";
}

function readerError(code: DaoFixtureReaderError["code"], message: string): DaoFixtureReaderError {
  return Object.assign(new Error(message), { code });
}

function isReaderError(error: unknown): error is DaoFixtureReaderError {
  return error instanceof Error && "code" in error && [
    "DAO_FIXTURE_UNCONFIRMED",
    "DAO_FIXTURE_DRIFT",
    "DAO_READ_TIMEOUT"
  ].includes(String(error.code));
}
