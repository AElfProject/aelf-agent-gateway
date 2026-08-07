import { constants, type Stats } from "node:fs";
import { chmod, link, lstat, mkdir, mkdtemp, open, readFile, readdir, rename, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  NyxApprovalClient,
  NyxApprovalCreateInput,
  NyxApprovalListInput
} from "../../src/adapters/nyxid-approval-client.js";
import { NyxApprovalUnauthorizedError } from "../../src/adapters/nyxid-approval-client.js";
import {
  createNyxApprovalSession,
  type NyxApprovalRotationFailpoint
} from "../../src/adapters/nyxid-approval-session.js";

const expectedOwner = "owner-verified";
const baseUrl = "https://nyx.example.test";

function jwt(label: string, expiresAtSeconds: number): string {
  const encoded = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encoded({ alg: "ES256", typ: "JWT" })}.${encoded({ exp: expiresAtSeconds, marker: label })}.${encoded(label)}`;
}

function pair(label: string, expiresAtSeconds: number) {
  return {
    accessToken: jwt(`access-${label}`, expiresAtSeconds),
    refreshToken: jwt(`refresh-${label}`, expiresAtSeconds + 86_400)
  };
}

function fakeClient(overrides: Partial<NyxApprovalClient> = {}): NyxApprovalClient {
  return {
    getCurrentUser: vi.fn(async () => ({ id: expectedOwner })),
    refreshTokens: vi.fn(async () => ({ ...pair("next", 4_102_444_800), expiresInSeconds: 900 })),
    getNotificationSettings: vi.fn(async () => ({ pushEnabled: true, pushDeviceCount: 1 })),
    createApproval: vi.fn(async (_token: string, _input: NyxApprovalCreateInput) => ({
      id: "request-1",
      status: "pending" as const,
      expiresAt: "2031-01-01T00:00:00.000Z"
    })),
    listApprovalRequests: vi.fn(async (_token: string, input: NyxApprovalListInput) => ({
      requests: [],
      total: 0,
      page: input.page,
      perPage: input.perPage
    })),
    getApprovalStatus: vi.fn(async () => ({
      status: "pending" as const,
      expiresAt: "2031-01-01T00:00:00.000Z",
      decidedAt: null,
      decisionChannel: "unknown" as const
    })),
    ...overrides
  };
}

describe("Nyx approval human session", () => {
  let rootDir: string;
  let profileDir: string;
  const nowMs = Date.parse("2030-01-01T00:00:00.000Z");

  async function writeProfile(
    tokens = pair("current", Math.floor(nowMs / 1_000) + 3_600),
    options: { readonly mode?: number; readonly directoryMode?: number; readonly userId?: string } = {}
  ): Promise<void> {
    await mkdir(profileDir, { recursive: true, mode: options.directoryMode ?? 0o700 });
    await chmod(profileDir, options.directoryMode ?? 0o700);
    const entries = {
      access_token: tokens.accessToken,
      refresh_token: tokens.refreshToken,
      base_url: baseUrl,
      user_id: options.userId ?? expectedOwner
    };
    for (const [name, value] of Object.entries(entries)) {
      await writeFile(join(profileDir, name), value, { mode: options.mode ?? 0o600 });
      await chmod(join(profileDir, name), options.mode ?? 0o600);
    }
  }

  async function writeStaleGenerationLock(
    generationName = ".approval-refresh.lock.generation-stale",
    ownerPid = 99_999_999
  ): Promise<Readonly<{ lockPath: string; generationName: string; generationPath: string; marker: string }>> {
    const lockPath = join(profileDir, ".approval-refresh.lock");
    const generationPath = join(profileDir, generationName);
    const marker = JSON.stringify({ generation: generationName, ownerPid });
    await writeFile(generationPath, marker, { mode: 0o600 });
    await link(generationPath, lockPath);
    const stale = new Date(Date.now() - 120_000);
    await utimes(lockPath, stale, stale);
    return { lockPath, generationName, generationPath, marker };
  }

  beforeEach(async () => {
    rootDir = await mkdtemp(join(tmpdir(), "nyx-approval-session-"));
    profileDir = join(rootDir, "profile");
  });

  afterEach(async () => {
    await rm(rootDir, { recursive: true, force: true });
  });

  it("loads through the public owner-proof entry point and returns a sanitized view", async () => {
    await writeProfile();
    const client = fakeClient();
    const session = createNyxApprovalSession({
      profileDir,
      clientFactory: () => client,
      now: () => nowMs
    });

    await expect(session.load(expectedOwner)).resolves.toEqual({
      verifiedSubject: expectedOwner,
      expiresAt: new Date(Math.floor(nowMs / 1_000) * 1_000 + 3_600_000).toISOString(),
      baseUrl
    });
    expect(client.getCurrentUser).toHaveBeenCalledOnce();
  });

  it.each([
    ["missing directory", async () => undefined],
    ["missing token pair member", async () => {
      await writeProfile();
      await rm(join(profileDir, "refresh_token"));
    }],
    ["malformed token", async () => {
      await writeProfile();
      await writeFile(join(profileDir, "access_token"), "not-a-jwt", { mode: 0o600 });
    }],
    ["partial token content", async () => {
      await writeProfile();
      await writeFile(join(profileDir, "refresh_token"), "", { mode: 0o600 });
    }]
  ])("fails closed for a %s", async (_label, arrange) => {
    await arrange();
    const client = fakeClient();
    const session = createNyxApprovalSession({ profileDir, clientFactory: () => client, now: () => nowMs });

    await expect(session.load(expectedOwner)).rejects.toMatchObject({ code: "APPROVAL_SESSION_REQUIRED" });
    expect(client.getCurrentUser).not.toHaveBeenCalled();
  });

  it("rejects symlinked directory and every symlinked profile entry before HTTP", async () => {
    const realDir = join(rootDir, "real-profile");
    profileDir = realDir;
    await writeProfile();
    const client = fakeClient();

    const linkedDir = join(rootDir, "linked-profile");
    await symlink(realDir, linkedDir);
    await expect(
      createNyxApprovalSession({ profileDir: linkedDir, clientFactory: () => client }).load(expectedOwner)
    ).rejects.toMatchObject({ code: "APPROVAL_SESSION_REQUIRED" });

    for (const entry of ["access_token", "refresh_token", "base_url", "user_id"]) {
      const original = join(realDir, entry);
      const target = join(rootDir, `${entry}-target`);
      await writeFile(target, await readFile(original), { mode: 0o600 });
      await rm(original);
      await symlink(target, original);
      await expect(
        createNyxApprovalSession({ profileDir: realDir, clientFactory: () => client }).load(expectedOwner)
      ).rejects.toMatchObject({ code: "APPROVAL_SESSION_REQUIRED" });
      await rm(original);
      await writeFile(original, await readFile(target), { mode: 0o600 });
    }
    expect(client.getCurrentUser).not.toHaveBeenCalled();
  });

  it.each([0o640, 0o644, 0o660, 0o666])("rejects weak file mode %o", async (mode) => {
    await writeProfile(undefined, { mode });
    const session = createNyxApprovalSession({ profileDir, clientFactory: () => fakeClient() });
    await expect(session.load(expectedOwner)).rejects.toMatchObject({ code: "APPROVAL_SESSION_REQUIRED" });
  });

  it("accepts 0600 or stricter files and rejects weak directories, wrong owners, and non-regular entries", async () => {
    await writeProfile(undefined, { mode: 0o400 });
    await expect(
      createNyxApprovalSession({ profileDir, clientFactory: () => fakeClient(), now: () => nowMs }).load(expectedOwner)
    ).resolves.toMatchObject({ verifiedSubject: expectedOwner });

    await chmod(profileDir, 0o750);
    await expect(
      createNyxApprovalSession({ profileDir, clientFactory: () => fakeClient() }).load(expectedOwner)
    ).rejects.toMatchObject({ code: "APPROVAL_SESSION_REQUIRED" });

    await chmod(profileDir, 0o700);
    await expect(
      createNyxApprovalSession({
        profileDir,
        clientFactory: () => fakeClient(),
        effectiveUid: () => (process.geteuid?.() ?? process.getuid?.() ?? 0) + 1
      }).load(expectedOwner)
    ).rejects.toMatchObject({ code: "APPROVAL_SESSION_REQUIRED" });

    await rm(join(profileDir, "base_url"));
    await mkdir(join(profileDir, "base_url"), { mode: 0o700 });
    await expect(
      createNyxApprovalSession({ profileDir, clientFactory: () => fakeClient() }).load(expectedOwner)
    ).rejects.toMatchObject({ code: "APPROVAL_SESSION_REQUIRED" });
  });

  it("refreshes an expired pair once and makes concurrent waiters re-read the committed generation", async () => {
    const old = pair("old", Math.floor(nowMs / 1_000) - 1);
    const next = pair("new", Math.floor(nowMs / 1_000) + 3_600);
    await writeProfile(old);
    let releaseRefresh: (() => void) | undefined;
    const barrier = new Promise<void>((resolve) => {
      releaseRefresh = resolve;
    });
    const client = fakeClient({
      refreshTokens: vi.fn(async () => {
        await barrier;
        return { ...next, expiresInSeconds: 3_600 };
      })
    });
    const session = createNyxApprovalSession({
      profileDir,
      clientFactory: () => client,
      now: () => nowMs,
      lockRetryMs: 1,
      lockTimeoutMs: 2_000
    });

    const loads = Array.from({ length: 8 }, async () => await session.load(expectedOwner));
    const allLoads = Promise.all(loads);
    void allLoads.catch(() => undefined);
    await vi.waitFor(() => expect(client.refreshTokens).toHaveBeenCalledOnce());
    releaseRefresh?.();
    await expect(allLoads).resolves.toHaveLength(8);
    expect(client.refreshTokens).toHaveBeenCalledOnce();
    expect(await readFile(join(profileDir, "access_token"), "utf8")).toBe(next.accessToken);
    expect(await readFile(join(profileDir, "refresh_token"), "utf8")).toBe(next.refreshToken);
  });

  it("retries when cleanup observes a retired generation that becomes the active lock", async () => {
    const old = pair("old", Math.floor(nowMs / 1_000) - 1);
    const next = pair("new", Math.floor(nowMs / 1_000) + 3_600);
    await writeProfile(old);

    let releaseRefresh: (() => void) | undefined;
    const refreshBarrier = new Promise<void>((resolve) => {
      releaseRefresh = resolve;
    });
    let releaseCleanupInspection: (() => void) | undefined;
    const cleanupInspectionBarrier = new Promise<void>((resolve) => {
      releaseCleanupInspection = resolve;
    });
    let cleanupInspectionObserved: (() => void) | undefined;
    const cleanupInspectionStarted = new Promise<void>((resolve) => {
      cleanupInspectionObserved = resolve;
    });
    let releaseWaiterRead: (() => void) | undefined;
    const waiterReadBarrier = new Promise<void>((resolve) => {
      releaseWaiterRead = resolve;
    });
    let waiterReadObserved: (() => void) | undefined;
    const waiterReadStarted = new Promise<void>((resolve) => {
      waiterReadObserved = resolve;
    });
    let waiterGenerationPath: string | undefined;
    let cleanupInspectionBlocked = false;
    let waiterReadBlocked = false;

    const client = fakeClient({
      refreshTokens: vi.fn(async () => {
        await refreshBarrier;
        return { ...next, expiresInSeconds: 3_600 };
      })
    });
    const session = createNyxApprovalSession({
      profileDir,
      clientFactory: () => client,
      now: () => nowMs,
      lockRetryMs: 1,
      lockTimeoutMs: 2_000,
      fileOpener: async (path, flags, mode) => {
        const handle = await open(path, flags, mode);
        const readOnly = (flags & (constants.O_WRONLY | constants.O_RDWR)) === 0;
        if (readOnly && path === waiterGenerationPath && !cleanupInspectionBlocked) {
          cleanupInspectionBlocked = true;
          cleanupInspectionObserved?.();
          await cleanupInspectionBarrier;
        }
        if (readOnly && path === profileDir && waiterGenerationPath !== undefined && !waiterReadBlocked) {
          const generation = await lstat(waiterGenerationPath).catch(() => undefined);
          if (generation !== undefined && Number(generation.nlink) === 2) {
            waiterReadBlocked = true;
            waiterReadObserved?.();
            await waiterReadBarrier;
          }
        }
        return handle;
      }
    });

    const firstLoad = session.load(expectedOwner);
    await vi.waitFor(() => expect(client.refreshTokens).toHaveBeenCalledOnce());
    const waitingLoad = session.load(expectedOwner);
    for (let attempt = 0; attempt < 200 && waiterGenerationPath === undefined; attempt += 1) {
      const entries = await readdir(profileDir);
      for (const name of entries.filter((entry) => /^\.approval-refresh\.lock\.generation-[^.]+$/u.test(entry))) {
        const path = join(profileDir, name);
        const stat = await lstat(path);
        if (Number(stat.nlink) === 1) waiterGenerationPath = path;
      }
      if (waiterGenerationPath === undefined) await new Promise((resolve) => setTimeout(resolve, 1));
    }
    expect(waiterGenerationPath).toBeDefined();

    const cleanupLoad = session.load(expectedOwner);
    const allLoads = Promise.all([firstLoad, waitingLoad, cleanupLoad]);
    void allLoads.catch(() => undefined);
    await cleanupInspectionStarted;
    releaseRefresh?.();
    await waiterReadStarted;
    releaseCleanupInspection?.();
    await new Promise((resolve) => setTimeout(resolve, 25));
    releaseWaiterRead?.();

    await expect(allLoads).resolves.toHaveLength(3);
    expect(client.refreshTokens).toHaveBeenCalledOnce();
  });

  it("fails closed when a retired generation gains unexplained links during marker read", async () => {
    await writeProfile();
    const generationName = ".approval-refresh.lock.generation-link-race";
    const generationPath = join(profileDir, generationName);
    await writeFile(
      generationPath,
      JSON.stringify({ generation: generationName, ownerPid: 99_999_999 }),
      { mode: 0o600 }
    );
    let linked = false;
    const client = fakeClient();
    const session = createNyxApprovalSession({
      profileDir,
      clientFactory: () => client,
      now: () => nowMs,
      fileOpener: async (path, flags, mode) => {
        if (path === generationPath && !linked) {
          linked = true;
          await link(generationPath, join(profileDir, "unexpected-link-1"));
          await link(generationPath, join(profileDir, "unexpected-link-2"));
        }
        return await open(path, flags, mode);
      }
    });

    await expect(session.load(expectedOwner)).rejects.toMatchObject({
      code: "APPROVAL_SESSION_REQUIRED"
    });
    expect(linked).toBe(true);
    expect(client.getCurrentUser).not.toHaveBeenCalled();
  });

  it("fences a delayed stale-lock contender while a fresh owner and third contender refresh", async () => {
    const old = pair("old", Math.floor(nowMs / 1_000) - 1);
    const next = pair("new", Math.floor(nowMs / 1_000) + 3_600);
    await writeProfile(old);
    const {
      lockPath,
      generationPath: staleGenerationPath
    } = await writeStaleGenerationLock();

    let releaseDelayedInspection: (() => void) | undefined;
    const delayedInspection = new Promise<void>((resolve) => {
      releaseDelayedInspection = resolve;
    });
    let delayedContenderInspected: (() => void) | undefined;
    const inspectionObserved = new Promise<void>((resolve) => {
      delayedContenderInspected = resolve;
    });
    let releaseRefresh: (() => void) | undefined;
    const refreshBarrier = new Promise<void>((resolve) => {
      releaseRefresh = resolve;
    });
    let activeRefreshes = 0;
    let maxActiveRefreshes = 0;
    const refreshTokens = vi.fn(async () => {
      activeRefreshes += 1;
      maxActiveRefreshes = Math.max(maxActiveRefreshes, activeRefreshes);
      await refreshBarrier;
      activeRefreshes -= 1;
      return { ...next, expiresInSeconds: 3_600 };
    });
    const client = fakeClient({ refreshTokens });
    let delayedOnce = false;
    const delayed = createNyxApprovalSession({
      profileDir,
      clientFactory: () => client,
      now: () => nowMs,
      lockRetryMs: 1,
      lockTimeoutMs: 10_000,
      lockStaleMs: 60_000,
      lockStat: async (path: string) => {
        const stat = await lstat(path);
        if (path === staleGenerationPath && !delayedOnce) {
          delayedOnce = true;
          delayedContenderInspected?.();
          await delayedInspection;
        }
        return stat;
      }
    });
    const freshOwner = createNyxApprovalSession({
      profileDir,
      clientFactory: () => client,
      now: () => nowMs,
      lockRetryMs: 1,
      lockTimeoutMs: 2_000,
      lockStaleMs: 60_000
    });
    const third = createNyxApprovalSession({
      profileDir,
      clientFactory: () => client,
      now: () => nowMs,
      lockRetryMs: 1,
      lockTimeoutMs: 2_000,
      lockStaleMs: 60_000
    });

    const delayedLoad = delayed.load(expectedOwner);
    void delayedLoad.catch(() => undefined);
    await inspectionObserved;
    const freshLoad = freshOwner.load(expectedOwner);
    void freshLoad.catch(() => undefined);
    await vi.waitFor(() => expect(refreshTokens).toHaveBeenCalledOnce());
    const thirdLoad = third.load(expectedOwner);
    void thirdLoad.catch(() => undefined);
    releaseDelayedInspection?.();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(maxActiveRefreshes).toBe(1);
    expect(refreshTokens).toHaveBeenCalledOnce();

    releaseRefresh?.();
    await expect(Promise.all([delayedLoad, freshLoad, thirdLoad])).resolves.toHaveLength(3);
    expect(refreshTokens).toHaveBeenCalledOnce();
    expect(maxActiveRefreshes).toBe(1);
    expect((await readdir(profileDir)).filter((name) => name.includes(".approval-refresh.lock"))).toEqual([]);
  });

  it("does not let a delayed releaser delete a successor generation", async () => {
    await writeProfile();
    const lockPath = join(profileDir, ".approval-refresh.lock");
    const next = pair("release-race", Math.floor(nowMs / 1_000) + 7_200);
    let releaseOwnerValidation: (() => void) | undefined;
    const ownerValidationBarrier = new Promise<void>((resolve) => {
      releaseOwnerValidation = resolve;
    });
    let ownerValidationPaused: (() => void) | undefined;
    const ownerValidationObserved = new Promise<void>((resolve) => {
      ownerValidationPaused = resolve;
    });
    let releaseSuccessorRefresh: (() => void) | undefined;
    const successorRefreshBarrier = new Promise<void>((resolve) => {
      releaseSuccessorRefresh = resolve;
    });
    let secondRefreshStarted: (() => void) | undefined;
    const secondRefreshObserved = new Promise<void>((resolve) => {
      secondRefreshStarted = resolve;
    });
    let refreshCalls = 0;
    let activeRefreshes = 0;
    let maxActiveRefreshes = 0;
    const refreshTokens = vi.fn(async () => {
      refreshCalls += 1;
      activeRefreshes += 1;
      maxActiveRefreshes = Math.max(maxActiveRefreshes, activeRefreshes);
      if (refreshCalls === 2) secondRefreshStarted?.();
      if (refreshCalls >= 2) await successorRefreshBarrier;
      activeRefreshes -= 1;
      return { ...next, expiresInSeconds: 7_200 };
    });
    const client = fakeClient({ refreshTokens });
    let ownerLockStats = 0;
    const owner = createNyxApprovalSession({
      profileDir,
      clientFactory: () => client,
      now: () => nowMs,
      lockRetryMs: 1,
      lockTimeoutMs: 2_000,
      lockStaleMs: 5,
      lockStat: async (path: string) => {
        if (path === lockPath && ++ownerLockStats === 2) {
          const stale = new Date(Date.now() - 120_000);
          await utimes(lockPath, stale, stale);
          const stat = await lstat(lockPath);
          ownerValidationPaused?.();
          await ownerValidationBarrier;
          return stat;
        }
        return await lstat(path);
      }
    });
    const successor = createNyxApprovalSession({
      profileDir,
      clientFactory: () => client,
      now: () => nowMs,
      lockRetryMs: 1,
      lockTimeoutMs: 10_000,
      lockStaleMs: 5
    });
    const third = createNyxApprovalSession({
      profileDir,
      clientFactory: () => client,
      now: () => nowMs,
      lockRetryMs: 1,
      lockTimeoutMs: 10_000,
      lockStaleMs: 5
    });

    const ownerRefresh = owner.refresh(expectedOwner);
    void ownerRefresh.catch(() => undefined);
    await ownerValidationObserved;
    const successorRefresh = successor.refresh(expectedOwner);
    const thirdRefresh = third.refresh(expectedOwner);
    void successorRefresh.catch(() => undefined);
    void thirdRefresh.catch(() => undefined);
    let assertionFailure: unknown;
    try {
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(refreshTokens).toHaveBeenCalledOnce();
      releaseOwnerValidation?.();
      await expect(ownerRefresh).resolves.toMatchObject({ verifiedSubject: expectedOwner });
      const secondStarted = await Promise.race([
        secondRefreshObserved.then(() => true),
        new Promise<false>((resolve) => setTimeout(() => resolve(false), 2_000))
      ]);
      if (!secondStarted) {
        throw new Error("second refresh did not start after the original owner released its claim");
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(maxActiveRefreshes).toBe(1);
      expect(refreshTokens).toHaveBeenCalledTimes(2);
    } catch (error) {
      assertionFailure = error;
    } finally {
      releaseOwnerValidation?.();
      releaseSuccessorRefresh?.();
    }

    const results = await Promise.allSettled([ownerRefresh, successorRefresh, thirdRefresh]);
    if (assertionFailure !== undefined) throw assertionFailure;
    expect(results[0]).toMatchObject({ status: "fulfilled" });
    expect(results.slice(1).some((result) => result.status === "fulfilled")).toBe(true);
    for (const result of results.slice(1)) {
      if (result.status === "rejected") {
        expect(result.reason).toMatchObject({ code: "APPROVAL_SESSION_REQUIRED" });
      }
    }
    expect(refreshTokens.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(refreshTokens.mock.calls.length).toBeLessThanOrEqual(3);
    expect(maxActiveRefreshes).toBe(1);
    expect((await readdir(profileDir)).filter((name) => name.includes(".approval-refresh.lock"))).toEqual([]);
  });

  it("bounds lock acquisition, rejects legacy locks, and recovers a dead owner generation", async () => {
    await writeProfile();
    const lockPath = join(profileDir, ".approval-refresh.lock");
    await writeFile(lockPath, "", { mode: 0o600 });
    const lockNow = new Date();
    await utimes(lockPath, lockNow, lockNow);
    const session = createNyxApprovalSession({
      profileDir,
      clientFactory: () => fakeClient(),
      now: () => nowMs,
      lockRetryMs: 1,
      lockTimeoutMs: 5,
      lockStaleMs: 60_000
    });
    await expect(session.refresh(expectedOwner)).rejects.toMatchObject({ code: "APPROVAL_SESSION_REQUIRED" });

    const stale = new Date(Date.now() - 120_000);
    await utimes(lockPath, stale, stale);
    await expect(session.refresh(expectedOwner)).rejects.toMatchObject({ code: "APPROVAL_SESSION_REQUIRED" });
    expect(await readFile(lockPath, "utf8")).toBe("");

    await rm(lockPath);
    await writeStaleGenerationLock();
    const recovering = createNyxApprovalSession({
      profileDir,
      clientFactory: () => fakeClient(),
      now: () => nowMs,
      lockRetryMs: 1,
      lockTimeoutMs: 100,
      lockStaleMs: 60_000
    });
    await expect(recovering.refresh(expectedOwner)).resolves.toMatchObject({ verifiedSubject: expectedOwner });
  });

  it.each(["release", "takeover"] as const)("recovers a dead %s claim without exposing an unlocked window", async (kind) => {
    await writeProfile();
    const { generationName, generationPath } = await writeStaleGenerationLock();
    const crashedClaimPath = join(profileDir, `${generationName}.${kind}-99999998-crashed`);
    await rename(generationPath, crashedClaimPath);
    const session = createNyxApprovalSession({
      profileDir,
      clientFactory: () => fakeClient(),
      now: () => nowMs,
      lockRetryMs: 1,
      lockTimeoutMs: 100,
      lockStaleMs: 60_000
    });

    await expect(session.load(expectedOwner)).resolves.toMatchObject({ verifiedSubject: expectedOwner });
    expect((await readdir(profileDir)).filter((name) => name.includes(".approval-refresh.lock"))).toEqual([]);
  });

  it.each(["prepared", "release", "takeover"] as const)("removes a retired dead %s artifact without touching a new lock", async (kind) => {
    await writeProfile();
    const { lockPath, generationName, generationPath } = await writeStaleGenerationLock();
    await rm(lockPath);
    if (kind !== "prepared") {
      await rename(generationPath, join(profileDir, `${generationName}.${kind}-99999998-retired`));
    }
    const session = createNyxApprovalSession({
      profileDir,
      clientFactory: () => fakeClient(),
      now: () => nowMs
    });

    await expect(session.load(expectedOwner)).resolves.toMatchObject({ verifiedSubject: expectedOwner });
    expect((await readdir(profileDir)).filter((name) => name.includes(".approval-refresh.lock"))).toEqual([]);
  });

  it.each(["stat", "open", "restat"] as const)("continues when a retired artifact disappears during %s", async (phase) => {
    await writeProfile();
    const generationName = `.approval-refresh.lock.generation-retired-${phase}`;
    const artifactPath = join(profileDir, generationName);
    const marker = JSON.stringify({ generation: generationName, ownerPid: 99_999_999 });
    await writeFile(artifactPath, marker, { mode: 0o600 });
    let artifactStats = 0;
    const session = createNyxApprovalSession({
      profileDir,
      clientFactory: () => fakeClient(),
      now: () => nowMs,
      lockStat: async (path: string) => {
        if (path === artifactPath) {
          artifactStats += 1;
          if ((phase === "stat" && artifactStats === 1) || (phase === "restat" && artifactStats === 2)) {
            await rm(path);
          }
        }
        return await lstat(path);
      },
      fileOpener: async (path: string, flags: number, mode?: number) => {
        if (phase === "open" && path === artifactPath) await rm(path);
        return await open(path, flags, mode);
      }
    });

    await expect(session.load(expectedOwner)).resolves.toMatchObject({ verifiedSubject: expectedOwner });
    expect((await readdir(profileDir)).filter((name) => name.includes(".approval-refresh.lock"))).toEqual([]);
  });

  it("bounds retired artifact enumeration", async () => {
    await writeProfile();
    await Promise.all(Array.from({ length: 257 }, async (_value, index) => {
      await writeFile(
        join(profileDir, `.approval-refresh.lock.generation-overflow-${index}`),
        "invalid-but-never-read",
        { mode: 0o600 }
      );
    }));
    const client = fakeClient();

    await expect(createNyxApprovalSession({
      profileDir,
      clientFactory: () => client,
      now: () => nowMs
    }).load(expectedOwner)).rejects.toMatchObject({ code: "APPROVAL_SESSION_REQUIRED" });
    expect(client.getCurrentUser).not.toHaveBeenCalled();
  });

  it.each(["stat", "open", "restat"] as const)("fails closed when retired artifact %s cannot be inspected", async (phase) => {
    await writeProfile();
    const generationName = `.approval-refresh.lock.generation-${phase}-error`;
    const artifactPath = join(profileDir, generationName);
    await writeFile(
      artifactPath,
      JSON.stringify({ generation: generationName, ownerPid: 99_999_999 }),
      { mode: 0o600 }
    );
    const client = fakeClient();
    let artifactStats = 0;

    await expect(createNyxApprovalSession({
      profileDir,
      clientFactory: () => client,
      now: () => nowMs,
      lockStat: async (path: string) => {
        if (path === artifactPath) {
          artifactStats += 1;
          if ((phase === "stat" && artifactStats === 1) || (phase === "restat" && artifactStats === 2)) {
            throw Object.assign(new Error("synthetic artifact stat failure"), { code: "EIO" });
          }
        }
        return await lstat(path);
      },
      fileOpener: async (path: string, flags: number, mode?: number) => {
        if (phase === "open" && path === artifactPath) {
          throw Object.assign(new Error("synthetic artifact open failure"), { code: "EIO" });
        }
        return await open(path, flags, mode);
      }
    }).load(expectedOwner)).rejects.toMatchObject({
      code: expect.stringMatching(/^APPROVAL_(?:SESSION_REQUIRED|PROVIDER_PROTOCOL_ERROR)$/u)
    });
    expect(client.getCurrentUser).not.toHaveBeenCalled();
  });

  it("rejects unsafe contended lock artifacts before HTTP", async () => {
    await writeProfile();
    const lockPath = join(profileDir, ".approval-refresh.lock");
    const extraPaths = [join(profileDir, "lock-extra-1"), join(profileDir, "lock-extra-2")];
    const actualUid = process.geteuid?.() ?? process.getuid?.() ?? 0;
    const cases: ReadonlyArray<Readonly<{
      name: string;
      arrange: () => Promise<void>;
      lockStat?: (path: string) => Promise<Stats>;
    }>> = [
      {
        name: "symlink",
        arrange: async () => {
          await writeFile(extraPaths[0]!, "target", { mode: 0o600 });
          await symlink(extraPaths[0]!, lockPath);
        }
      },
      {
        name: "weak mode",
        arrange: async () => {
          await writeFile(lockPath, "weak", { mode: 0o644 });
          await chmod(lockPath, 0o644);
        }
      },
      {
        name: "non-regular",
        arrange: async () => {
          await mkdir(lockPath, { mode: 0o700 });
        }
      },
      {
        name: "oversized",
        arrange: async () => {
          await writeFile(lockPath, "x".repeat(161), { mode: 0o600 });
        }
      },
      {
        name: "multiply linked",
        arrange: async () => {
          await writeFile(lockPath, "linked", { mode: 0o600 });
          await link(lockPath, extraPaths[0]!);
          await link(lockPath, extraPaths[1]!);
        }
      },
      {
        name: "wrong owner",
        arrange: async () => {
          await writeFile(lockPath, "wrong-owner", { mode: 0o600 });
        },
        lockStat: async (path: string) => {
          const stat = await lstat(path);
          if (path !== lockPath) return stat;
          return new Proxy(stat, {
            get(target, property) {
              if (property === "uid") return actualUid + 1;
              const value = Reflect.get(target, property, target);
              return typeof value === "function" ? value.bind(target) : value;
            }
          });
        }
      }
    ];

    for (const testCase of cases) {
      await testCase.arrange();
      const client = fakeClient();
      const session = createNyxApprovalSession({
        profileDir,
        clientFactory: () => client,
        now: () => nowMs,
        lockRetryMs: 1,
        lockTimeoutMs: 10,
        ...(testCase.lockStat === undefined ? {} : { lockStat: testCase.lockStat })
      });
      await expect(session.load(expectedOwner), testCase.name).rejects.toMatchObject({
        code: "APPROVAL_SESSION_REQUIRED"
      });
      expect(client.getCurrentUser, testCase.name).not.toHaveBeenCalled();
      await rm(lockPath, { recursive: true, force: true });
      await Promise.all(extraPaths.map(async (path) => await rm(path, { force: true })));
      expect(
        (await readdir(profileDir)).filter((name) => name.includes(".approval-refresh.lock.generation-")),
        testCase.name
      ).toEqual([]);
    }
  });

  it("retries when a contended lock is unlinked during stale-lock inspection", async () => {
    await writeProfile();
    const lockPath = join(profileDir, ".approval-refresh.lock");
    await writeFile(lockPath, "other-lock-owner", { mode: 0o600 });
    let observedUnlink = false;
    const session = createNyxApprovalSession({
      profileDir,
      clientFactory: () => fakeClient(),
      now: () => nowMs,
      lockRetryMs: 1,
      lockTimeoutMs: 100,
      lockStat: async (path: string) => {
        const stat = await lstat(path);
        if (path === lockPath && !observedUnlink) {
          observedUnlink = true;
          await rm(path);
          return new Proxy(stat, {
            get(target, property) {
              if (property === "nlink") return 0;
              const value = Reflect.get(target, property, target);
              return typeof value === "function" ? value.bind(target) : value;
            }
          });
        }
        return stat;
      }
    });

    await expect(session.refresh(expectedOwner)).resolves.toMatchObject({ verifiedSubject: expectedOwner });
    expect(observedUnlink).toBe(true);
  });

  it("retries when lstat observes the released inode with one remaining sidecar link", async () => {
    await writeProfile();
    const { lockPath } = await writeStaleGenerationLock();
    let observedReleaseSnapshot = false;
    const session = createNyxApprovalSession({
      profileDir,
      clientFactory: () => fakeClient(),
      now: () => nowMs,
      lockRetryMs: 1,
      lockTimeoutMs: 100,
      lockStat: async (path: string) => {
        const stat = await lstat(path);
        if (path === lockPath && !observedReleaseSnapshot) {
          observedReleaseSnapshot = true;
          await rm(path);
          return new Proxy(stat, {
            get(target, property) {
              if (property === "nlink") return 1;
              const value = Reflect.get(target, property, target);
              return typeof value === "function" ? value.bind(target) : value;
            }
          });
        }
        return stat;
      }
    });

    await expect(session.refresh(expectedOwner)).resolves.toMatchObject({ verifiedSubject: expectedOwner });
    expect(observedReleaseSnapshot).toBe(true);
  });

  it.each([
    ["opened", 1],
    ["final", 2]
  ] as const)("retries when the lock link count drops before the %s marker stat", async (_label, dropAtStat) => {
    await writeProfile();
    const { lockPath } = await writeStaleGenerationLock();
    let markerStats = 0;
    const client = fakeClient();
    const session = createNyxApprovalSession({
      profileDir,
      clientFactory: () => client,
      now: () => nowMs,
      lockRetryMs: 1,
      lockTimeoutMs: 100,
      lockStaleMs: 5,
      fileOpener: async (path: string, flags: number, mode?: number) => {
        const handle = await open(path, flags, mode);
        if (path !== lockPath) return handle;
        return new Proxy(handle, {
          get(target, property) {
            if (property === "stat") {
              return async () => {
                markerStats += 1;
                if (markerStats === dropAtStat) await rm(lockPath);
                return await target.stat();
              };
            }
            const value = Reflect.get(target, property, target);
            return typeof value === "function" ? value.bind(target) : value;
          }
        });
      }
    });

    await expect(session.load(expectedOwner)).resolves.toMatchObject({ verifiedSubject: expectedOwner });
    expect(markerStats).toBeGreaterThanOrEqual(dropAtStat);
    await expect(createNyxApprovalSession({
      profileDir,
      clientFactory: () => client,
      now: () => nowMs
    }).load(expectedOwner)).resolves.toMatchObject({ verifiedSubject: expectedOwner });
    expect((await readdir(profileDir)).filter((name) => name.includes(".approval-refresh.lock"))).toEqual([]);
  });

  it("does not read a replacement generation through a stale marker snapshot", async () => {
    await writeProfile();
    const { lockPath } = await writeStaleGenerationLock();
    let replaced = false;
    const client = fakeClient();
    const session = createNyxApprovalSession({
      profileDir,
      clientFactory: () => client,
      now: () => nowMs,
      lockRetryMs: 1,
      lockTimeoutMs: 20,
      lockStaleMs: 5,
      fileOpener: async (path: string, flags: number, mode?: number) => {
        if (path === lockPath && !replaced) {
          replaced = true;
          await rm(lockPath);
          await writeFile(lockPath, "fresh-external-generation", { mode: 0o600 });
        }
        return await open(path, flags, mode);
      }
    });

    await expect(session.load(expectedOwner)).rejects.toMatchObject({ code: "APPROVAL_SESSION_REQUIRED" });
    expect(replaced).toBe(true);
    expect(await readFile(lockPath, "utf8")).toBe("fresh-external-generation");
    expect(client.getCurrentUser).not.toHaveBeenCalled();
  });

  it("does not unlink a fresh lock that replaces the stale inode under inspection", async () => {
    await writeProfile();
    const lockPath = join(profileDir, ".approval-refresh.lock");
    await writeFile(lockPath, "stale-lock-owner", { mode: 0o600 });
    const stale = new Date(Date.now() - 120_000);
    await utimes(lockPath, stale, stale);
    let replaced = false;
    const client = fakeClient();
    const session = createNyxApprovalSession({
      profileDir,
      clientFactory: () => client,
      now: () => nowMs,
      lockRetryMs: 1,
      lockTimeoutMs: 10,
      lockStaleMs: 60_000,
      lockStat: async (path: string) => {
        const stat = await lstat(path);
        if (path === lockPath && !replaced) {
          replaced = true;
          await rm(path);
          await writeFile(path, "fresh-lock-owner", { mode: 0o600 });
        }
        return stat;
      }
    });

    await expect(session.refresh(expectedOwner)).rejects.toMatchObject({ code: "APPROVAL_SESSION_REQUIRED" });
    expect(await readFile(lockPath, "utf8")).toBe("fresh-lock-owner");
    expect(client.refreshTokens).not.toHaveBeenCalled();
  });

  it("preserves an external replacement after the generation snapshot", async () => {
    await writeProfile();
    const { lockPath, generationPath } = await writeStaleGenerationLock();
    let generationStats = 0;
    let replacedAfterFinalSnapshot = false;
    const client = fakeClient();
    const session = createNyxApprovalSession({
      profileDir,
      clientFactory: () => client,
      now: () => nowMs,
      lockRetryMs: 1,
      lockTimeoutMs: 10,
      lockStaleMs: 60_000,
      lockStat: async (path: string) => {
        const stat = await lstat(path);
        if (path === generationPath && ++generationStats === 2) {
          replacedAfterFinalSnapshot = true;
          await rm(lockPath);
          await writeFile(lockPath, "fresh-lock-owner", { mode: 0o600 });
        }
        return stat;
      }
    });

    let timeout: NodeJS.Timeout | undefined;
    const outcome = await Promise.race([
      session.refresh(expectedOwner).then(
        () => ({ kind: "resolved" as const }),
        (error: unknown) => ({ kind: "rejected" as const, error })
      ),
      new Promise<{ readonly kind: "timed-out" }>((resolve) => {
        timeout = setTimeout(() => resolve({ kind: "timed-out" }), 500);
      })
    ]);
    clearTimeout(timeout);

    expect(replacedAfterFinalSnapshot).toBe(true);
    expect(outcome).toMatchObject({
      kind: "rejected",
      error: { code: "APPROVAL_SESSION_REQUIRED" }
    });
    expect(await readFile(lockPath, "utf8")).toBe("fresh-lock-owner");
    expect(client.refreshTokens).not.toHaveBeenCalled();
  });

  it("removes its private generation when generation initialization fails", async () => {
    await writeProfile();
    let generationClosed = false;
    const session = createNyxApprovalSession({
      profileDir,
      clientFactory: () => fakeClient(),
      now: () => nowMs,
      randomName: () => "generation-write-failure",
      fileOpener: async (path: string, flags: number, mode?: number) => {
        const handle = await open(path, flags, mode);
        if (!path.includes(".approval-refresh.lock.generation-")) return handle;
        return new Proxy(handle, {
          get(target, property) {
            if (property === "writeFile") {
              return async () => {
                throw Object.assign(new Error("synthetic generation write failure"), { code: "EIO" });
              };
            }
            if (property === "close") {
              return async () => {
                generationClosed = true;
                await target.close();
              };
            }
            const value = Reflect.get(target, property, target);
            return typeof value === "function" ? value.bind(target) : value;
          }
        });
      }
    });

    await expect(session.load(expectedOwner)).rejects.toMatchObject({ code: "APPROVAL_SESSION_REQUIRED" });
    expect(generationClosed).toBe(true);
    expect((await readdir(profileDir)).filter((name) => name.includes(".approval-refresh.lock"))).toEqual([]);
  });

  it("cleans its generation without unlinking an unknown lock after ownership is lost", async () => {
    await writeProfile();
    const lockPath = join(profileDir, ".approval-refresh.lock");
    let lockStats = 0;
    const session = createNyxApprovalSession({
      profileDir,
      clientFactory: () => fakeClient(),
      now: () => nowMs,
      lockStat: async (path: string) => {
        if (path === lockPath && ++lockStats === 2) await rm(lockPath);
        return await lstat(path);
      }
    });

    await expect(session.load(expectedOwner)).resolves.toMatchObject({ verifiedSubject: expectedOwner });
    expect(lockStats).toBe(2);
    expect((await readdir(profileDir)).filter((name) => name.includes(".approval-refresh.lock"))).toEqual([]);
  });

  it("fails closed for an invalid hard-linked generation marker", async () => {
    await writeProfile();
    const lockPath = join(profileDir, ".approval-refresh.lock");
    const generationPath = join(profileDir, ".approval-refresh.lock.generation-invalid");
    await writeFile(generationPath, "../not-a-generation", { mode: 0o600 });
    await link(generationPath, lockPath);
    const stale = new Date(Date.now() - 120_000);
    await utimes(lockPath, stale, stale);
    const client = fakeClient();
    const session = createNyxApprovalSession({
      profileDir,
      clientFactory: () => client,
      now: () => nowMs,
      lockRetryMs: 1,
      lockTimeoutMs: 20,
      lockStaleMs: 60_000
    });

    await expect(session.load(expectedOwner)).rejects.toMatchObject({ code: "APPROVAL_SESSION_REQUIRED" });
    expect(client.getCurrentUser).not.toHaveBeenCalled();
    expect(await readFile(lockPath, "utf8")).toBe("../not-a-generation");
  });

  it.each([
    ["null marker", "null"],
    ["extra key", JSON.stringify({ generation: ".approval-refresh.lock.generation-shape", ownerPid: 99_999_999, extra: true })],
    ["non-string generation", JSON.stringify({ generation: 42, ownerPid: 99_999_999 })],
    ["invalid owner pid", JSON.stringify({ generation: ".approval-refresh.lock.generation-shape", ownerPid: 0 })]
  ])("fails closed for a %s", async (_label, marker) => {
    await writeProfile();
    const lockPath = join(profileDir, ".approval-refresh.lock");
    const generationPath = join(profileDir, ".approval-refresh.lock.generation-shape");
    await writeFile(generationPath, marker, { mode: 0o600 });
    await link(generationPath, lockPath);
    const stale = new Date(Date.now() - 120_000);
    await utimes(lockPath, stale, stale);
    const client = fakeClient();

    await expect(createNyxApprovalSession({
      profileDir,
      clientFactory: () => client,
      now: () => nowMs,
      lockRetryMs: 1,
      lockTimeoutMs: 10,
      lockStaleMs: 5
    }).load(expectedOwner)).rejects.toMatchObject({ code: "APPROVAL_SESSION_REQUIRED" });
    expect(client.getCurrentUser).not.toHaveBeenCalled();
  });

  it.each([
    ["malformed", ".release-zero-claim"],
    ["out-of-range pid", ".takeover-9999999999-claim"]
  ])("fails closed when the generation has a %s claim name", async (_label, suffix) => {
    await writeProfile();
    const { generationName, generationPath } = await writeStaleGenerationLock();
    await rename(generationPath, join(profileDir, `${generationName}${suffix}`));
    const client = fakeClient();

    await expect(createNyxApprovalSession({
      profileDir,
      clientFactory: () => client,
      now: () => nowMs,
      lockRetryMs: 1,
      lockTimeoutMs: 10,
      lockStaleMs: 5
    }).load(expectedOwner)).rejects.toMatchObject({ code: "APPROVAL_SESSION_REQUIRED" });
    expect(client.getCurrentUser).not.toHaveBeenCalled();
  });

  it.each([
    ["malformed name", ".approval-refresh.lock.generation-!bad", "ignored"],
    [
      "mismatched marker",
      ".approval-refresh.lock.generation-artifact",
      JSON.stringify({ generation: ".approval-refresh.lock.generation-other", ownerPid: 99_999_999 })
    ]
  ])("rejects a retired artifact with a %s", async (_label, name, marker) => {
    await writeProfile();
    await writeFile(join(profileDir, name), marker, { mode: 0o600 });
    const client = fakeClient();

    await expect(createNyxApprovalSession({
      profileDir,
      clientFactory: () => client,
      now: () => nowMs
    }).load(expectedOwner)).rejects.toMatchObject({ code: "APPROVAL_SESSION_REQUIRED" });
    expect(client.getCurrentUser).not.toHaveBeenCalled();
  });

  it("fails closed for a non-UTF8 lock marker even when handle cleanup reports an error", async () => {
    await writeProfile();
    const lockPath = join(profileDir, ".approval-refresh.lock");
    const generationPath = join(profileDir, ".approval-refresh.lock.generation-invalid-utf8");
    await writeFile(generationPath, Buffer.from([0xff]), { mode: 0o600 });
    await link(generationPath, lockPath);
    const stale = new Date(Date.now() - 120_000);
    await utimes(lockPath, stale, stale);
    const client = fakeClient();
    const session = createNyxApprovalSession({
      profileDir,
      clientFactory: () => client,
      now: () => nowMs,
      lockRetryMs: 1,
      lockTimeoutMs: 20,
      lockStaleMs: 60_000,
      fileOpener: async (path: string, flags: number, mode?: number) => {
        const handle = await open(path, flags, mode);
        if (path !== lockPath) return handle;
        return new Proxy(handle, {
          get(target, property) {
            if (property === "close") {
              return async () => {
                await target.close();
                throw Object.assign(new Error("synthetic close failure"), { code: "EIO" });
              };
            }
            const value = Reflect.get(target, property, target);
            return typeof value === "function" ? value.bind(target) : value;
          }
        });
      }
    });

    await expect(session.load(expectedOwner)).rejects.toMatchObject({ code: "APPROVAL_SESSION_REQUIRED" });
    expect(client.getCurrentUser).not.toHaveBeenCalled();
  });

  it("restores the claimed generation when takeover verification fails", async () => {
    await writeProfile();
    const { lockPath, generationPath, marker } = await writeStaleGenerationLock();
    let takeoverStats = 0;
    const session = createNyxApprovalSession({
      profileDir,
      clientFactory: () => fakeClient(),
      now: () => nowMs,
      lockRetryMs: 1,
      lockTimeoutMs: 20,
      lockStaleMs: 60_000,
      lockStat: async (path: string) => {
        if (path.includes(".takeover-") && ++takeoverStats === 1) {
          throw Object.assign(new Error("synthetic takeover stat failure"), { code: "EIO" });
        }
        return await lstat(path);
      }
    });

    await expect(session.load(expectedOwner)).rejects.toMatchObject({ code: "APPROVAL_SESSION_REQUIRED" });
    expect(takeoverStats).toBe(2);
    expect(await readFile(lockPath, "utf8")).toBe(marker);
    expect(await readFile(generationPath, "utf8")).toBe(marker);
    expect((await readdir(profileDir)).some((name) => name.includes(".takeover-"))).toBe(false);
  });

  it("restores a takeover claim when the well-known lock stat fails", async () => {
    await writeProfile();
    const { lockPath, generationPath, marker } = await writeStaleGenerationLock();
    let lockStats = 0;
    const session = createNyxApprovalSession({
      profileDir,
      clientFactory: () => fakeClient(),
      now: () => nowMs,
      lockRetryMs: 1,
      lockTimeoutMs: 20,
      lockStaleMs: 5,
      lockStat: async (path: string) => {
        if (path === lockPath && ++lockStats === 2) {
          throw Object.assign(new Error("synthetic well-known stat failure"), { code: "EIO" });
        }
        return await lstat(path);
      }
    });

    await expect(session.load(expectedOwner)).rejects.toMatchObject({ code: "APPROVAL_SESSION_REQUIRED" });
    expect(await readFile(lockPath, "utf8")).toBe(marker);
    expect(await readFile(generationPath, "utf8")).toBe(marker);
  });

  it("fails closed when an unexplained link appears on the takeover claim", async () => {
    await writeProfile();
    await writeStaleGenerationLock();
    let linked = false;
    const client = fakeClient();
    const session = createNyxApprovalSession({
      profileDir,
      clientFactory: () => client,
      now: () => nowMs,
      lockRetryMs: 1,
      lockTimeoutMs: 20,
      lockStaleMs: 5,
      lockStat: async (path: string) => {
        if (path.includes(".takeover-") && !linked) {
          linked = true;
          await link(path, join(profileDir, "unexpected-takeover-link"));
        }
        return await lstat(path);
      }
    });

    await expect(session.load(expectedOwner)).rejects.toMatchObject({ code: "APPROVAL_SESSION_REQUIRED" });
    expect(linked).toBe(true);
    expect(client.getCurrentUser).not.toHaveBeenCalled();
  });

  it("fails closed when the well-known inode changes after takeover claim", async () => {
    await writeProfile();
    const { lockPath } = await writeStaleGenerationLock();
    let lockStats = 0;
    const client = fakeClient();
    const session = createNyxApprovalSession({
      profileDir,
      clientFactory: () => client,
      now: () => nowMs,
      lockRetryMs: 1,
      lockTimeoutMs: 20,
      lockStaleMs: 5,
      lockStat: async (path: string) => {
        const stat = await lstat(path);
        if (path !== lockPath || ++lockStats !== 2) return stat;
        return new Proxy(stat, {
          get(target, property) {
            if (property === "ino") return Number(target.ino) + 1;
            const value = Reflect.get(target, property, target);
            return typeof value === "function" ? value.bind(target) : value;
          }
        });
      }
    });

    await expect(session.load(expectedOwner)).rejects.toMatchObject({ code: "APPROVAL_SESSION_REQUIRED" });
    expect(client.getCurrentUser).not.toHaveBeenCalled();
    expect(await readFile(lockPath, "utf8")).toContain("generation-stale");
  });

  it("rejects a retired generation with unexplained hard links", async () => {
    await writeProfile();
    const generationName = ".approval-refresh.lock.generation-retired-links";
    const generationPath = join(profileDir, generationName);
    const marker = JSON.stringify({ generation: generationName, ownerPid: 99_999_999 });
    await writeFile(generationPath, marker, { mode: 0o600 });
    await link(generationPath, join(profileDir, "retired-link-1"));
    await link(generationPath, join(profileDir, "retired-link-2"));
    const client = fakeClient();

    await expect(createNyxApprovalSession({
      profileDir,
      clientFactory: () => client,
      now: () => nowMs
    }).load(expectedOwner)).rejects.toMatchObject({ code: "APPROVAL_SESSION_REQUIRED" });
    expect(client.getCurrentUser).not.toHaveBeenCalled();
  });

  it("rejects a marker that points to a different live generation inode", async () => {
    await writeProfile();
    const lockPath = join(profileDir, ".approval-refresh.lock");
    const generationName = ".approval-refresh.lock.generation-mismatched-inode";
    const deadMarker = JSON.stringify({ generation: generationName, ownerPid: 99_999_999 });
    const liveMarker = JSON.stringify({ generation: generationName, ownerPid: process.pid });
    await writeFile(join(profileDir, generationName), liveMarker, { mode: 0o600 });
    const actualSidecar = join(profileDir, "actual-lock-sidecar");
    await writeFile(actualSidecar, deadMarker, { mode: 0o600 });
    await link(actualSidecar, lockPath);
    const stale = new Date(Date.now() - 120_000);
    await utimes(lockPath, stale, stale);
    const client = fakeClient();

    await expect(createNyxApprovalSession({
      profileDir,
      clientFactory: () => client,
      now: () => nowMs,
      lockRetryMs: 1,
      lockTimeoutMs: 20,
      lockStaleMs: 5
    }).load(expectedOwner)).rejects.toMatchObject({ code: "APPROVAL_SESSION_REQUIRED" });
    expect(client.getCurrentUser).not.toHaveBeenCalled();
    expect(await readFile(lockPath, "utf8")).toBe(deadMarker);
  });

  it("finishes stale cleanup when the claimed lock path is already absent", async () => {
    await writeProfile();
    const { lockPath } = await writeStaleGenerationLock();
    let lockStats = 0;
    const session = createNyxApprovalSession({
      profileDir,
      clientFactory: () => fakeClient(),
      now: () => nowMs,
      lockRetryMs: 1,
      lockTimeoutMs: 100,
      lockStaleMs: 60_000,
      lockStat: async (path: string) => {
        if (path === lockPath && ++lockStats === 2) await rm(lockPath);
        return await lstat(path);
      }
    });

    await expect(session.load(expectedOwner)).resolves.toMatchObject({ verifiedSubject: expectedOwner });
    expect(lockStats).toBeGreaterThanOrEqual(4);
    expect((await readdir(profileDir)).filter((name) => name.includes(".approval-refresh.lock"))).toEqual([]);
  });

  it("closes the first staged token handle when the second stage cannot be opened", async () => {
    const old = pair("old", Math.floor(nowMs / 1_000) - 1);
    const next = pair("new", Math.floor(nowMs / 1_000) + 3_600);
    await writeProfile(old);
    const accessStagePath = join(profileDir, ".approval-access.stage");
    const refreshStagePath = join(profileDir, ".approval-refresh.stage");
    let accessStageClosed = false;
    const session = createNyxApprovalSession({
      profileDir,
      clientFactory: () => fakeClient({
        refreshTokens: vi.fn(async () => ({ ...next, expiresInSeconds: 3_600 }))
      }),
      now: () => nowMs,
      fileOpener: async (path: string, flags: number, mode?: number) => {
        if (path === refreshStagePath) throw Object.assign(new Error("synthetic stage open failure"), { code: "EIO" });
        const handle = await open(path, flags, mode);
        if (path !== accessStagePath) return handle;
        return new Proxy(handle, {
          get(target, property) {
            if (property === "close") {
              return async () => {
                accessStageClosed = true;
                await target.close();
              };
            }
            const value = Reflect.get(target, property, target);
            return typeof value === "function" ? value.bind(target) : value;
          }
        });
      }
    });

    await expect(session.load(expectedOwner)).rejects.toMatchObject({ code: "APPROVAL_PROVIDER_PROTOCOL_ERROR" });
    expect(accessStageClosed).toBe(true);
  });

  it.each([
    "after-stage-write",
    "after-file-fsync",
    "after-first-rename",
    "after-second-rename",
    "after-directory-fsync",
    "after-cleanup"
  ] as const)("recovers a complete pair after the %s crash point", async (failpoint) => {
    const old = pair("old", Math.floor(nowMs / 1_000) - 1);
    const next = pair("new", Math.floor(nowMs / 1_000) + 3_600);
    await writeProfile(old);
    let injected = false;
    const crashing = createNyxApprovalSession({
      profileDir,
      clientFactory: () => fakeClient({
        refreshTokens: vi.fn(async () => ({ ...next, expiresInSeconds: 3_600 }))
      }),
      now: () => nowMs,
      faultInjector: async (point: NyxApprovalRotationFailpoint) => {
        if (!injected && point === failpoint) {
          injected = true;
          throw new Error("simulated process stop");
        }
      }
    });
    await expect(crashing.load(expectedOwner)).rejects.toBeDefined();

    const recovering = createNyxApprovalSession({
      profileDir,
      clientFactory: () => fakeClient({
        refreshTokens: vi.fn(async () => ({ ...next, expiresInSeconds: 3_600 }))
      }),
      now: () => nowMs
    });
    await expect(recovering.load(expectedOwner)).resolves.toMatchObject({ verifiedSubject: expectedOwner });

    const access = await readFile(join(profileDir, "access_token"), "utf8");
    const refresh = await readFile(join(profileDir, "refresh_token"), "utf8");
    const completeOld = access === old.accessToken && refresh === old.refreshToken;
    const completeNew = access === next.accessToken && refresh === next.refreshToken;
    expect(completeOld || completeNew).toBe(true);
    expect((await lstat(join(profileDir, "access_token"))).mode & 0o077).toBe(0);
    expect((await lstat(join(profileDir, "refresh_token"))).mode & 0o077).toBe(0);
  });

  it("proves current user before settings and fails a cached-owner bypass", async () => {
    await writeProfile(undefined, { userId: expectedOwner });
    const calls: string[] = [];
    const client = fakeClient({
      getCurrentUser: vi.fn(async () => {
        calls.push("me");
        return { id: "different-server-owner" };
      }),
      getNotificationSettings: vi.fn(async () => {
        calls.push("settings");
        return { pushEnabled: true, pushDeviceCount: 1 };
      })
    });
    const session = createNyxApprovalSession({ profileDir, clientFactory: () => client, now: () => nowMs });

    await expect(session.readReadiness(expectedOwner)).rejects.toMatchObject({
      code: "APPROVAL_OWNER_MISMATCH"
    });
    expect(calls).toEqual(["me"]);
  });

  it.each([
    [true, 1, "ready"],
    [false, 1, "degraded"],
    [true, 0, "degraded"]
  ] as const)("maps push enabled=%s devices=%i to %s", async (pushEnabled, pushDeviceCount, status) => {
    await writeProfile();
    const client = fakeClient({
      getNotificationSettings: vi.fn(async () => ({ pushEnabled, pushDeviceCount }))
    });
    const session = createNyxApprovalSession({ profileDir, clientFactory: () => client, now: () => nowMs });

    await expect(session.readReadiness(expectedOwner)).resolves.toEqual({
      status,
      push: { required: true, enabled: pushEnabled, registered: pushDeviceCount > 0 }
    });
  });

  it("supports the explicit owner proof and no-Push readiness paths", async () => {
    await writeProfile();
    const client = fakeClient();
    const session = createNyxApprovalSession({
      profileDir,
      clientFactory: () => client,
      requirePush: false,
      now: () => nowMs,
      randomName: () => "deterministic-artifact-name"
    });

    await expect(session.proveOwner(expectedOwner)).resolves.toMatchObject({ verifiedSubject: expectedOwner });
    await expect(session.readReadiness(expectedOwner)).resolves.toEqual({
      status: "ready",
      push: { required: false, enabled: false, registered: false }
    });
    expect(client.getNotificationSettings).not.toHaveBeenCalled();

    await expect(
      session.createApproval(expectedOwner, {
        toolName: "aelf.transfer",
        toolCallId: "subject-no-push",
        arguments: "{}",
        isDestructive: true,
        approvalMode: "per_request"
      })
    ).resolves.toMatchObject({ id: "request-1" });
    expect(client.getNotificationSettings).not.toHaveBeenCalled();
  });

  it("runs owner proof before create, list, and status and never rewrites their identifiers", async () => {
    await writeProfile();
    const calls: string[] = [];
    const client = fakeClient({
      getCurrentUser: vi.fn(async () => {
        calls.push("me");
        return { id: expectedOwner };
      }),
      getNotificationSettings: vi.fn(async () => {
        calls.push("settings");
        return { pushEnabled: true, pushDeviceCount: 1 };
      }),
      createApproval: vi.fn(async (_token, input) => {
        calls.push(`create:${input.toolCallId}`);
        return { id: "request-created", status: "pending" as const, expiresAt: "2031-01-01T00:00:00.000Z" };
      }),
      listApprovalRequests: vi.fn(async (_token, input) => {
        calls.push(`list:${input.page}`);
        return { requests: [], total: 0, page: input.page, perPage: input.perPage };
      }),
      getApprovalStatus: vi.fn(async (_token, requestId) => {
        calls.push(`status:${requestId}`);
        return {
          status: "approved" as const,
          expiresAt: "2031-01-01T00:00:00.000Z",
          decidedAt: "2030-12-31T23:59:30.000Z",
          decisionChannel: "web" as const
        };
      })
    });
    const session = createNyxApprovalSession({ profileDir, clientFactory: () => client, now: () => nowMs });
    const createInput = {
      toolName: "aelf.transfer",
      toolCallId: "subject-exact",
      arguments: "{}",
      isDestructive: true,
      approvalMode: "per_request"
    } as const;

    await expect(session.createApproval(expectedOwner, createInput)).resolves.toMatchObject({ id: "request-created" });
    await expect(
      session.listApprovalRequests(expectedOwner, { status: "pending", page: 3, perPage: 20 })
    ).resolves.toMatchObject({ page: 3 });
    await expect(session.getApprovalStatus(expectedOwner, "request-exact")).resolves.toMatchObject({
      status: "approved"
    });
    expect(calls).toEqual([
      "me",
      "settings",
      "create:subject-exact",
      "me",
      "list:3",
      "me",
      "status:request-exact"
    ]);
  });

  it.each([
    [false, 1],
    [true, 0]
  ] as const)("blocks create when Push enabled=%s and devices=%i", async (pushEnabled, pushDeviceCount) => {
    await writeProfile();
    const client = fakeClient({
      getNotificationSettings: vi.fn(async () => ({ pushEnabled, pushDeviceCount }))
    });
    const session = createNyxApprovalSession({ profileDir, clientFactory: () => client, now: () => nowMs });

    await expect(
      session.createApproval(expectedOwner, {
        toolName: "aelf.transfer",
        toolCallId: "subject-exact",
        arguments: "{}",
        isDestructive: true,
        approvalMode: "per_request"
      })
    ).rejects.toMatchObject({ code: "APPROVAL_PUSH_NOT_READY" });
    expect(client.createApproval).not.toHaveBeenCalled();
  });

  it("refreshes and replays owner proof exactly once after a 401", async () => {
    await writeProfile();
    const next = pair("after-401", Math.floor(nowMs / 1_000) + 7_200);
    const client = fakeClient({
      getCurrentUser: vi.fn()
        .mockRejectedValueOnce(new NyxApprovalUnauthorizedError())
        .mockResolvedValueOnce({ id: expectedOwner }),
      refreshTokens: vi.fn(async () => ({ ...next, expiresInSeconds: 7_200 }))
    });
    const session = createNyxApprovalSession({ profileDir, clientFactory: () => client, now: () => nowMs });

    await expect(session.load(expectedOwner)).resolves.toMatchObject({ verifiedSubject: expectedOwner });
    expect(client.getCurrentUser).toHaveBeenCalledTimes(2);
    expect(client.refreshTokens).toHaveBeenCalledOnce();
  });

  it("serializes concurrent 401 refresh and lets the waiter adopt the committed pair", async () => {
    const current = pair("current", Math.floor(nowMs / 1_000) + 3_600);
    const next = pair("next", Math.floor(nowMs / 1_000) + 7_200);
    await writeProfile(current);
    let unauthorizedCalls = 0;
    let releaseBoth: (() => void) | undefined;
    const bothStarted = new Promise<void>((resolve) => {
      releaseBoth = resolve;
    });
    const client = fakeClient({
      getCurrentUser: vi.fn(async (token: string) => {
        if (token === current.accessToken) {
          unauthorizedCalls += 1;
          if (unauthorizedCalls === 2) releaseBoth?.();
          await bothStarted;
          throw new NyxApprovalUnauthorizedError();
        }
        return { id: expectedOwner };
      }),
      refreshTokens: vi.fn(async () => ({ ...next, expiresInSeconds: 7_200 }))
    });
    const session = createNyxApprovalSession({
      profileDir,
      clientFactory: () => client,
      now: () => nowMs,
      lockRetryMs: 1
    });

    await expect(Promise.all([session.load(expectedOwner), session.load(expectedOwner)])).resolves.toHaveLength(2);
    expect(client.refreshTokens).toHaveBeenCalledOnce();
    expect(await readFile(join(profileDir, "access_token"), "utf8")).toBe(next.accessToken);
  });

  it("does not loop refresh after a repeated 401 or an already refreshed expired session", async () => {
    const next = pair("after-401", Math.floor(nowMs / 1_000) + 7_200);
    await writeProfile();
    const repeated = fakeClient({
      getCurrentUser: vi.fn(async () => {
        throw new NyxApprovalUnauthorizedError();
      }),
      refreshTokens: vi.fn(async () => ({ ...next, expiresInSeconds: 7_200 }))
    });
    await expect(
      createNyxApprovalSession({ profileDir, clientFactory: () => repeated, now: () => nowMs }).load(expectedOwner)
    ).rejects.toMatchObject({ code: "APPROVAL_SESSION_REQUIRED" });
    expect(repeated.refreshTokens).toHaveBeenCalledOnce();

    await rm(profileDir, { recursive: true });
    await writeProfile(pair("expired", Math.floor(nowMs / 1_000) - 1));
    const proactive = fakeClient({
      getCurrentUser: vi.fn(async () => {
        throw new NyxApprovalUnauthorizedError();
      }),
      refreshTokens: vi.fn(async () => ({ ...next, expiresInSeconds: 7_200 }))
    });
    await expect(
      createNyxApprovalSession({ profileDir, clientFactory: () => proactive, now: () => nowMs }).load(expectedOwner)
    ).rejects.toMatchObject({ code: "APPROVAL_SESSION_REQUIRED" });
    expect(proactive.refreshTokens).toHaveBeenCalledOnce();
  });

  it("rejects expired, malformed, or failed refresh results without rotating live files", async () => {
    const old = pair("old", Math.floor(nowMs / 1_000) - 1);
    await writeProfile(old);
    const cases: Array<() => Promise<ReturnType<typeof pair> & { expiresInSeconds: number }>> = [
      async () => ({ ...pair("still-expired", Math.floor(nowMs / 1_000) - 1), expiresInSeconds: 900 }),
      async () => ({ accessToken: "invalid", refreshToken: "invalid", expiresInSeconds: 900 }),
      async () => { throw new Error("private refresh failure"); }
    ];
    for (const refreshTokens of cases) {
      const session = createNyxApprovalSession({
        profileDir,
        clientFactory: () => fakeClient({ refreshTokens: vi.fn(refreshTokens) }),
        now: () => nowMs
      });
      await expect(session.load(expectedOwner)).rejects.toMatchObject({
        code: expect.stringMatching(/^APPROVAL_(?:SESSION_REQUIRED|PROVIDER_PROTOCOL_ERROR)$/u)
      });
      expect(await readFile(join(profileDir, "access_token"), "utf8")).toBe(old.accessToken);
      expect(await readFile(join(profileDir, "refresh_token"), "utf8")).toBe(old.refreshToken);
    }
  });

  it("uses a validated base URL override and rejects unsafe URL/profile text", async () => {
    await writeProfile();
    const seenBaseUrls: string[] = [];
    const session = createNyxApprovalSession({
      profileDir,
      baseUrlOverride: "http://127.0.0.1:8787///",
      clientFactory: (url) => {
        seenBaseUrls.push(url);
        return fakeClient();
      },
      now: () => nowMs
    });
    await expect(session.load(expectedOwner)).resolves.toMatchObject({ baseUrl: "http://127.0.0.1:8787" });
    expect(seenBaseUrls).toEqual(["http://127.0.0.1:8787"]);

    for (const unsafe of ["not-a-url", "http://remote.example", "https://u:p@nyx.example", "https://nyx.example?q=1"] ) {
      expect(() => createNyxApprovalSession({ profileDir, baseUrlOverride: unsafe })).toThrow();
    }
    await writeFile(join(profileDir, "base_url"), "http://unsafe-profile.example", { mode: 0o600 });
    await expect(
      createNyxApprovalSession({
        profileDir,
        baseUrlOverride: "https://override.example",
        clientFactory: () => fakeClient()
      }).load(expectedOwner)
    ).rejects.toMatchObject({ code: "APPROVAL_SESSION_REQUIRED" });
    await writeFile(join(profileDir, "base_url"), baseUrl, { mode: 0o600 });
    await writeFile(join(profileDir, "user_id"), `${expectedOwner}\n`, { mode: 0o600 });
    await expect(
      createNyxApprovalSession({ profileDir, clientFactory: () => fakeClient() }).load(expectedOwner)
    ).rejects.toMatchObject({ code: "APPROVAL_SESSION_REQUIRED" });
  });

  it("uses the default HTTP client factory without exposing the profile session", async () => {
    await writeProfile(pair("default-http", 4_102_444_800));
    const fetchFn = vi.fn(async (input: string | URL) => {
      expect(input.toString()).toBe(`${baseUrl}/api/v1/users/me`);
      return Response.json({ id: expectedOwner });
    });
    vi.stubGlobal("fetch", fetchFn);
    try {
      await expect(createNyxApprovalSession({ profileDir }).load(expectedOwner)).resolves.toMatchObject({
        verifiedSubject: expectedOwner
      });
      expect(fetchFn).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("recovers a staged transaction by rolling back its complete backups", async () => {
    const old = pair("old", Math.floor(nowMs / 1_000) + 3_600);
    const next = pair("new", Math.floor(nowMs / 1_000) + 7_200);
    await writeProfile(old);
    const recoveryEntries = {
      ".approval-access.backup": old.accessToken,
      ".approval-refresh.backup": old.refreshToken,
      ".approval-access.stage": next.accessToken,
      ".approval-refresh.stage": next.refreshToken,
      ".approval-rotation.journal": "STAGED"
    };
    for (const [name, value] of Object.entries(recoveryEntries)) {
      await writeFile(join(profileDir, name), value, { mode: 0o600 });
      await chmod(join(profileDir, name), 0o600);
    }
    const session = createNyxApprovalSession({ profileDir, clientFactory: () => fakeClient(), now: () => nowMs });

    await expect(session.load(expectedOwner)).resolves.toMatchObject({ verifiedSubject: expectedOwner });
    expect(await readFile(join(profileDir, "access_token"), "utf8")).toBe(old.accessToken);
    expect(await readFile(join(profileDir, "refresh_token"), "utf8")).toBe(old.refreshToken);
  });

  it("fails closed on an unrecoverable journal and invalid public configuration", async () => {
    await writeProfile();
    await writeFile(join(profileDir, ".approval-rotation.journal"), "INVALID", { mode: 0o600 });
    await expect(
      createNyxApprovalSession({ profileDir, clientFactory: () => fakeClient(), now: () => nowMs }).load(expectedOwner)
    ).rejects.toMatchObject({ code: "APPROVAL_SESSION_REQUIRED" });

    expect(() => createNyxApprovalSession({ profileDir: "" })).toThrow();
    for (const field of ["lockTimeoutMs", "lockRetryMs", "lockStaleMs"] as const) {
      expect(() => createNyxApprovalSession({ profileDir, [field]: 0 })).toThrow();
    }
    await expect(createNyxApprovalSession({ profileDir }).load("\n")).rejects.toMatchObject({
      code: "APPROVAL_OWNER_MISMATCH"
    });
  });

  it("rejects a profile that cannot create a lock and a directory without owner traversal", async () => {
    await writeProfile();
    await chmod(profileDir, 0o500);
    await expect(
      createNyxApprovalSession({ profileDir, clientFactory: () => fakeClient() }).load(expectedOwner)
    ).rejects.toMatchObject({ code: "APPROVAL_SESSION_REQUIRED" });

    await chmod(profileDir, 0o200);
    await expect(
      createNyxApprovalSession({ profileDir, clientFactory: () => fakeClient() }).load(expectedOwner)
    ).rejects.toMatchObject({ code: "APPROVAL_SESSION_REQUIRED" });
    await chmod(profileDir, 0o700);
  });

  it("detects a pair changed after final directory fsync", async () => {
    const old = pair("old", Math.floor(nowMs / 1_000) - 1);
    const next = pair("new", Math.floor(nowMs / 1_000) + 3_600);
    await writeProfile(old);
    const session = createNyxApprovalSession({
      profileDir,
      clientFactory: () => fakeClient({
        refreshTokens: vi.fn(async () => ({ ...next, expiresInSeconds: 3_600 }))
      }),
      now: () => nowMs,
      faultInjector: async (point) => {
        if (point === "after-directory-fsync") {
          await writeFile(join(profileDir, "access_token"), old.accessToken, { mode: 0o600 });
        }
      }
    });

    await expect(session.load(expectedOwner)).rejects.toMatchObject({ code: "APPROVAL_SESSION_REQUIRED" });
  });

  it("rejects whitespace tokens and malformed JWT payload variants", async () => {
    await writeProfile();
    const accessPath = join(profileDir, "access_token");
    const invalidTokens = [
      "part.one with-space.signature",
      "part.!!!!.signature",
      `part.${Buffer.from("null").toString("base64url")}.signature`,
      `part.${Buffer.from(JSON.stringify({ exp: "soon" })).toString("base64url")}.signature`,
      `part.${Buffer.from(JSON.stringify({ exp: Number.MAX_SAFE_INTEGER })).toString("base64url")}.signature`
    ];
    for (const invalid of invalidTokens) {
      await writeFile(accessPath, invalid, { mode: 0o600 });
      await expect(
        createNyxApprovalSession({ profileDir, clientFactory: () => fakeClient() }).load(expectedOwner)
      ).rejects.toMatchObject({ code: "APPROVAL_SESSION_REQUIRED" });
    }
  });
});
