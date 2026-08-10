import { chmod, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  FileTokenBudgetAuthorizationAdapter,
  TokenBudgetAuthorizationUnavailableError
} from "../../src/adapters/token-budget-authorization-adapter.js";
import { loadTokenBudgetAuthorizationConfig } from "../../src/config/token-budget-authorization.js";
import type { TokenBudgetAuthorization } from "../../src/services/token-lifecycle-service.js";

const ownerNyxUserId = "owner_token_budget";
const walletId = "wallet_token_budget";
const authorizationId = "authorization_token_budget";

describe("external Token budget authorization", () => {
  let directory: string;
  let authorizationFile: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "token-budget-authorization-"));
    authorizationFile = join(directory, "authorizations.json");
  });

  afterEach(async () => {
    await chmod(authorizationFile, 0o600).catch(() => undefined);
    await rm(directory, { recursive: true, force: true });
  });

  it("loads one exact same-owner/wallet/quote authorization from an owner-only 0600 file", async () => {
    await writeAuthorizationFile();
    const adapter = new FileTokenBudgetAuthorizationAdapter(
      loadTokenBudgetAuthorizationConfig({
        TOKEN_BUDGET_AUTHORIZATION_FILE: authorizationFile
      })
    );

    await expect(
      adapter.getAuthorization({ ownerNyxUserId, walletId, authorizationId })
    ).resolves.toEqual(authorization());
    await expect(
      adapter.getAuthorization({
        ownerNyxUserId: "owner_other",
        walletId,
        authorizationId
      })
    ).resolves.toBeUndefined();
    await expect(
      adapter.getAuthorization({
        ownerNyxUserId,
        walletId: "wallet_other",
        authorizationId
      })
    ).resolves.toBeUndefined();
  });

  it("is deny-by-default and forbids inline authorization content", async () => {
    const config = loadTokenBudgetAuthorizationConfig({});
    const adapter = new FileTokenBudgetAuthorizationAdapter(config);

    expect(config).toEqual({ filePath: undefined, maxFileBytes: 65_536 });
    await expect(
      adapter.getAuthorization({ ownerNyxUserId, walletId, authorizationId })
    ).resolves.toBeUndefined();

    for (const setting of [
      "TOKEN_BUDGET_AUTHORIZATION_JSON",
      "TOKEN_BUDGET_AUTHORIZATION_CONTENT",
      "TOKEN_BUDGET_AUTHORIZATION_FILE_CONTENT"
    ]) {
      expect(() =>
        loadTokenBudgetAuthorizationConfig({ [setting]: "operator-controlled-content" })
      ).toThrow(new RegExp(setting, "u"));
    }
  });

  it("rejects a configured authorization path inside the repository", () => {
    expect(() =>
      loadTokenBudgetAuthorizationConfig({
        TOKEN_BUDGET_AUTHORIZATION_FILE: join(process.cwd(), "private-token-budget.json")
      })
    ).toThrow(/outside the repository/u);
  });

  it.each([
    ["group-readable", 0o640],
    ["owner-executable", 0o700],
    ["world-readable", 0o604]
  ] as const)("rejects %s permissions instead of accepting anything except exact 0600", async (_name, mode) => {
    await writeAuthorizationFile();
    await chmod(authorizationFile, mode);
    const adapter = configuredAdapter();

    await expect(
      adapter.getAuthorization({ ownerNyxUserId, walletId, authorizationId })
    ).rejects.toMatchObject({
      name: "TokenBudgetAuthorizationUnavailableError",
      code: "TOKEN_BUDGET_FILE_PERMISSIONS"
    });
  });

  it("rejects symlinks, malformed/oversized documents, duplicate IDs, and additional fields", async () => {
    const target = join(directory, "target.json");
    await writeFile(target, JSON.stringify(document()), { mode: 0o600 });
    await symlink(target, authorizationFile);
    await expect(configuredAdapter().getAuthorization({ ownerNyxUserId, walletId, authorizationId }))
      .rejects.toMatchObject({ code: "TOKEN_BUDGET_FILE_UNSAFE" });
    await rm(authorizationFile);

    const invalidDocuments: unknown[] = [
      { schemaVersion: 1, authorizations: [authorization()], unexpected: true },
      { schemaVersion: 1, authorizations: [{ ...authorization(), unexpected: true }] },
      { schemaVersion: 1, authorizations: [authorization(), authorization()] },
      { schemaVersion: 1, authorizations: [{ ...authorization(), expiresAt: "not-a-time" }] },
      { schemaVersion: 2, authorizations: [authorization()] }
    ];
    for (const invalid of invalidDocuments) {
      await writeFile(authorizationFile, JSON.stringify(invalid), { mode: 0o600 });
      await expect(configuredAdapter().getAuthorization({ ownerNyxUserId, walletId, authorizationId }))
        .rejects.toMatchObject({ code: "TOKEN_BUDGET_FILE_INVALID" });
    }

    await writeFile(authorizationFile, "x".repeat(65_537), { mode: 0o600 });
    await expect(configuredAdapter().getAuthorization({ ownerNyxUserId, walletId, authorizationId }))
      .rejects.toMatchObject({ code: "TOKEN_BUDGET_FILE_TOO_LARGE" });
  });

  it("rereads the external authority on every decision and never exposes its local path", async () => {
    await writeAuthorizationFile();
    const adapter = configuredAdapter();

    await expect(adapter.getAuthorization({ ownerNyxUserId, walletId, authorizationId }))
      .resolves.toMatchObject({ status: "APPROVED" });
    await writeAuthorizationFile({ status: "DENIED" });
    await expect(adapter.getAuthorization({ ownerNyxUserId, walletId, authorizationId }))
      .resolves.toMatchObject({ status: "DENIED" });

    await rm(authorizationFile);
    const failure = await adapter
      .getAuthorization({ ownerNyxUserId, walletId, authorizationId })
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(TokenBudgetAuthorizationUnavailableError);
    expect(JSON.stringify(failure)).not.toContain(authorizationFile);
    expect((failure as Error).message).not.toContain(authorizationFile);
  });

  function configuredAdapter(): FileTokenBudgetAuthorizationAdapter {
    return new FileTokenBudgetAuthorizationAdapter(
      loadTokenBudgetAuthorizationConfig({ TOKEN_BUDGET_AUTHORIZATION_FILE: authorizationFile })
    );
  }

  async function writeAuthorizationFile(
    override: Partial<TokenBudgetAuthorization> = {}
  ): Promise<void> {
    await writeFile(
      authorizationFile,
      `${JSON.stringify(document({ ...authorization(), ...override }))}\n`,
      { mode: 0o600 }
    );
    await chmod(authorizationFile, 0o600);
  }
});

function document(value = authorization()) {
  return { schemaVersion: 1, authorizations: [value] };
}

function authorization(): TokenBudgetAuthorization {
  return {
    authorizationId,
    ownerNyxUserId,
    walletId,
    status: "APPROVED",
    quoteId: "a".repeat(64),
    contractSetHash: "b".repeat(64),
    paymentAmount: "2",
    approvedCap: "3",
    projectedExposure: "2.3",
    expectedFee: "0.1",
    reserve: "0.2",
    expectedPrerequisiteCount: 1,
    expiresAt: "2030-01-01T00:05:00.000Z"
  };
}
