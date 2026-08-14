import { chmod, lstat, mkdtemp, readdir, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  FIXTURE_AELF_CAP_RAW,
  FIXTURE_STEP_CATALOG,
  FIXTURE_TDVV_CAP_RAW,
  createInitialFixtureLedger,
  parseReviewedFixturePlan,
  updateFixtureLedger
} from "../../src/domain/fixture-closure.js";
import { createFixtureLedgerRepository } from "../../scripts/fixture-closure.js";

const temporaryRoots: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map(async (path) => await rm(path, { recursive: true, force: true })));
});

describe("private fixture exposure ledger repository", () => {
  it("creates and replaces only an owner-readable 0600 regular file", async () => {
    const root = await temporaryRoot();
    const ledgerPath = join(root, "fixture-ledger.json");
    const repository = createFixtureLedgerRepository({
      ledgerPath,
      repositoryRoot: process.cwd()
    });
    const ledger = createInitialFixtureLedger(
      parseReviewedFixturePlan(reviewedPlanSource()),
      "2026-08-14T00:00:00.000Z"
    );

    await repository.create(ledger);
    expect((await lstat(ledgerPath)).mode & 0o777).toBe(0o600);
    await repository.save(updateFixtureLedger(ledger, { mode: "EXECUTING" }));
    await expect(repository.load()).resolves.toMatchObject({ mode: "EXECUTING" });
    expect((await readdir(root)).filter((name) => name.includes(".tmp-"))).toEqual([]);

    await chmod(ledgerPath, 0o644);
    await expect(repository.load()).rejects.toMatchObject({ code: "FIXTURE_LEDGER_PERMISSION_INVALID" });
  });

  it("rejects symbolic links before reading private state", async () => {
    const root = await temporaryRoot();
    const target = join(root, "target.json");
    const link = join(root, "fixture-ledger.json");
    const targetRepository = createFixtureLedgerRepository({
      ledgerPath: target,
      repositoryRoot: process.cwd()
    });
    await targetRepository.create(createInitialFixtureLedger(
      parseReviewedFixturePlan(reviewedPlanSource()),
      "2026-08-14T00:00:00.000Z"
    ));
    await symlink(target, link);

    const linkedRepository = createFixtureLedgerRepository({
      ledgerPath: link,
      repositoryRoot: process.cwd()
    });
    await expect(linkedRepository.load()).rejects.toMatchObject({ code: "FIXTURE_LEDGER_TYPE_INVALID" });
  });
});

async function temporaryRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "fixture-ledger-test-"));
  temporaryRoots.push(root);
  return root;
}

function reviewedPlanSource() {
  return {
    schemaVersion: 1,
    runId: "fixture-run-18",
    revision: "97eb9a0",
    approvalProvider: "LOCAL",
    mobileDeliveryCount: 0,
    wallets: {
      seller: {
        walletId: "fixture-seller-wallet",
        ownerNyxUserId: "fixture-owner",
        address: `2${"A".repeat(49)}`
      },
      buyer: {
        walletId: "fixture-buyer-wallet",
        ownerNyxUserId: "fixture-owner",
        address: `o${"B".repeat(49)}`
      }
    },
    symbolFallbacks: {
      ft: ["NYXGOV", "NYXGOVA", "NYXGOVB"],
      nftCollection: ["NYXART-0", "NYXARTA-0"]
    },
    assets: {
      governanceToken: {
        name: "Nyx Governance Test Token",
        decimals: 8,
        displaySupply: "1000000000",
        atomicSupply: "100000000000000000",
        issueDisplayAmount: "1000",
        issueAtomicAmount: "100000000000"
      },
      nft: {
        collectionSupply: "1",
        itemQuantity: "1",
        decimals: 0,
        priceSymbol: "ELF",
        priceRaw: "100000"
      }
    },
    caps: { AELF: FIXTURE_AELF_CAP_RAW, tDVV: FIXTURE_TDVV_CAP_RAW },
    contractSetHashes: { AELF: "a".repeat(64), tDVV: "b".repeat(64) },
    descriptorHashes: { TOKEN: "c".repeat(64), DAO: "d".repeat(64), NFT: "e".repeat(64) },
    steps: FIXTURE_STEP_CATALOG.map((descriptor, index) => ({
      ...descriptor,
      workflowId: `fixture-workflow-${descriptor.stepId.toLowerCase()}`,
      idempotencyKey: `fixture-idempotency-${descriptor.stepId.toLowerCase()}`,
      requestDigest: (index % 16).toString(16).repeat(64),
      expiresAt: "2030-01-01T00:00:00.000Z"
    }))
  } as const;
}
