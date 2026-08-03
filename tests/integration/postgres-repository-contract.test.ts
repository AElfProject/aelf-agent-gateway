import { createHash, randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { RepositoryBundle, StorageBackendConfig } from "../../src/db/client.js";
import { migratePostgresDatabase } from "../../src/db/migrate.js";
import {
  createPostgresClient,
  createPostgresGatewayUnitOfWork,
  createPostgresRepositoryBundle,
  type PostgresQueryClient
} from "../../src/db/postgres-client.js";
import { createProviderSnapshot } from "../../src/domain/domain-intent.js";
import { DomainIntentService } from "../../src/services/domain-intent-service.js";

const livePostgresDsn = process.env.GATEWAY_POSTGRES_TEST_DSN;
const describeLivePostgres = livePostgresDsn === undefined || livePostgresDsn.trim() === "" ? describe.skip : describe;

describeLivePostgres("live Postgres atomic repository contract", () => {
  let clients: [PostgresQueryClient, PostgresQueryClient];
  let bundles: [RepositoryBundle, RepositoryBundle];
  let ownerNyxUserId: string;

  beforeEach(async () => {
    const connectionString = livePostgresDsn as string;
    const postgresConfig = {
      connectionString,
      sslMode: "prefer" as const,
      maxPoolSize: 4,
      statementTimeoutMs: 15_000
    };
    const storageConfig: StorageBackendConfig = {
      backend: "postgres",
      sqlite: { filename: ":memory:", busyTimeoutMs: 5_000, readonly: false },
      postgres: postgresConfig
    };
    clients = [createPostgresClient(postgresConfig), createPostgresClient(postgresConfig)];
    await migratePostgresDatabase(clients[0]);
    bundles = [
      createPostgresRepositoryBundle(clients[0], storageConfig),
      createPostgresRepositoryBundle(clients[1], storageConfig)
    ];
    ownerNyxUserId = `nyx_pg_atomic_${randomUUID()}`;
  });

  afterEach(async () => {
    if (clients?.[0] !== undefined && ownerNyxUserId !== undefined) {
      await clients[0].transaction(async (client) => {
        await client.query("DELETE FROM tx_dispatches WHERE owner_nyx_user_id = $1", [ownerNyxUserId]);
        await client.query("DELETE FROM ca_auth_sessions WHERE owner_nyx_user_id = $1", [ownerNyxUserId]);
        await client.query("DELETE FROM approval_events WHERE approver_nyx_user_id = $1", [ownerNyxUserId]);
        await client.query("DELETE FROM tx_intents WHERE owner_nyx_user_id = $1", [ownerNyxUserId]);
        await client.query("DELETE FROM wallet_provisions WHERE owner_nyx_user_id = $1", [ownerNyxUserId]);
        await client.query("DELETE FROM wallet_profiles WHERE owner_nyx_user_id = $1", [ownerNyxUserId]);
      });
    }
    if (bundles !== undefined) {
      await Promise.all(bundles.map(async (bundle) => await bundle.close()));
    }
  });

  it(
    "uses only the current ledger while application DDL is blocked",
    async () => {
      let releaseApplicationLock: () => void = () => undefined;
      let confirmApplicationLock: () => void = () => undefined;
      const applicationLockReleased = new Promise<void>((resolve) => {
        releaseApplicationLock = resolve;
      });
      const applicationLockConfirmed = new Promise<void>((resolve) => {
        confirmApplicationLock = resolve;
      });
      const blockingTransaction = clients[0].transaction(async (client) => {
        await client.query("LOCK TABLE tx_intents IN ACCESS EXCLUSIVE MODE");
        confirmApplicationLock();
        await applicationLockReleased;
      });

      await applicationLockConfirmed;
      const concurrentMigrations = Promise.all([
        migratePostgresDatabase(clients[1]),
        migratePostgresDatabase(clients[1]),
        migratePostgresDatabase(clients[1])
      ]);
      let timeoutFailure: unknown;

      try {
        await completeWithin(concurrentMigrations, 1_000);
      } catch (error) {
        timeoutFailure = error;
      } finally {
        releaseApplicationLock();
        await blockingTransaction;
        await concurrentMigrations;
      }

      if (timeoutFailure !== undefined) {
        throw timeoutFailure;
      }
    },
    10_000
  );

  it(
    "allows exactly one dispatch claim and one idempotent provision across two pools",
    async () => {
      const firstBundle = bundles[0];
      const secondBundle = bundles[1];
      const walletId = `wlt_${randomUUID()}`;
      const wallet = await firstBundle.walletRepository.create({
        id: walletId,
        ownerNyxUserId,
        walletType: "EOA",
        baseAddress: `BASE_${walletId}`,
        aelfAddress: `ELF_BASE_${walletId}_AELF`,
        tdvvAddress: `ELF_BASE_${walletId}_tDVV`,
        storageRef: `wallet-store://${ownerNyxUserId}/${walletId}`,
        active: false,
        createdAt: "2030-01-01T00:00:00.000Z",
        updatedAt: "2030-01-01T00:00:00.000Z"
      });
      const prepareId = `prep_${randomUUID()}`;
      const approvalId = `appr_${randomUUID()}`;
      const intent = {
        id: prepareId,
        ownerNyxUserId,
        walletId: wallet.id,
        operation: "TRANSFER" as const,
        chainId: "AELF" as const,
        fromAddress: wallet.aelfAddress ?? "",
        toAddress: "ELF_DESTINATION_AELF",
        symbol: "ELF",
        humanAmount: "1",
        rawAmount: "100000000",
        memo: "live-postgres-atomic-contract",
        payloadHash: sha256(`${prepareId}:payload`),
        idempotencyKey: `intent-key-${prepareId}`,
        status: "PENDING_APPROVAL" as const,
        riskLevel: "LOW" as const,
        expiresAt: "2030-01-01T01:00:00.000Z",
        createdAt: "2030-01-01T00:00:00.000Z",
        updatedAt: "2030-01-01T00:00:00.000Z"
      };
      await firstBundle.unitOfWork.createIntentWithApproval({
        intent,
        approval: {
          id: approvalId,
          txIntentId: intent.id,
          approverNyxUserId: ownerNyxUserId,
          channel: "LOCAL",
          status: "PENDING",
          expiresAt: intent.expiresAt,
          createdAt: intent.createdAt
        }
      });
      await firstBundle.unitOfWork.decideApprovalAndIntent({
        ownerNyxUserId,
        approvalId,
        decision: "APPROVE",
        decidedAt: "2030-01-01T00:01:00.000Z"
      });

      const claimInput = {
        prepareId,
        ownerNyxUserId,
        walletId: wallet.id,
        walletType: "EOA" as const,
        operation: "TRANSFER" as const,
        chainId: "AELF" as const,
        payloadHash: intent.payloadHash,
        workerDispatchRef: `dispatch-ref-${prepareId}`,
        claimedAt: "2030-01-01T00:02:00.000Z"
      };
      const claims = await Promise.all([
        firstBundle.unitOfWork.claimDispatch(claimInput),
        secondBundle.unitOfWork.claimDispatch(claimInput)
      ]);
      expect(claims.map((claim) => claim.outcome).sort()).toEqual(["CLAIMED", "EXISTING"]);
      expect(new Set(claims.map((claim) => claim.dispatch.workerDispatchRef)).size).toBe(1);

      const provisionInput = {
        id: `prov_${randomUUID()}`,
        ownerNyxUserId,
        walletType: "EOA" as const,
        idempotencyKey: `provision-key-${randomUUID()}`,
        payloadHash: sha256(`${ownerNyxUserId}:provision`),
        expiresAt: "2030-01-01T01:00:00.000Z"
      };
      const provisions = await Promise.all([
        firstBundle.unitOfWork.createOrGetWalletProvision(provisionInput),
        secondBundle.unitOfWork.createOrGetWalletProvision({ ...provisionInput, id: `prov_${randomUUID()}` })
      ]);
      expect(new Set(provisions.map((provision) => provision.id)).size).toBe(1);
    },
    30_000
  );

  it(
    "persists one canonical domain intent across independent pools",
    async () => {
      const walletId = `wlt_${randomUUID()}`;
      const wallet = await bundles[0].walletRepository.create({
        id: walletId,
        ownerNyxUserId,
        walletType: "EOA",
        baseAddress: `BASE_${walletId}`,
        aelfAddress: `ELF_BASE_${walletId}_AELF`,
        tdvvAddress: `ELF_BASE_${walletId}_tDVV`,
        storageRef: `wallet-store://${ownerNyxUserId}/${walletId}`,
        active: false
      });
      const ids = [`prep_${randomUUID()}`, `appr_${randomUUID()}`, `prep_${randomUUID()}`, `appr_${randomUUID()}`];
      const createId = () => ids.shift() ?? "unexpected-domain-id";
      const firstService = new DomainIntentService(bundles[0].unitOfWork, { createId });
      const secondService = new DomainIntentService(bundles[1].unitOfWork, { createId });
      const input = {
        ownerNyxUserId,
        walletId,
        chainId: "AELF" as const,
        fromAddress: wallet.aelfAddress ?? "",
        toAddress: "ELF_VOTE_AELF",
        kind: "DAO_VOTE" as const,
        idempotencyKey: `domain-intent-${randomUUID()}`,
        workflowId: `dao-vote-${randomUUID()}`,
        workflowStage: "TARGET" as const,
        payload: {
          daoId: "dao-live-postgres",
          proposalId: "proposal-live-postgres",
          votingItemId: "voting-item-live-postgres",
          option: "APPROVE",
          voteAmount: "9007199254740993",
          voteContract: "ELF_VOTE_AELF",
          votingToken: "ELF",
          expiry: "2030-01-01T00:30:00.000Z"
        },
        summary: { action: "Vote APPROVE", amount: "9007199254740993 ELF" },
        providerSnapshot: createProviderSnapshot({
          provider: "tomorrowdao",
          packageVersion: "0.2.0",
          chainId: "AELF",
          contracts: { dao: "ELF_DAO_AELF", vote: "ELF_VOTE_AELF" },
          observedAt: "2030-01-01T00:00:00.000Z",
          expiresAt: "2030-01-01T00:10:00.000Z",
          simulation: { succeeded: true }
        }),
        riskLevel: "MEDIUM" as const,
        expiresAt: "2030-01-01T01:00:00.000Z",
        createdAt: "2030-01-01T00:00:00.000Z"
      };

      const winner = await firstService.prepare(input);
      await expect(secondService.prepare(input)).resolves.toEqual(winner);
      await expect(bundles[1].txIntentRepository.getByOwner(ownerNyxUserId, winner.intent.id)).resolves.toMatchObject({
        domainKind: "DAO_VOTE",
        workflowStage: "TARGET",
        domainPayloadJson: winner.intent.domainPayloadJson,
        providerSnapshotJson: winner.intent.providerSnapshotJson,
        summaryJson: winner.intent.summaryJson,
        payloadHash: winner.intent.payloadHash
      });
    },
    30_000
  );

  it(
    "rolls back a partially written intent/approval pair after an injected boundary failure",
    async () => {
      const firstBundle = bundles[0];
      const walletId = `wlt_${randomUUID()}`;
      const wallet = await firstBundle.walletRepository.create({
        id: walletId,
        ownerNyxUserId,
        walletType: "EOA",
        baseAddress: `BASE_${walletId}`,
        aelfAddress: `ELF_BASE_${walletId}_AELF`,
        tdvvAddress: `ELF_BASE_${walletId}_tDVV`,
        storageRef: `wallet-store://${ownerNyxUserId}/${walletId}`,
        active: false
      });
      const prepareId = `prep_${randomUUID()}`;
      const approvalId = `appr_${randomUUID()}`;
      const intent = {
        id: prepareId,
        ownerNyxUserId,
        walletId: wallet.id,
        operation: "TRANSFER" as const,
        chainId: "AELF" as const,
        fromAddress: wallet.aelfAddress ?? "",
        toAddress: "ELF_DESTINATION_AELF",
        symbol: "ELF",
        humanAmount: "1",
        rawAmount: "100000000",
        memo: "live-postgres-rollback-contract",
        payloadHash: sha256(`${prepareId}:payload`),
        idempotencyKey: `intent-key-${prepareId}`,
        status: "PENDING_APPROVAL" as const,
        riskLevel: "LOW" as const,
        expiresAt: "2030-01-01T01:00:00.000Z"
      };
      const failingUnitOfWork = createPostgresGatewayUnitOfWork(clients[0], {
        onBoundary(boundary) {
          if (boundary === "approval.inserted") {
            throw new Error("TEST_FAILPOINT:approval.inserted");
          }
        }
      });

      await expect(
        failingUnitOfWork.createIntentWithApproval({
          intent,
          approval: {
            id: approvalId,
            txIntentId: prepareId,
            approverNyxUserId: ownerNyxUserId,
            channel: "LOCAL",
            status: "PENDING",
            expiresAt: intent.expiresAt
          }
        })
      ).rejects.toThrow("TEST_FAILPOINT:approval.inserted");
      await expect(firstBundle.txIntentRepository.getByOwner(ownerNyxUserId, prepareId)).resolves.toBeUndefined();
      await expect(firstBundle.approvalEventRepository.getById(approvalId)).resolves.toBeUndefined();
    },
    30_000
  );
});

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

async function completeWithin<Result>(promise: Promise<Result>, timeoutMs: number): Promise<Result> {
  return await new Promise<Result>((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error(`Current-ledger migration exceeded ${timeoutMs}ms while application DDL was blocked`));
    }, timeoutMs);

    void promise.then(
      (result) => {
        clearTimeout(timeout);
        resolve(result);
      },
      (error: unknown) => {
        clearTimeout(timeout);
        reject(error);
      }
    );
  });
}
