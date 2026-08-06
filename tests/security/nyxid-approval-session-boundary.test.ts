import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { NyxApprovalClient } from "../../src/adapters/nyxid-approval-client.js";
import { createNyxApprovalSession } from "../../src/adapters/nyxid-approval-session.js";

function encodedToken(marker: string, expiry: number): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "ES256" })}.${encode({ exp: expiry, marker })}.${encode(crypto.randomUUID())}`;
}

describe("Nyx approval session observable boundary", () => {
  const roots: string[] = [];

  afterEach(async () => {
    await Promise.all(roots.splice(0).map(async (root) => await rm(root, { recursive: true, force: true })));
  });

  async function fixture() {
    const root = await mkdtemp(join(tmpdir(), "nyx-approval-boundary-"));
    roots.push(root);
    const profileDir = join(root, "profile");
    await mkdir(profileDir, { mode: 0o700 });
    await chmod(profileDir, 0o700);
    const owner = `owner-${crypto.randomUUID()}`;
    const access = encodedToken(`access-${crypto.randomUUID()}`, 4_102_444_800);
    const refresh = encodedToken(`refresh-${crypto.randomUUID()}`, 4_102_444_800);
    for (const [name, value] of Object.entries({
      access_token: access,
      refresh_token: refresh,
      base_url: "https://nyx.private.example.test",
      user_id: owner
    })) {
      await writeFile(join(profileDir, name), value, { mode: 0o600 });
      await chmod(join(profileDir, name), 0o600);
    }
    return { profileDir, owner, access, refresh };
  }

  it("returns no token, device metadata, or mutable authority fields", async () => {
    const data = await fixture();
    const deviceSecret = `device-${crypto.randomUUID()}`;
    const client: NyxApprovalClient = {
      getCurrentUser: vi.fn(async () => ({ id: data.owner })),
      refreshTokens: vi.fn(),
      getNotificationSettings: vi.fn(async () => ({
        pushEnabled: true,
        pushDeviceCount: 1,
        ignoredDeviceMetadata: deviceSecret
      }) as never),
      createApproval: vi.fn(),
      listApprovalRequests: vi.fn(),
      getApprovalStatus: vi.fn()
    };
    const session = createNyxApprovalSession({ profileDir: data.profileDir, clientFactory: () => client });

    const loaded = await session.load(data.owner);
    const readiness = await session.readReadiness(data.owner);
    const serialized = JSON.stringify({ loaded, readiness });

    expect(serialized).not.toContain(data.access);
    expect(serialized).not.toContain(data.refresh);
    expect(serialized).not.toContain(deviceSecret);
    expect(Object.keys(session).join(",")).not.toMatch(/token|authorization|ownerOverride|requestId/iu);
    expect(session.load.length).toBe(1);
    expect(session.readReadiness.length).toBe(1);
  });

  it("redacts profile contents, owners, Authorization values, paths, and upstream bodies from failures", async () => {
    const data = await fixture();
    const upstreamBody = `upstream-${crypto.randomUUID()}`;
    const authorization = `Bearer ${data.access}`;
    const client: NyxApprovalClient = {
      getCurrentUser: vi.fn(async () => {
        throw new Error(`${authorization} ${data.owner} ${upstreamBody} ${data.profileDir}`);
      }),
      refreshTokens: vi.fn(),
      getNotificationSettings: vi.fn(),
      createApproval: vi.fn(),
      listApprovalRequests: vi.fn(),
      getApprovalStatus: vi.fn()
    };
    const session = createNyxApprovalSession({ profileDir: data.profileDir, clientFactory: () => client });

    const error = await session.load(data.owner).catch((caught: unknown) => caught);
    const observable = `${String(error)} ${JSON.stringify(error)}`;
    for (const forbidden of [data.access, data.refresh, authorization, data.owner, upstreamBody, data.profileDir]) {
      expect(observable).not.toContain(forbidden);
    }
    expect(error).toMatchObject({ code: "APPROVAL_PROVIDER_PROTOCOL_ERROR" });
  });

  it("keeps weak-profile failures stable and artifact names independent of token bytes", async () => {
    const data = await fixture();
    await chmod(join(data.profileDir, "access_token"), 0o644);
    const session = createNyxApprovalSession({
      profileDir: data.profileDir,
      clientFactory: () => {
        throw new Error("HTTP must not be reached");
      }
    });

    const error = await session.load(data.owner).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: "APPROVAL_SESSION_REQUIRED", retriable: false });
    const observable = `${String(error)} ${JSON.stringify(error)}`;
    expect(observable).not.toContain(data.access);
    expect(observable).not.toContain(data.refresh);
    expect(observable).not.toContain(data.owner);
    expect(observable).not.toContain(data.profileDir);
  });
});
