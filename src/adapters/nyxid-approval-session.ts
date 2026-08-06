import { constants, type Stats } from "node:fs";
import {
  link,
  lstat,
  open,
  readdir,
  rename,
  rm,
  type FileHandle
} from "node:fs/promises";
import { join } from "node:path";
import { ApprovalProviderError } from "../domain/approval-provider.js";
import {
  HttpNyxApprovalClient,
  NyxApprovalUnauthorizedError,
  type NyxApprovalClient,
  type NyxApprovalCreateInput,
  type NyxApprovalListInput,
  type NyxApprovalRequestSnapshot,
  type NyxApprovalStatus
} from "./nyxid-approval-client.js";

export type NyxApprovalRotationFailpoint =
  | "after-stage-write"
  | "after-file-fsync"
  | "after-first-rename"
  | "after-second-rename"
  | "after-directory-fsync"
  | "after-cleanup";

export interface NyxApprovalSessionView {
  readonly verifiedSubject: string;
  readonly expiresAt: string;
  readonly baseUrl: string;
}

export interface NyxApprovalSessionReadiness {
  readonly status: "ready" | "degraded";
  readonly push: Readonly<{
    required: boolean;
    enabled: boolean;
    registered: boolean;
  }>;
}

export interface NyxApprovalSessionOptions {
  readonly profileDir: string;
  readonly requirePush?: boolean;
  readonly baseUrlOverride?: string;
  readonly clientFactory?: (baseUrl: string) => NyxApprovalClient;
  readonly now?: () => number;
  readonly effectiveUid?: () => number;
  readonly lockTimeoutMs?: number;
  readonly lockRetryMs?: number;
  readonly lockStaleMs?: number;
  readonly randomName?: () => string;
  readonly fileOpener?: FileOpener;
  readonly lockStat?: LockStat;
  readonly processAlive?: ProcessAlive;
  readonly faultInjector?: (point: NyxApprovalRotationFailpoint) => void | Promise<void>;
}

export interface NyxApprovalSession {
  load(expectedOwner: string): Promise<NyxApprovalSessionView>;
  refresh(expectedOwner: string): Promise<NyxApprovalSessionView>;
  proveOwner(expectedOwner: string): Promise<NyxApprovalSessionView>;
  readReadiness(expectedOwner: string): Promise<NyxApprovalSessionReadiness>;
  createApproval(expectedOwner: string, input: NyxApprovalCreateInput): Promise<Readonly<{
    id: string;
    status: NyxApprovalStatus;
    expiresAt: string;
  }>>;
  listApprovalRequests(expectedOwner: string, input: NyxApprovalListInput): Promise<Readonly<{
    requests: readonly NyxApprovalRequestSnapshot[];
    total: number;
    page: number;
    perPage: number;
  }>>;
  getApprovalStatus(expectedOwner: string, requestId: string): Promise<Readonly<{
    status: NyxApprovalStatus;
    expiresAt: string;
  }>>;
}

interface ProfileSnapshot {
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly baseUrl: string;
  readonly cachedUserId: string;
  readonly expiresAtMs: number;
}

interface RequestProfile {
  readonly profile: ProfileSnapshot;
  readonly refreshed: boolean;
}

interface SessionPolicy {
  readonly profileDir: string;
  readonly requirePush: boolean;
  readonly baseUrlOverride?: string;
  readonly clientFactory: (baseUrl: string) => NyxApprovalClient;
  readonly now: () => number;
  readonly effectiveUid: () => number;
  readonly lockTimeoutMs: number;
  readonly lockRetryMs: number;
  readonly lockStaleMs: number;
  readonly randomName: () => string;
  readonly fileOpener: FileOpener;
  readonly lockStat: LockStat;
  readonly processAlive: ProcessAlive;
  readonly faultInjector?: (point: NyxApprovalRotationFailpoint) => void | Promise<void>;
}

type FileOpener = (path: string, flags: number, mode?: number) => Promise<FileHandle>;
type LockStat = (path: string) => Promise<Stats>;
type ProcessAlive = (pid: number) => boolean | Promise<boolean>;

interface OwnedProfileLock {
  readonly generationName: string;
  readonly generationPath: string;
  readonly dev: bigint | number;
  readonly ino: bigint | number;
}

interface LockMarker {
  readonly generationName: string;
  readonly ownerPid: number;
}

interface LockSidecar {
  readonly path: string;
  readonly claimantPid: number;
}

class LockGenerationChangedError extends Error {}

const profileEntries = {
  access: "access_token",
  refresh: "refresh_token",
  baseUrl: "base_url",
  userId: "user_id"
} as const;

const artifacts = {
  lock: ".approval-refresh.lock",
  journal: ".approval-rotation.journal",
  journalNext: ".approval-rotation.journal.next",
  accessStage: ".approval-access.stage",
  refreshStage: ".approval-refresh.stage",
  accessBackup: ".approval-access.backup",
  refreshBackup: ".approval-refresh.backup"
} as const;

const rotationArtifactNames = [
  artifacts.journalNext,
  artifacts.accessStage,
  artifacts.refreshStage,
  artifacts.accessBackup,
  artifacts.refreshBackup,
  artifacts.journal
] as const;

const noFollow = constants.O_NOFOLLOW ?? 0;
const directoryFlag = constants.O_DIRECTORY ?? 0;

export function createNyxApprovalSession(options: NyxApprovalSessionOptions): NyxApprovalSession {
  return new FileBackedNyxApprovalSession(buildPolicy(options));
}

class FileBackedNyxApprovalSession implements NyxApprovalSession {
  constructor(private readonly policy: SessionPolicy) {}

  async load(expectedOwner: string): Promise<NyxApprovalSessionView> {
    return await this.authorized(expectedOwner, async (_client, _accessToken, profile, verifiedSubject) =>
      sessionView(profile, verifiedSubject)
    );
  }

  async refresh(expectedOwner: string): Promise<NyxApprovalSessionView> {
    try {
      const profile = await this.refreshProfile(undefined);
      return await this.verifyAndMap(expectedOwner, profile, async (_client, _token, _profile, verifiedSubject) =>
        sessionView(profile, verifiedSubject)
      );
    } catch (error) {
      throw sanitizePublicFailure(error);
    }
  }

  async proveOwner(expectedOwner: string): Promise<NyxApprovalSessionView> {
    return await this.load(expectedOwner);
  }

  async readReadiness(expectedOwner: string): Promise<NyxApprovalSessionReadiness> {
    return await this.authorized(expectedOwner, async (client, accessToken) => {
      if (!this.policy.requirePush) {
        return {
          status: "ready",
          push: { required: false, enabled: false, registered: false }
        };
      }
      const settings = await client.getNotificationSettings(accessToken);
      const registered = settings.pushDeviceCount > 0;
      return {
        status: settings.pushEnabled && registered ? "ready" : "degraded",
        push: { required: true, enabled: settings.pushEnabled, registered }
      };
    });
  }

  async createApproval(
    expectedOwner: string,
    input: NyxApprovalCreateInput
  ): Promise<Readonly<{ id: string; status: NyxApprovalStatus; expiresAt: string }>> {
    return await this.authorized(expectedOwner, async (client, accessToken) => {
      if (this.policy.requirePush) {
        const settings = await client.getNotificationSettings(accessToken);
        if (!settings.pushEnabled || settings.pushDeviceCount <= 0) {
          throw new ApprovalProviderError("APPROVAL_PUSH_NOT_READY");
        }
      }
      return await client.createApproval(accessToken, input);
    });
  }

  async listApprovalRequests(
    expectedOwner: string,
    input: NyxApprovalListInput
  ): Promise<Readonly<{
    requests: readonly NyxApprovalRequestSnapshot[];
    total: number;
    page: number;
    perPage: number;
  }>> {
    return await this.authorized(expectedOwner, async (client, accessToken) =>
      await client.listApprovalRequests(accessToken, input)
    );
  }

  async getApprovalStatus(
    expectedOwner: string,
    requestId: string
  ): Promise<Readonly<{ status: NyxApprovalStatus; expiresAt: string }>> {
    return await this.authorized(expectedOwner, async (client, accessToken) =>
      await client.getApprovalStatus(accessToken, requestId)
    );
  }

  private async authorized<T>(
    expectedOwner: string,
    operation: (
      client: NyxApprovalClient,
      accessToken: string,
      profile: ProfileSnapshot,
      verifiedSubject: string
    ) => Promise<T>
  ): Promise<T> {
    assertExpectedOwner(expectedOwner);
    let loaded: RequestProfile;
    try {
      loaded = await this.loadProfileForRequest();
    } catch (error) {
      throw sanitizePublicFailure(error);
    }

    try {
      return await this.verifyAndMap(expectedOwner, loaded.profile, operation);
    } catch (error) {
      if (!(error instanceof NyxApprovalUnauthorizedError) || loaded.refreshed) {
        throw sanitizePublicFailure(error);
      }
      try {
        const refreshed = await this.refreshProfile(loaded.profile.accessToken);
        return await this.verifyAndMap(expectedOwner, refreshed, operation);
      } catch (refreshError) {
        throw sanitizePublicFailure(refreshError);
      }
    }
  }

  private async verifyAndMap<T>(
    expectedOwner: string,
    profile: ProfileSnapshot,
    operation: (
      client: NyxApprovalClient,
      accessToken: string,
      profile: ProfileSnapshot,
      verifiedSubject: string
    ) => Promise<T>
  ): Promise<T> {
    const client = this.policy.clientFactory(profile.baseUrl);
    const currentUser = await client.getCurrentUser(profile.accessToken);
    if (currentUser.id !== expectedOwner || profile.cachedUserId !== expectedOwner) {
      throw new ApprovalProviderError("APPROVAL_OWNER_MISMATCH");
    }
    return await operation(client, profile.accessToken, profile, currentUser.id);
  }

  private async loadProfileForRequest(): Promise<RequestProfile> {
    return await withProfileLock(this.policy, async () => {
      await recoverRotation(this.policy);
      const profile = await readProfile(this.policy);
      if (profile.expiresAtMs > this.policy.now()) {
        return { profile, refreshed: false };
      }
      return {
        profile: await refreshLocked(this.policy, profile),
        refreshed: true
      };
    });
  }

  private async refreshProfile(staleAccessToken: string | undefined): Promise<ProfileSnapshot> {
    return await withProfileLock(this.policy, async () => {
      await recoverRotation(this.policy);
      const current = await readProfile(this.policy);
      if (staleAccessToken !== undefined && current.accessToken !== staleAccessToken) {
        return current;
      }
      return await refreshLocked(this.policy, current);
    });
  }
}

function buildPolicy(options: NyxApprovalSessionOptions): SessionPolicy {
  if (typeof options.profileDir !== "string" || options.profileDir.length === 0) {
    throw new ApprovalProviderError("APPROVAL_SESSION_REQUIRED");
  }
  const now = options.now ?? Date.now;
  const uid = options.effectiveUid ?? (() => {
    const getter = process.geteuid ?? process.getuid;
    if (getter === undefined) throw new ApprovalProviderError("APPROVAL_SESSION_REQUIRED");
    return getter.call(process);
  });
  const baseUrlOverride = options.baseUrlOverride === undefined
    ? undefined
    : normalizeSessionBaseUrl(options.baseUrlOverride);
  return {
    profileDir: options.profileDir,
    requirePush: options.requirePush ?? true,
    ...(baseUrlOverride === undefined ? {} : { baseUrlOverride }),
    clientFactory: options.clientFactory ?? ((baseUrl) => new HttpNyxApprovalClient({ baseUrl })),
    now,
    effectiveUid: uid,
    lockTimeoutMs: positiveInteger(options.lockTimeoutMs ?? 2_000),
    lockRetryMs: positiveInteger(options.lockRetryMs ?? 25),
    lockStaleMs: positiveInteger(options.lockStaleMs ?? 30_000),
    randomName: options.randomName ?? (() => crypto.randomUUID()),
    fileOpener: options.fileOpener ?? open,
    lockStat: options.lockStat ?? (async (path) => await lstat(path)),
    processAlive: options.processAlive ?? isProcessAlive,
    ...(options.faultInjector === undefined ? {} : { faultInjector: options.faultInjector })
  };
}

async function refreshLocked(policy: SessionPolicy, current: ProfileSnapshot): Promise<ProfileSnapshot> {
  let rotated: Awaited<ReturnType<NyxApprovalClient["refreshTokens"]>>;
  try {
    const client = policy.clientFactory(current.baseUrl);
    rotated = await client.refreshTokens(current.refreshToken);
  } catch (error) {
    throw sanitizePublicFailure(error);
  }
  validateToken(rotated.accessToken);
  validateToken(rotated.refreshToken);
  const accessExpiry = parseJwtExpiry(rotated.accessToken);
  parseJwtExpiry(rotated.refreshToken);
  if (accessExpiry <= policy.now() || rotated.expiresInSeconds <= 0) {
    throw new ApprovalProviderError("APPROVAL_SESSION_REQUIRED");
  }
  await rotatePair(policy, current, rotated.accessToken, rotated.refreshToken);
  return await readProfile(policy);
}

async function readProfile(policy: SessionPolicy): Promise<ProfileSnapshot> {
  let directory: FileHandle | undefined;
  try {
    const directoryStat = await lstat(policy.profileDir);
    assertSafeDirectory(directoryStat, policy.effectiveUid());
    directory = await policy.fileOpener(policy.profileDir, constants.O_RDONLY | directoryFlag | noFollow);
    const openedDirectoryStat = await directory.stat();
    assertSameFile(directoryStat, openedDirectoryStat);
    assertSafeDirectory(openedDirectoryStat, policy.effectiveUid());

    const accessToken = await readSafeEntry(policy, profileEntries.access, 16_384);
    const refreshToken = await readSafeEntry(policy, profileEntries.refresh, 16_384);
    const profileBaseUrl = await readSafeEntry(policy, profileEntries.baseUrl, 2_048);
    const cachedUserId = await readSafeEntry(policy, profileEntries.userId, 256);

    const finalDirectoryStat = await directory.stat();
    const finalPathStat = await lstat(policy.profileDir);
    assertSameFile(openedDirectoryStat, finalDirectoryStat);
    assertSameFile(openedDirectoryStat, finalPathStat);

    validateToken(accessToken);
    validateToken(refreshToken);
    const expiresAtMs = parseJwtExpiry(accessToken);
    parseJwtExpiry(refreshToken);
    assertSafeText(cachedUserId, 1, 256);
    const normalizedProfileBaseUrl = normalizeSessionBaseUrl(profileBaseUrl);
    const baseUrl = policy.baseUrlOverride ?? normalizedProfileBaseUrl;
    return { accessToken, refreshToken, baseUrl, cachedUserId, expiresAtMs };
  } catch (error) {
    if (error instanceof ApprovalProviderError) throw error;
    throw new ApprovalProviderError("APPROVAL_SESSION_REQUIRED");
  } finally {
    await directory?.close().catch(() => undefined);
  }
}

async function readSafeEntry(policy: SessionPolicy, name: string, maxBytes: number): Promise<string> {
  const path = join(policy.profileDir, name);
  let handle: FileHandle | undefined;
  try {
    const pathStat = await lstat(path);
    assertSafeFile(pathStat, policy.effectiveUid(), maxBytes);
    handle = await policy.fileOpener(path, constants.O_RDONLY | noFollow);
    const openedStat = await handle.stat();
    assertSameFile(pathStat, openedStat);
    assertSafeFile(openedStat, policy.effectiveUid(), maxBytes);
    const bytes = await handle.readFile();
    const finalStat = await handle.stat();
    assertSameFile(openedStat, finalStat);
    assertSafeFile(finalStat, policy.effectiveUid(), maxBytes);
    if (bytes.byteLength === 0 || bytes.byteLength > maxBytes) throw sessionError();
    let value: string;
    try {
      value = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      throw sessionError();
    }
    assertSafeText(value, 1, maxBytes);
    return value;
  } catch (error) {
    if (error instanceof ApprovalProviderError) throw error;
    throw sessionError();
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

async function withProfileLock<T>(policy: SessionPolicy, action: () => Promise<T>): Promise<T> {
  await validateDirectoryOnly(policy);
  await cleanupRetiredLockArtifacts(policy);
  const lockPath = join(policy.profileDir, artifacts.lock);
  const deadline = Date.now() + policy.lockTimeoutMs;
  const owned = await createLockGeneration(policy);
  let acquired = false;
  try {
    while (!acquired) {
      try {
        await link(owned.generationPath, lockPath);
        acquired = true;
        await assertOwnedLock(policy, lockPath, owned, 2);
      } catch (error) {
        if (!isNodeError(error, "EEXIST")) throw sessionError();
        if (await removeStaleLock(policy, lockPath)) continue;
        if (Date.now() >= deadline) throw sessionError();
        await delay(policy.lockRetryMs);
      }
    }
    return await action();
  } finally {
    await removeOwnedLock(policy, lockPath, owned, acquired);
  }
}

async function createLockGeneration(policy: SessionPolicy): Promise<OwnedProfileLock> {
  const generationName = lockGenerationName(policy);
  const generationPath = join(policy.profileDir, generationName);
  const marker = serializeLockMarker({ generationName, ownerPid: process.pid });
  let handle: FileHandle | undefined;
  let created = false;
  try {
    handle = await policy.fileOpener(
      generationPath,
      constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | noFollow,
      0o600
    );
    created = true;
    await handle.writeFile(marker, { encoding: "utf8" });
    await handle.sync();
    const stat = await handle.stat();
    assertSafeLockFile(stat, policy.effectiveUid(), 256, 1);
    return { generationName, generationPath, dev: stat.dev, ino: stat.ino };
  } catch (error) {
    if (created) await rm(generationPath, { force: true }).catch(() => undefined);
    throw sessionError();
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

async function removeOwnedLock(
  policy: SessionPolicy,
  lockPath: string,
  owned: OwnedProfileLock,
  acquired: boolean
): Promise<void> {
  let claimPath: string | undefined;
  try {
    const generation = await policy.lockStat(owned.generationPath);
    assertLockIdentity(generation, owned);
    if (!acquired) {
      assertSafeLockFile(generation, policy.effectiveUid(), 256, 1);
      await rm(owned.generationPath);
      return;
    }

    claimPath = lockClaimPath(policy, owned.generationName, "release");
    await assertPathMissing(claimPath);
    await rename(owned.generationPath, claimPath);
    const claim = await policy.lockStat(claimPath);
    const current = await policy.lockStat(lockPath);
    assertLockIdentity(claim, owned);
    assertSafeLockFile(claim, policy.effectiveUid(), 256, 2);
    assertSafeLockFile(current, policy.effectiveUid(), 256, 2);
    assertSameFile(claim, current);
    await rm(lockPath);
    const released = await policy.lockStat(claimPath);
    assertLockIdentity(released, owned);
    assertSafeLockFile(released, policy.effectiveUid(), 256, 1);
    await rm(claimPath);
    claimPath = undefined;
  } catch (error) {
    if (isNodeError(error, "ENOENT")) {
      await removeUnlinkedOwnedGeneration(policy, owned, claimPath);
      return;
    }
    if (claimPath !== undefined) {
      await restoreClaimedGeneration(policy, claimPath, owned.generationPath, lockPath).catch(() => undefined);
    }
    throw sanitizePublicFailure(error);
  }
}

async function removeUnlinkedOwnedGeneration(
  policy: SessionPolicy,
  owned: OwnedProfileLock,
  claimPath?: string
): Promise<void> {
  const artifactPath = claimPath ?? owned.generationPath;
  try {
    const stat = await policy.lockStat(artifactPath);
    assertLockIdentity(stat, owned);
    assertSafeLockFile(stat, policy.effectiveUid(), 256, 1);
    await rm(artifactPath);
  } catch (error) {
    if (!isNodeError(error, "ENOENT")) throw error;
  }
}

async function assertOwnedLock(
  policy: SessionPolicy,
  lockPath: string,
  owned: OwnedProfileLock,
  expectedLinks: number
): Promise<void> {
  const generation = await policy.lockStat(owned.generationPath);
  const current = await policy.lockStat(lockPath);
  assertLockIdentity(generation, owned);
  assertSafeLockFile(generation, policy.effectiveUid(), 256, expectedLinks);
  assertSafeLockFile(current, policy.effectiveUid(), 256, expectedLinks);
  assertSameFile(generation, current);
}

async function validateDirectoryOnly(policy: SessionPolicy): Promise<void> {
  try {
    const stat = await lstat(policy.profileDir);
    assertSafeDirectory(stat, policy.effectiveUid());
  } catch (error) {
    if (error instanceof ApprovalProviderError) throw error;
    throw sessionError();
  }
}

async function removeStaleLock(policy: SessionPolicy, lockPath: string): Promise<boolean> {
  let sourcePath: string | undefined;
  let claimPath: string | undefined;
  try {
    const stat = await policy.lockStat(lockPath);
    if (Number(stat.nlink) === 0) return true;
    if (Number(stat.nlink) === 1) {
      let current: Stats;
      try {
        current = await policy.lockStat(lockPath);
      } catch (error) {
        if (isNodeError(error, "ENOENT")) return true;
        throw error;
      }
      if (!sameFile(stat, current) || Number(current.nlink) !== 1) return false;
      assertSafeLockFile(current, policy.effectiveUid(), 256, 1);
      throw sessionError();
    }
    assertSafeLockFile(stat, policy.effectiveUid(), 256, 2);
    if (Date.now() - stat.mtimeMs < policy.lockStaleMs) return false;
    const marker = await readLockMarker(policy, lockPath, stat);
    const sidecar = await findLockSidecar(policy, stat, marker);
    if (sidecar === undefined || await policy.processAlive(sidecar.claimantPid)) return false;

    sourcePath = sidecar.path;
    claimPath = lockClaimPath(policy, marker.generationName, "takeover");
    await assertPathMissing(claimPath);
    await rename(sourcePath, claimPath);
    const claimed = await policy.lockStat(claimPath);
    assertSafeLockFile(claimed, policy.effectiveUid(), 256, Number(claimed.nlink));
    if (Number(claimed.nlink) === 1) {
      await rm(claimPath);
      claimPath = undefined;
      return false;
    }
    if (Number(claimed.nlink) !== 2) throw sessionError();

    let current: Stats;
    try {
      current = await policy.lockStat(lockPath);
    } catch (error) {
      if (isNodeError(error, "ENOENT")) {
        await rm(claimPath);
        claimPath = undefined;
        return true;
      }
      throw error;
    }
    if (!sameFile(claimed, current)) {
      await rm(claimPath);
      claimPath = undefined;
      return false;
    }
    assertSameFile(stat, current);
    assertSafeLockFile(current, policy.effectiveUid(), 256, 2);
    await rm(lockPath);
    const retired = await policy.lockStat(claimPath);
    assertSameFile(claimed, retired);
    assertSafeLockFile(retired, policy.effectiveUid(), 256, 1);
    await rm(claimPath);
    claimPath = undefined;
    return true;
  } catch (error) {
    if (claimPath !== undefined && sourcePath !== undefined) {
      await restoreClaimedGeneration(policy, claimPath, sourcePath, lockPath).catch(() => undefined);
    }
    if (error instanceof LockGenerationChangedError || isNodeError(error, "ENOENT")) return false;
    if (error instanceof ApprovalProviderError) throw error;
    throw sessionError();
  }
}

function lockGenerationName(policy: SessionPolicy): string {
  const nonce = Buffer.from(safeLockOwner(policy.randomName()), "utf8").toString("base64url");
  return `${artifacts.lock}.generation-${nonce}`;
}

function lockClaimPath(
  policy: SessionPolicy,
  generationName: string,
  kind: "release" | "takeover"
): string {
  const nonce = Buffer.from(safeLockOwner(policy.randomName()), "utf8").toString("base64url");
  return join(policy.profileDir, `${generationName}.${kind}-${process.pid}-${nonce}`);
}

function serializeLockMarker(marker: LockMarker): string {
  return JSON.stringify({ generation: marker.generationName, ownerPid: marker.ownerPid });
}

function parseLockMarker(value: string): LockMarker {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw sessionError();
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw sessionError();
  const record = parsed as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  if (keys.length !== 2 || keys[0] !== "generation" || keys[1] !== "ownerPid") throw sessionError();
  const generationName = record.generation;
  const ownerPid = record.ownerPid;
  if (typeof generationName !== "string" || !isLockGenerationName(generationName)) throw sessionError();
  if (!isProcessId(ownerPid)) throw sessionError();
  return { generationName, ownerPid };
}

function parseLockClaimName(
  generationName: string,
  value: string
): Readonly<{ claimantPid: number }> | undefined {
  const suffix = value.slice(generationName.length + 1);
  const match = /^(?:release|takeover)-([1-9][0-9]{0,9})-[A-Za-z0-9_-]{2,86}$/u.exec(suffix);
  if (match === null) return undefined;
  const claimantPid = Number(match[1]);
  return isProcessId(claimantPid) ? { claimantPid } : undefined;
}

function parseLockArtifactName(
  value: string
): Readonly<{ generationName: string; claimantPid?: number }> | undefined {
  const match = /^(\.approval-refresh\.lock\.generation-[A-Za-z0-9_-]{2,86})(?:\.(?:release|takeover)-([1-9][0-9]{0,9})-[A-Za-z0-9_-]{2,86})?$/u.exec(value);
  if (match === null) return undefined;
  const generationName = match[1];
  if (generationName === undefined) return undefined;
  const pidText = match[2];
  if (pidText === undefined) return { generationName };
  const claimantPid = Number(pidText);
  return isProcessId(claimantPid) ? { generationName, claimantPid } : undefined;
}

function isLockGenerationName(value: string): boolean {
  return /^\.approval-refresh\.lock\.generation-[A-Za-z0-9_-]{2,86}$/u.test(value);
}

function isProcessId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value <= 2_147_483_647;
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (isNodeError(error, "ESRCH")) return false;
    if (isNodeError(error, "EPERM")) return true;
    throw sessionError();
  }
}

async function readLockMarker(
  policy: SessionPolicy,
  lockPath: string,
  expected: Stats,
  expectedLinks = 2
): Promise<LockMarker> {
  let handle: FileHandle | undefined;
  try {
    handle = await policy.fileOpener(lockPath, constants.O_RDONLY | noFollow);
    const opened = await handle.stat();
    if (!sameFile(expected, opened)) throw new LockGenerationChangedError();
    assertSafeLockMarkerSnapshot(opened, policy.effectiveUid(), 256, expectedLinks);
    const bytes = await handle.readFile();
    const final = await handle.stat();
    assertSameFile(opened, final);
    assertSafeLockMarkerSnapshot(final, policy.effectiveUid(), 256, expectedLinks);
    const value = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return parseLockMarker(value);
  } catch (error) {
    if (error instanceof LockGenerationChangedError) throw error;
    if (isNodeError(error, "ENOENT")) throw error;
    if (error instanceof ApprovalProviderError) throw error;
    throw sessionError();
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

async function cleanupRetiredLockArtifacts(policy: SessionPolicy): Promise<void> {
  const entries = (await readdir(policy.profileDir)).filter((name) =>
    name.startsWith(`${artifacts.lock}.generation-`)
  );
  if (entries.length > 256) throw sessionError();
  for (const name of entries) {
    const artifact = parseLockArtifactName(name);
    if (artifact === undefined) throw sessionError();
    const path = join(policy.profileDir, name);
    let stat: Stats;
    try {
      stat = await policy.lockStat(path);
    } catch (error) {
      if (error instanceof LockGenerationChangedError || isNodeError(error, "ENOENT")) continue;
      throw error;
    }
    assertSafeLockFile(stat, policy.effectiveUid(), 256, Number(stat.nlink));
    if (Number(stat.nlink) === 2) continue;
    if (Number(stat.nlink) !== 1) throw sessionError();
    let marker: LockMarker;
    try {
      marker = await readLockMarker(policy, path, stat, 1);
    } catch (error) {
      if (error instanceof LockGenerationChangedError || isNodeError(error, "ENOENT")) continue;
      throw error;
    }
    if (marker.generationName !== artifact.generationName) throw sessionError();
    const claimantPid = artifact.claimantPid ?? marker.ownerPid;
    if (await policy.processAlive(claimantPid)) continue;
    let current: Stats;
    try {
      current = await policy.lockStat(path);
    } catch (error) {
      if (isNodeError(error, "ENOENT")) continue;
      throw error;
    }
    assertSameFile(stat, current);
    assertSafeLockFile(current, policy.effectiveUid(), 256, 1);
    await rm(path);
  }
}

async function findLockSidecar(
  policy: SessionPolicy,
  lock: Stats,
  marker: LockMarker
): Promise<LockSidecar | undefined> {
  const generationPath = join(policy.profileDir, marker.generationName);
  try {
    const generation = await policy.lockStat(generationPath);
    if (!sameFile(lock, generation)) throw sessionError();
    assertSafeLockFile(generation, policy.effectiveUid(), 256, 2);
    return { path: generationPath, claimantPid: marker.ownerPid };
  } catch (error) {
    if (!isNodeError(error, "ENOENT")) throw error;
  }

  const entries = await readdir(policy.profileDir);
  const prefix = `${marker.generationName}.`;
  const matches = entries.flatMap((name) => {
    if (!name.startsWith(prefix)) return [];
    const claim = parseLockClaimName(marker.generationName, name);
    return claim === undefined ? [] : [{ name, claimantPid: claim.claimantPid }];
  });
  const matching: LockSidecar[] = [];
  for (const match of matches) {
    const path = join(policy.profileDir, match.name);
    const claim = await policy.lockStat(path);
    if (sameFile(lock, claim)) {
      if (Number(claim.nlink) === 1) return undefined;
      assertSafeLockFile(claim, policy.effectiveUid(), 256, 2);
      matching.push({ path, claimantPid: match.claimantPid });
    }
  }
  if (matching.length > 1) throw sessionError();
  return matching[0];
}

async function restoreClaimedGeneration(
  policy: SessionPolicy,
  takeoverPath: string,
  generationPath: string,
  lockPath: string
): Promise<void> {
  const isolated = await policy.lockStat(takeoverPath);
  try {
    const current = await policy.lockStat(lockPath);
    if (sameFile(isolated, current)) {
      await rename(takeoverPath, generationPath);
      return;
    }
  } catch (error) {
    if (!isNodeError(error, "ENOENT")) throw error;
  }
  await rm(takeoverPath);
}

async function assertPathMissing(path: string): Promise<void> {
  try {
    await lstat(path);
    throw sessionError();
  } catch (error) {
    if (!isNodeError(error, "ENOENT")) throw error;
  }
}

async function rotatePair(
  policy: SessionPolicy,
  current: ProfileSnapshot,
  nextAccess: string,
  nextRefresh: string
): Promise<void> {
  await cleanupRotationArtifacts(policy);
  await writeSyncedFile(policy, artifacts.accessBackup, current.accessToken);
  await writeSyncedFile(policy, artifacts.refreshBackup, current.refreshToken);

  let accessStage: FileHandle | undefined;
  let refreshStage: FileHandle | undefined;
  try {
    accessStage = await createStage(policy, artifacts.accessStage, nextAccess);
    refreshStage = await createStage(policy, artifacts.refreshStage, nextRefresh);
    await inject(policy, "after-stage-write");
    await accessStage.sync();
    await refreshStage.sync();
    await inject(policy, "after-file-fsync");
  } finally {
    await accessStage?.close().catch(() => undefined);
    await refreshStage?.close().catch(() => undefined);
  }

  await writeJournal(policy, "STAGED");
  await syncProfileDirectory(policy);
  await rename(join(policy.profileDir, artifacts.accessStage), join(policy.profileDir, profileEntries.access));
  await inject(policy, "after-first-rename");
  await writeJournal(policy, "ACCESS_REPLACED");
  await syncProfileDirectory(policy);
  await rename(join(policy.profileDir, artifacts.refreshStage), join(policy.profileDir, profileEntries.refresh));
  await inject(policy, "after-second-rename");
  await writeJournal(policy, "BOTH_REPLACED");
  await syncProfileDirectory(policy);
  await inject(policy, "after-directory-fsync");

  const committed = await readProfile(policy);
  if (committed.accessToken !== nextAccess || committed.refreshToken !== nextRefresh) throw sessionError();
  await cleanupRotationArtifacts(policy);
  await syncProfileDirectory(policy);
  await inject(policy, "after-cleanup");
}

async function recoverRotation(policy: SessionPolicy): Promise<void> {
  const journalPath = join(policy.profileDir, artifacts.journal);
  if (!(await pathExists(journalPath))) {
    await cleanupRotationArtifacts(policy);
    return;
  }
  const phase = await readSafeEntry(policy, artifacts.journal, 128).catch(() => "INVALID");
  const accessStage = await pathExists(join(policy.profileDir, artifacts.accessStage));
  const refreshStage = await pathExists(join(policy.profileDir, artifacts.refreshStage));
  const validPhase = phase === "STAGED" || phase === "ACCESS_REPLACED" || phase === "BOTH_REPLACED";

  if (validPhase && !accessStage && refreshStage) {
    await rename(join(policy.profileDir, artifacts.refreshStage), join(policy.profileDir, profileEntries.refresh));
    await syncProfileDirectory(policy);
  } else if (!(validPhase && !accessStage && !refreshStage)) {
    await restoreBackups(policy);
  }
  await cleanupRotationArtifacts(policy);
  await syncProfileDirectory(policy);
}

async function restoreBackups(policy: SessionPolicy): Promise<void> {
  const accessBackup = join(policy.profileDir, artifacts.accessBackup);
  const refreshBackup = join(policy.profileDir, artifacts.refreshBackup);
  if (!(await pathExists(accessBackup)) || !(await pathExists(refreshBackup))) throw sessionError();
  await readSafeEntry(policy, artifacts.accessBackup, 16_384);
  await readSafeEntry(policy, artifacts.refreshBackup, 16_384);
  await rename(accessBackup, join(policy.profileDir, profileEntries.access));
  await rename(refreshBackup, join(policy.profileDir, profileEntries.refresh));
  await syncProfileDirectory(policy);
}

async function createStage(policy: SessionPolicy, name: string, value: string): Promise<FileHandle> {
  const handle = await policy.fileOpener(
    join(policy.profileDir, name),
    constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | noFollow,
    0o600
  );
  try {
    await handle.writeFile(value, { encoding: "utf8" });
    assertSafeFile(await handle.stat(), policy.effectiveUid(), 16_384);
    return handle;
  } catch (error) {
    await handle.close().catch(() => undefined);
    throw error;
  }
}

async function writeSyncedFile(policy: SessionPolicy, name: string, value: string): Promise<void> {
  let handle: FileHandle | undefined;
  try {
    handle = await policy.fileOpener(
      join(policy.profileDir, name),
      constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | noFollow,
      0o600
    );
    await handle.writeFile(value, { encoding: "utf8" });
    await handle.sync();
    assertSafeFile(await handle.stat(), policy.effectiveUid(), 16_384);
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

async function writeJournal(policy: SessionPolicy, phase: "STAGED" | "ACCESS_REPLACED" | "BOTH_REPLACED"): Promise<void> {
  await rm(join(policy.profileDir, artifacts.journalNext), { force: true });
  await writeSyncedFile(policy, artifacts.journalNext, phase);
  await rename(join(policy.profileDir, artifacts.journalNext), join(policy.profileDir, artifacts.journal));
}

async function cleanupRotationArtifacts(policy: SessionPolicy): Promise<void> {
  for (const name of rotationArtifactNames) {
    await rm(join(policy.profileDir, name), { force: true });
  }
}

async function syncProfileDirectory(policy: SessionPolicy): Promise<void> {
  let handle: FileHandle | undefined;
  try {
    handle = await policy.fileOpener(policy.profileDir, constants.O_RDONLY | directoryFlag | noFollow);
    await handle.sync();
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if (isNodeError(error, "ENOENT")) return false;
    throw error;
  }
}

function assertSafeDirectory(stat: Awaited<ReturnType<typeof lstat>>, uid: number): void {
  const mode = Number(stat.mode);
  if (!stat.isDirectory() || stat.isSymbolicLink() || Number(stat.uid) !== uid || (mode & 0o077) !== 0) {
    throw sessionError();
  }
  if ((mode & 0o500) !== 0o500) throw sessionError();
}

function assertSafeFile(stat: Awaited<ReturnType<FileHandle["stat"]>>, uid: number, maxBytes: number): void {
  assertSafeRegularFile(stat, uid, maxBytes);
  if (Number(stat.nlink) !== 1) throw sessionError();
}

function assertSafeLockFile(
  stat: Awaited<ReturnType<FileHandle["stat"]>>,
  uid: number,
  maxBytes: number,
  expectedLinks: number
): void {
  assertSafeRegularFile(stat, uid, maxBytes);
  if (Number(stat.nlink) !== expectedLinks) throw sessionError();
}

function assertSafeLockMarkerSnapshot(
  stat: Awaited<ReturnType<FileHandle["stat"]>>,
  uid: number,
  maxBytes: number,
  expectedLinks: number
): void {
  assertSafeRegularFile(stat, uid, maxBytes);
  const actualLinks = Number(stat.nlink);
  if (actualLinks === expectedLinks) return;
  if (actualLinks < expectedLinks || (expectedLinks === 1 && actualLinks === 2)) {
    throw new LockGenerationChangedError();
  }
  throw sessionError();
}

function assertSafeRegularFile(
  stat: Awaited<ReturnType<FileHandle["stat"]>>,
  uid: number,
  maxBytes: number
): void {
  const mode = Number(stat.mode);
  const size = Number(stat.size);
  if (
    !stat.isFile() ||
    stat.isSymbolicLink() ||
    Number(stat.uid) !== uid ||
    (mode & 0o077) !== 0 ||
    (mode & 0o400) !== 0o400 ||
    size < 0 ||
    size > maxBytes
  ) {
    throw sessionError();
  }
}

function assertLockIdentity(
  stat: Pick<Awaited<ReturnType<typeof lstat>>, "dev" | "ino">,
  owned: Pick<OwnedProfileLock, "dev" | "ino">
): void {
  if (stat.dev !== owned.dev || stat.ino !== owned.ino) throw sessionError();
}

function sameFile(
  first: Pick<Awaited<ReturnType<typeof lstat>>, "dev" | "ino">,
  second: Pick<Awaited<ReturnType<typeof lstat>>, "dev" | "ino">
): boolean {
  return first.dev === second.dev && first.ino === second.ino;
}

function assertSameFile(
  first: Pick<Awaited<ReturnType<typeof lstat>>, "dev" | "ino">,
  second: Pick<Awaited<ReturnType<typeof lstat>>, "dev" | "ino">
): void {
  if (first.dev !== second.dev || first.ino !== second.ino) throw sessionError();
}

function assertSafeText(value: string, min: number, max: number): void {
  if (value.length < min || value.length > max || /[\u0000-\u001f\u007f]/u.test(value)) throw sessionError();
}

function safeLockOwner(value: string): string {
  assertSafeText(value, 1, 64);
  return value;
}

function validateToken(value: string): void {
  assertSafeText(value, 1, 16_384);
  if (/\s/u.test(value)) throw sessionError();
}

function parseJwtExpiry(token: string): number {
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some((part) => part.length === 0)) throw sessionError();
  try {
    const payload = JSON.parse(Buffer.from(parts[1] ?? "", "base64url").toString("utf8")) as unknown;
    if (typeof payload !== "object" || payload === null || Array.isArray(payload)) throw sessionError();
    const exp = (payload as Record<string, unknown>).exp;
    if (typeof exp !== "number" || !Number.isSafeInteger(exp) || exp <= 0) throw sessionError();
    const expiry = exp * 1_000;
    if (!Number.isSafeInteger(expiry)) throw sessionError();
    return expiry;
  } catch (error) {
    if (error instanceof ApprovalProviderError) throw error;
    throw sessionError();
  }
}

function normalizeSessionBaseUrl(value: string): string {
  assertSafeText(value, 1, 2_048);
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw sessionError();
  }
  const loopback = url.hostname === "localhost" || url.hostname === "::1" || /^127(?:[.][0-9]{1,3}){3}$/u.test(url.hostname);
  if (
    (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) ||
    url.username !== "" ||
    url.password !== "" ||
    url.search !== "" ||
    url.hash !== ""
  ) {
    throw sessionError();
  }
  url.pathname = url.pathname.replace(/\/+$/u, "");
  return url.toString().replace(/\/$/u, "");
}

function assertExpectedOwner(value: string): void {
  if (typeof value !== "string" || value.length < 1 || value.length > 256 || /[\u0000-\u001f\u007f]/u.test(value)) {
    throw new ApprovalProviderError("APPROVAL_OWNER_MISMATCH");
  }
}

function sessionView(profile: ProfileSnapshot, verifiedSubject: string): NyxApprovalSessionView {
  return {
    verifiedSubject,
    expiresAt: new Date(profile.expiresAtMs).toISOString(),
    baseUrl: profile.baseUrl
  };
}

async function inject(policy: SessionPolicy, point: NyxApprovalRotationFailpoint): Promise<void> {
  await policy.faultInjector?.(point);
}

function positiveInteger(value: number): number {
  if (!Number.isSafeInteger(value) || value <= 0) throw sessionError();
  return value;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isNodeError(error: unknown, code: string): error is NodeJS.ErrnoException {
  return error instanceof Error && (error as NodeJS.ErrnoException).code === code;
}

function sanitizePublicFailure(error: unknown): ApprovalProviderError {
  if (error instanceof ApprovalProviderError) return error;
  return new ApprovalProviderError("APPROVAL_PROVIDER_PROTOCOL_ERROR");
}

function sessionError(): ApprovalProviderError {
  return new ApprovalProviderError("APPROVAL_SESSION_REQUIRED");
}
