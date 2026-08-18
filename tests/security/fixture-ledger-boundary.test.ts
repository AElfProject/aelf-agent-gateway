import { readFile } from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";
import { buildReviewedFixturePlan } from "../../scripts/fixture-plan-builder.js";
import { createFixtureGatewayClient } from "../../src/adapters/fixture-gateway-client.js";
import {
  FIXTURE_AELF_CAP_RAW,
  FIXTURE_STEP_CATALOG,
  FIXTURE_TDVV_CAP_RAW,
  bindFixturePersistedIntent,
  bindFixtureResolvedPrepare,
  createInitialFixtureLedger,
  fixtureDigest,
  parseReviewedFixturePlan,
  projectPublicFixtureEvidence,
  reserveFixtureExposure,
  settleFixtureExposure,
  transitionFixtureStep,
  updateFixtureLedger
} from "../../src/domain/fixture-closure.js";
import { resolveFixturePrepareRequest } from "../../src/services/fixture-prepare-resolver.js";
import { findSecretMaterial } from "../../src/domain/secret-redaction.js";
import { runFixtureClosureCli } from "../../scripts/fixture-closure.js";

describe("fixture private/public and write-authority boundaries", () => {
  it("projects confirmed evidence field-by-field without private ledger identifiers", () => {
    const plan = parseReviewedFixturePlan(reviewedPlanSource());
    const first = plan.steps[0]!;
    const uppercaseTransactionId = `${"3".repeat(63)}A`;
    let ledger = createInitialFixtureLedger(plan, "2026-08-14T00:00:00.000Z");
    ledger = reserveFixtureExposure(ledger, first.stepId, {
      valueRaw: "0",
      newAllowanceRaw: "0",
      feeReserveRaw: "1"
    });
    const resolved = resolveFixturePrepareRequest({
      plan,
      ledger,
      stepId: first.stepId,
      prepareFacts: {
        kind: "FT-SEED-PAYMENT-APPROVE",
        symbol: "NYXGOV",
        quoteId: "a".repeat(64),
        maximumPayment: "2.5",
        tokenBudget: {
          authorizationId: "budget-security-test",
          approvedCap: "4.75",
          projectedExposure: "2.5",
          expectedFee: "0.01",
          reserve: "0.01",
          expectedPrerequisiteCount: 1,
          expiresAt: first.expiresAt
        }
      },
      predecessorBindings: []
    });
    ledger = bindFixtureResolvedPrepare(ledger, resolved);
    ledger = bindFixturePersistedIntent(ledger, first.stepId, {
      resolvedWorkflowId: "actual-security-workflow",
      persistedIntentPayloadHash: fixtureDigest({ path: resolved.preparePath, body: resolved.body })
    });
    ledger = transitionFixtureStep(ledger, first.stepId, "PREPARED", {
      prepareId: "prepare-private-fixture-id",
      previewDigest: "1".repeat(64),
      resolvedWorkflowId: "actual-security-workflow",
      persistedIntentPayloadHash: fixtureDigest({ path: resolved.preparePath, body: resolved.body })
    });
    ledger = transitionFixtureStep(ledger, first.stepId, "APPROVED", {
      prepareId: "prepare-private-fixture-id",
      previewDigest: "1".repeat(64),
      approvalDigest: "2".repeat(64)
    });
    ledger = transitionFixtureStep(ledger, first.stepId, "SENT", {
      prepareId: "prepare-private-fixture-id",
      previewDigest: "1".repeat(64),
      approvalDigest: "2".repeat(64)
    });
    ledger = transitionFixtureStep(ledger, first.stepId, "RECONCILING", {
      prepareId: "prepare-private-fixture-id",
      previewDigest: "1".repeat(64),
      approvalDigest: "2".repeat(64)
    });
    ledger = settleFixtureExposure(ledger, first.stepId, {
      valueRaw: "0",
      newAllowanceRaw: "0",
      feeReserveRaw: "1",
      transactionId: `tx:${uppercaseTransactionId}`,
      effectDigest: `sha256:${"B".repeat(64)}`
    });
    ledger = transitionFixtureStep(ledger, first.stepId, "CONFIRMED", {
      prepareId: "prepare-private-fixture-id",
      previewDigest: "1".repeat(64),
      approvalDigest: "2".repeat(64),
      publicObservation: {
        symbol: "NYXGOV",
        publicId: "seed-payment-approval",
        amountRaw: "0",
        transactionId: `tx:${uppercaseTransactionId}`,
        aelfScanUrl: `https://testnet.aelfscan.io/AELF/tx/${uppercaseTransactionId}`,
        effectKind: "TOKEN_SEED_PAYMENT_APPROVE",
        effectDigest: `sha256:${"B".repeat(64)}`,
        observedStateDigest: "5".repeat(64)
      }
    });
    expect(ledger.exposures.AELF.confirmations[0]?.transactionId).toBe(uppercaseTransactionId.toLowerCase());
    expect(ledger.steps[0]?.publicObservation?.transactionId).toBe(uppercaseTransactionId.toLowerCase());
    ledger = updateFixtureLedger(ledger, {
      mode: "STOPPED",
      stopCode: "OPERATOR_STOP",
      updatedAt: "2026-08-14T00:00:01.000Z"
    });

    const evidence = projectPublicFixtureEvidence(ledger);
    expect(Object.keys(evidence).sort()).toEqual([
      "generatedAt", "revision", "runId", "schemaVersion", "steps", "terminalStatus"
    ]);
    expect(Object.keys(evidence.steps[0]!).sort()).toEqual([
      "address", "aelfScanUrl", "amountRaw", "chainId", "effect", "observedStateDigest",
      "operation", "publicId", "stepId", "symbol", "terminalStatus", "transactionId", "walletRole"
    ]);
    expect(evidence.steps[0]).toMatchObject({
      transactionId: `tx:${uppercaseTransactionId.toLowerCase()}`,
      aelfScanUrl: `https://testnet.aelfscan.io/AELF/tx/${uppercaseTransactionId.toLowerCase()}`,
      effect: { digest: `sha256:${"b".repeat(64)}` },
      observedStateDigest: `sha256:${"5".repeat(64)}`
    });
    const serialized = JSON.stringify(evidence);
    for (const forbidden of [
      "fixture-seller-wallet",
      "fixture-owner",
      "prepare-private-fixture-id",
      first.idempotencyKey,
      "approvalDigest",
      "previewDigest",
      "providerPayload",
      "privateLedgerPath",
      "signedBytes",
      "stack"
    ]) {
      expect(serialized).not.toContain(forbidden);
    }
    expect(findSecretMaterial(evidence)).toEqual([]);
  });

  it("keeps Gateway send prepareId-only and has no direct network/signer/broadcast implementation", async () => {
    const send = vi.fn(async ({ prepareId }: { readonly prepareId: string }) => ({
      prepareId,
      status: "SENT" as const
    }));
    const client = createFixtureGatewayClient({
      readPosture: async () => ({
        writeMode: "disabled",
        enabledDomains: [],
        approvalProvider: "NYXID",
        mobileDeliveryCount: 0
      }),
      setActiveDomain: async () => undefined,
      findIntent: async () => ({ status: "NOT_FOUND" }),
      prepare: async () => {
        throw new Error("not used");
      },
      approveLocal: async () => {
        throw new Error("not used");
      },
      send,
      reconcile: async () => ({
        status: "PENDING",
        signedCount: 0,
        broadcastCount: 0,
        effectCount: 0
      }),
      observeConfirmedEffect: async () => {
        throw new Error("not used");
      }
    });
    await expect(client.send({ prepareId: "prepare-only" })).resolves.toMatchObject({
      prepareId: "prepare-only"
    });
    await expect(client.send({
      prepareId: "prepare-only",
      rawPayload: "forbidden"
    } as unknown as { readonly prepareId: string })).rejects.toThrow(/only.*prepareId/iu);
    expect(send).toHaveBeenCalledTimes(1);

    const adapterSource = await readFile(
      new URL("../../src/adapters/fixture-gateway-client.ts", import.meta.url),
      "utf8"
    );
    expect(adapterSource).not.toMatch(/\bfetch\s*\(|node:(?:http|https)|wallet-type-signer|official-skill-runtime/iu);
    expect(adapterSource).not.toMatch(/\b(?:signTransaction|broadcastTransaction)\s*\(/u);
  });

  it("fails the standalone CLI closed when production composition is absent", async () => {
    const stderr = vi.fn();
    const exitCode = await runFixtureClosureCli([
      "--preflight-only",
      "--plan",
      "/tmp/reviewed-fixture-plan.json",
      "--ledger",
      "/tmp/private-fixture-ledger.json"
    ], { stdout: () => undefined, stderr });
    expect(exitCode).toBe(1);
    expect(stderr).toHaveBeenCalledWith(expect.stringMatching(/zero Gateway\/network\/signer\/broadcast/iu));
  });

  it("rejects role collapse and any Mobile approval count in the reviewed plan", () => {
    const source = reviewedPlanSource();
    expect(() => parseReviewedFixturePlan({ ...source, mobileDeliveryCount: 1 })).toThrow(/Mobile/iu);
    expect(() => parseReviewedFixturePlan({
      ...source,
      wallets: { seller: source.wallets.seller, buyer: source.wallets.seller }
    })).toThrow(/distinct|buyer/iu);
  });
});

function reviewedPlanSource() {
  return structuredClone(buildReviewedFixturePlan({
    runId: "fixture-run-18",
    revision: "97eb9a0",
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
    contractSetHashes: { AELF: "a".repeat(64), tDVV: "b".repeat(64) },
    descriptorHashes: { TOKEN: "c".repeat(64), DAO: "d".repeat(64), NFT: "e".repeat(64) },
    expiresAt: "2030-01-01T00:00:00.000Z"
  }));
}
