import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EforestTokenSeedQuote } from "../../src/adapters/eforest-adapter.js";
import type { EforestProviderConfig } from "../../src/config/domain-providers.js";
import {
  createSqliteRepositoryBundle,
  type RepositoryBundle,
  type SqliteDatabase
} from "../../src/db/client.js";
import { bootstrapDatabase } from "../../src/db/migrate.js";
import { createProviderSnapshot, type PublicJsonObject } from "../../src/domain/domain-intent.js";
import { DomainIntentService } from "../../src/services/domain-intent-service.js";
import {
  TokenLifecycleService,
  type TokenBudgetAuthorization,
  type TokenLifecycleChainReader,
  type TokenLifecycleSender
} from "../../src/services/token-lifecycle-service.js";
import type {
  PrepareTokenCreateInput,
  PrepareTokenIssueInput,
  PrepareTokenSeedPurchaseInput
} from "../../src/schemas/token-lifecycle.js";

const now = new Date("2030-01-01T00:00:00.000Z");
const expiresAt = "2030-01-01T00:05:00.000Z";
const quoteId = "b".repeat(64);
const contractSetHash = "a".repeat(64);
const owner = "token-lifecycle-owner";
const walletId = "token-lifecycle-wallet";
const address = (marker: string, chainId: "AELF" | "tDVV") =>
  `ELF_${marker.repeat(48)}_${chainId}`;

const ownerAelf = address("A", "AELF");
const ownerTdvv = address("A", "tDVV");
const issueTo = address("B", "AELF");
const multiTokenAelf = address("C", "AELF");
const symbolRegister = address("D", "AELF");
const tokenAdapter = address("E", "AELF");
const proxyAelf = address("F", "AELF");
const multiTokenTdvv = address("G", "tDVV");
const proxyTdvv = address("H", "tDVV");
const tokenProxyHash = "9".repeat(64);
const seedSymbol = "SEED-321";
const purchaseTxId = "1".repeat(64);
const createTxId = "2".repeat(64);
const signedDigest = "f".repeat(64);

const prerequisiteCases = [
  ["wrong owner", "OWNER_OR_REFERENCE"],
  ["wrong wallet", "WALLET"],
  ["wrong workflow", "WORKFLOW"],
  ["wrong operation kind", "OPERATION_KIND"],
  ["wrong workflowStage", "WORKFLOW_STAGE"],
  ["unconfirmed", "STATUS_UNCONFIRMED"],
  ["failed", "STATUS_FAILED"],
  ["unknown", "STATUS_UNKNOWN"],
  ["stale", "STALE"],
  ["persisted txId mismatch", "TX_ID_MISMATCH"]
] as const;

describe("Token lifecycle quote, prepare, prerequisite, and exactly-once send", () => {
  let bundle: RepositoryBundle;
  let database: SqliteDatabase;
  let fixtureSequence = 0;

  beforeEach(async () => {
    database = await bootstrapDatabase({ filename: ":memory:" });
    bundle = createSqliteRepositoryBundle(database, { closeClient: true });
    await bundle.walletRepository.create({
      id: walletId,
      ownerNyxUserId: owner,
      walletType: "EOA",
      baseAddress: ownerAelf,
      aelfAddress: ownerAelf,
      tdvvAddress: ownerTdvv,
      storageRef: "token-lifecycle-wallet-ref",
      active: true,
      createdAt: now
    });
    await bundle.walletRepository.create({
      id: `${walletId}-other-owner`,
      ownerNyxUserId: `${owner}-other`,
      walletType: "EOA",
      baseAddress: address("J", "AELF"),
      aelfAddress: address("J", "AELF"),
      tdvvAddress: address("J", "tDVV"),
      storageRef: "token-lifecycle-other-owner-wallet-ref",
      active: true,
      createdAt: now
    });
  });

  afterEach(async () => {
    await bundle.close();
  });

  it.each(["A", "ABCDEFGHIJ"])("returns a sanitized quote for symbol boundary %s", async (symbol) => {
    const harness = createHarness({ symbol });

    await expect(harness.service.getSeedQuote(identity(), { symbol })).resolves.toEqual({
      ...quote(symbol),
      symbol
    });
    expect(harness.quoteReader.getTokenSeedQuote).toHaveBeenCalledOnce();
    expect(harness.quoteReader.getTokenSeedQuote).toHaveBeenCalledWith({ symbol });
    expect(harness.sender.dispatch).not.toHaveBeenCalled();
  });

  it.each(["ABC1", "ABCDEFGHIJK", "abc", " ABC "])(
    "rejects invalid quote symbol %j before provider access",
    async (symbol) => {
      const harness = createHarness();

      await expect(harness.service.getSeedQuote(identity(), { symbol })).rejects.toMatchObject({
        code: "TOKEN_SYMBOL_INVALID",
        retriable: false
      });
      expect(harness.quoteReader.getTokenSeedQuote).not.toHaveBeenCalled();
      expect(harness.sender.dispatch).not.toHaveBeenCalled();
    }
  );

  it("requires a separately persisted, same-owner complete Token cap with no default", async () => {
    const harness = createHarness({ authorization: undefined });

    await expect(
      harness.service.prepareSeedPurchase(identity(), purchaseInput())
    ).rejects.toMatchObject({
      code: "TOKEN_CAP_NOT_APPROVED",
      retriable: false
    });

    await expect(bundle.txIntentRepository.findByIdempotencyKey(owner, purchaseInput().idempotencyKey))
      .resolves.toBeUndefined();
    expect(harness.chainReader.getBalance).not.toHaveBeenCalled();
    expect(harness.chainReader.getAllowance).not.toHaveBeenCalled();
    expect(harness.sender.dispatch).not.toHaveBeenCalled();
  });

  it.each([
    ["wrong owner", { ownerNyxUserId: "other-owner" }],
    ["wrong wallet", { walletId: "other-wallet" }],
    ["wrong quote", { quoteId: "c".repeat(64) }],
    ["wrong contract set", { contractSetHash: "d".repeat(64) }],
    ["unapproved", { status: "PENDING" }],
    ["expired", { expiresAt: "2029-12-31T23:59:59.000Z" }],
    ["below exposure", { approvedCap: "2.2" }]
  ] as const)("fails closed for %s Token cap evidence", async (_name, override) => {
    const harness = createHarness({ authorization: { ...authorization(), ...override } });

    await expect(
      harness.service.prepareSeedPurchase(identity(), purchaseInput())
    ).rejects.toMatchObject({
      code: "TOKEN_CAP_NOT_APPROVED",
      retriable: false
    });
    expect(harness.chainReader.getBalance).not.toHaveBeenCalled();
    expect(harness.sender.dispatch).not.toHaveBeenCalled();
  });

  it("fails closed when the provider changes a price under the same quote reference", async () => {
    const harness = createHarness({ quotePrice: "2.1" });

    await expect(
      harness.service.prepareSeedPurchase(identity(), purchaseInput())
    ).rejects.toMatchObject({ code: "TOKEN_CAP_NOT_APPROVED", retriable: false });
    expect(harness.chainReader.getBalance).not.toHaveBeenCalled();
    expect(harness.effects).toEqual({ claim: 0, sign: 0, submit: 0, broadcast: 0 });
  });

  it("prepares exactly one exact ELF allowance prerequisite and no purchase effect", async () => {
    const harness = createHarness({ allowance: "0" });

    const first = await harness.service.prepareSeedPurchase(identity(), purchaseInput());
    const second = await harness.service.prepareSeedPurchase(identity(), purchaseInput());

    expect(first).toMatchObject({
      prepareId: expect.any(String),
      operation: "TOKEN_SEED_PAYMENT_APPROVE",
      stage: "PREREQUISITE",
      chainId: "AELF",
      approvalRequired: true
    });
    expect(second).toEqual(first);
    const persisted = await bundle.txIntentRepository.getByOwner(owner, first.prepareId);
    expect(persisted).toMatchObject({
      ownerNyxUserId: owner,
      walletId,
      operation: "TOKEN_SEED_PAYMENT_APPROVE",
      workflowStage: "PREREQUISITE",
      status: "PENDING_APPROVAL"
    });
    expect(JSON.parse(persisted?.domainPayloadJson ?? "{}")).toMatchObject({
      method: "Approve",
      symbol: "ELF",
      spender: symbolRegister,
      amount: "2",
      rawAmount: "200000000",
      maxPayment: "2.5",
      quoteId,
      contractSetHash
    });
    expect(harness.sender.dispatch).not.toHaveBeenCalled();
    expect(await countOwnerIntents()).toBe(1);
  });

  it("prepares one purchase target when current exact allowance is sufficient", async () => {
    const harness = createHarness({ allowance: "200000000" });

    const prepared = await harness.service.prepareSeedPurchase(identity(), purchaseInput());

    expect(prepared).toMatchObject({
      operation: "TOKEN_SEED_PURCHASE",
      stage: "TARGET",
      chainId: "AELF"
    });
    const persisted = await bundle.txIntentRepository.getByOwner(owner, prepared.prepareId);
    expect(JSON.parse(persisted?.domainPayloadJson ?? "{}")).toMatchObject({
      method: "Buy",
      symbol: "AGENT",
      priceSymbol: "ELF",
      paymentAmount: "2",
      maxPayment: "2.5",
      issueTo,
      paymentApprovalPrepareId: null
    });
    expect(harness.sender.dispatch).not.toHaveBeenCalled();
  });

  it.each([
    ["expectedFee", (input: PrepareTokenSeedPurchaseInput) => { input.tokenBudget.expectedFee = "0.11"; }],
    ["reserve", (input: PrepareTokenSeedPurchaseInput) => { input.tokenBudget.reserve = "0.21"; }],
    ["expectedPrerequisiteCount", (input: PrepareTokenSeedPurchaseInput) => {
      input.tokenBudget.expectedPrerequisiteCount = 2;
    }],
    ["budget expiry", (input: PrepareTokenSeedPurchaseInput) => {
      input.tokenBudget.expiresAt = "2030-01-01T00:04:00.000Z";
    }]
  ] as const)("rejects purchase idempotency replay when material %s changes", async (_field, mutate) => {
    const harness = createHarness({ allowance: "200000000" });
    await harness.service.prepareSeedPurchase(identity(), purchaseInput());
    const changed = purchaseInput();
    mutate(changed);

    await expect(harness.service.prepareSeedPurchase(identity(), changed)).rejects.toMatchObject({
      code: "IDEMPOTENCY_PAYLOAD_MISMATCH",
      retriable: false
    });
    expect(await countOwnerIntents()).toBe(1);
  });

  it.each([
    ["burnability", (input: PrepareTokenCreateInput) => { input.isBurnable = false; }],
    ["external information", (input: PrepareTokenCreateInput) => {
      input.externalInformation = { website: "https://changed.example.invalid/token" };
    }]
  ] as const)("rejects create idempotency replay when material %s changes", async (_field, mutate) => {
    const purchase = await persistPrerequisite("purchase", "valid");
    const harness = createHarness();
    await harness.service.prepareTokenCreate(identity(), createInput(purchase.prepareId));
    const changed = createInput(purchase.prepareId);
    mutate(changed);

    await expect(harness.service.prepareTokenCreate(identity(), changed)).rejects.toMatchObject({
      code: "IDEMPOTENCY_PAYLOAD_MISMATCH",
      retriable: false
    });
  });

  it("rejects issue idempotency replay when its memo changes", async () => {
    const create = await persistPrerequisite("create", "valid");
    const harness = createHarness();
    await harness.service.prepareTokenIssue(identity(), issueInput(create.prepareId));
    const changed = issueInput(create.prepareId);
    changed.memo = "Changed issue memo";

    await expect(harness.service.prepareTokenIssue(identity(), changed)).rejects.toMatchObject({
      code: "IDEMPOTENCY_PAYLOAD_MISMATCH",
      retriable: false
    });
  });

  it("returns identity-free allowlisted public prepare projections for purchase, create, and issue", async () => {
    const harness = createHarness({ allowance: "200000000" });
    const purchasePublic = await harness.service.prepareSeedPurchase(identity(), purchaseInput());
    const confirmedPurchase = await persistPrerequisite(
      "purchase",
      "valid",
      "token-workflow-public-projection"
    );
    const createPublic = await harness.service.prepareTokenCreate(
      identity(),
      createInput(confirmedPurchase.prepareId)
    );
    const confirmedCreate = await persistPrerequisite("create", "valid");
    const issuePublic = await harness.service.prepareTokenIssue(
      identity(),
      issueInput(confirmedCreate.prepareId)
    );

    for (const projection of [purchasePublic, createPublic, issuePublic]) {
      expect(projection).not.toHaveProperty("walletId");
      expect(projection).not.toHaveProperty("workflowId");
      const serialized = JSON.stringify(projection);
      for (const privateIdentity of [
        walletId,
        owner,
        ownerAelf,
        ownerTdvv,
        issueTo,
        tokenAdapter,
        symbolRegister,
        proxyAelf,
        proxyTdvv,
        tokenProxyHash,
        purchaseTxId,
        createTxId
      ]) {
        expect(serialized).not.toContain(privateIdentity);
      }
      expect(Object.keys(projection.preview.summary)).not.toEqual(
        expect.arrayContaining(["walletId", "owner", "issuer", "recipient", "proxyIssuer", "spender"])
      );
    }
  });

  it("prepares a fresh purchase target only after the exact payment allowance is confirmed", async () => {
    const prerequisiteHarness = createHarness({ allowance: "0" });
    const prerequisite = await prerequisiteHarness.service.prepareSeedPurchase(
      identity(),
      purchaseInput()
    );
    await confirmPrepared(prerequisite, "5".repeat(64));
    const targetHarness = createHarness({ allowance: "200000000" });

    const target = await targetHarness.service.prepareSeedPurchase(identity(), {
      ...purchaseInput(),
      idempotencyKey: "token-purchase-target-idempotency",
      prerequisitePrepareId: prerequisite.prepareId
    });

    expect(target).toMatchObject({
      operation: "TOKEN_SEED_PURCHASE",
      stage: "TARGET"
    });
    const persisted = await bundle.txIntentRepository.getByOwner(owner, target.prepareId);
    const prerequisitePersisted = await bundle.txIntentRepository.getByOwner(
      owner,
      prerequisite.prepareId
    );
    expect(persisted?.workflowId).toBe(prerequisitePersisted?.workflowId);
    expect(JSON.parse(persisted?.domainPayloadJson ?? "{}")).toMatchObject({
      paymentApprovalPrepareId: prerequisite.prepareId
    });
    expect(targetHarness.effects).toEqual({ claim: 0, sign: 0, submit: 0, broadcast: 0 });
  });

  it("prepares create only from a confirmed same-owner purchase row", async () => {
    const prerequisite = await persistPrerequisite("purchase", "valid");
    const harness = createHarness({ seedAllowance: "1" });

    const prepared = await harness.service.prepareTokenCreate(
      identity(),
      createInput(prerequisite.prepareId)
    );

    expect(prepared).toMatchObject({
      operation: "TOKEN_CREATE",
      stage: "TARGET",
      chainId: "AELF"
    });
    const persisted = await bundle.txIntentRepository.getByOwner(owner, prepared.prepareId);
    expect(persisted?.workflowId).toBe("token-workflow-AGENT");
    expect(JSON.parse(persisted?.domainPayloadJson ?? "{}")).toMatchObject({
      method: "CreateToken",
      confirmedSeed: {
        purchasePrepareId: prerequisite.prepareId,
        purchaseTxId,
        seedSymbol,
        tokenSymbol: "AGENT"
      },
      issueChain: "tDVV"
    });
    expect(harness.sender.dispatch).not.toHaveBeenCalled();
  });

  it("maps SEED resolver failures to an identity-free blocked prerequisite", async () => {
    const prerequisite = await persistPrerequisite("purchase", "valid");
    const harness = createHarness({ seedAllowance: "1" });
    harness.chainReader.resolveConfirmedSeed = vi.fn(async () => {
      throw new Error(`private provider failure for ${ownerAelf} and ${walletId}`);
    });

    const error = await harness.service
      .prepareTokenCreate(identity(), createInput(prerequisite.prepareId))
      .catch((caught: unknown) => caught);

    expect(error).toMatchObject({
      code: "TOKEN_EXTERNAL_PREREQUISITE_BLOCKED",
      retriable: true
    });
    expect(JSON.stringify(error)).not.toContain(ownerAelf);
    expect(JSON.stringify(error)).not.toContain(walletId);
    expect(harness.sender.dispatch).not.toHaveBeenCalled();
  });

  it("prepares one exact SEED allowance and requires its confirmation before create", async () => {
    const purchase = await persistPrerequisite("purchase", "valid");
    const prerequisiteHarness = createHarness({ seedAllowance: "0" });
    const prerequisite = await prerequisiteHarness.service.prepareTokenCreate(
      identity(),
      createInput(purchase.prepareId)
    );
    expect(prerequisite).toMatchObject({
      operation: "TOKEN_SEED_APPROVE",
      stage: "PREREQUISITE"
    });
    await confirmPrepared(prerequisite, "6".repeat(64));
    const targetHarness = createHarness({ seedAllowance: "1" });

    const target = await targetHarness.service.prepareTokenCreate(identity(), {
      ...createInput(purchase.prepareId),
      idempotencyKey: "token-create-target-idempotency",
      prerequisitePrepareId: prerequisite.prepareId
    });

    expect(target).toMatchObject({
      operation: "TOKEN_CREATE",
      stage: "TARGET"
    });
    const targetPersisted = await bundle.txIntentRepository.getByOwner(owner, target.prepareId);
    const prerequisitePersisted = await bundle.txIntentRepository.getByOwner(
      owner,
      prerequisite.prepareId
    );
    expect(targetPersisted?.workflowId).toBe(prerequisitePersisted?.workflowId);
    expect(targetHarness.effects).toEqual({ claim: 0, sign: 0, submit: 0, broadcast: 0 });
  });

  it("prepares issue only from a confirmed same-owner create row and bounded supply", async () => {
    const prerequisite = await persistPrerequisite("create", "valid");
    const harness = createHarness();

    const prepared = await harness.service.prepareTokenIssue(
      identity(),
      issueInput(prerequisite.prepareId)
    );

    expect(prepared).toMatchObject({
      operation: "TOKEN_ISSUE",
      stage: "TARGET",
      chainId: "tDVV"
    });
    const persisted = await bundle.txIntentRepository.getByOwner(owner, prepared.prepareId);
    expect(persisted?.workflowId).toBe("token-workflow-AGENT");
    expect(JSON.parse(persisted?.domainPayloadJson ?? "{}")).toMatchObject({
      method: "ForwardCall",
      confirmedCreate: {
        createPrepareId: prerequisite.prepareId,
        createTxId,
        symbol: "AGENT",
        proxyAccountHash: tokenProxyHash
      },
      maxIssueAmount: "500"
    });
    expect(harness.sender.dispatch).not.toHaveBeenCalled();
  });

  it("maps create resolver failures to an identity-free blocked prerequisite", async () => {
    const prerequisite = await persistPrerequisite("create", "valid");
    const harness = createHarness();
    harness.chainReader.resolveConfirmedCreate = vi.fn(async () => {
      throw new Error(`private provider failure for ${ownerTdvv} and ${tokenProxyHash}`);
    });

    const error = await harness.service
      .prepareTokenIssue(identity(), issueInput(prerequisite.prepareId))
      .catch((caught: unknown) => caught);

    expect(error).toMatchObject({
      code: "TOKEN_EXTERNAL_PREREQUISITE_BLOCKED",
      retriable: true
    });
    expect(JSON.stringify(error)).not.toContain(ownerTdvv);
    expect(JSON.stringify(error)).not.toContain(tokenProxyHash);
    expect(harness.sender.dispatch).not.toHaveBeenCalled();
  });

  it.each(prerequisiteCases)(
    "rejects purchase -> create prerequisite with %s through production repositories",
    async (variant, reason) => {
      const prerequisite = await persistPrerequisite("purchase", variant);
      const harness = createHarness({ seedAllowance: "1" });

      await expect(
        harness.service.prepareTokenCreate(identity(), createInput(prerequisite.prepareId))
      ).rejects.toMatchObject({
        code: "TOKEN_PREREQUISITE_INTEGRITY",
        retriable: false,
        details: { reason }
      });
      expect(harness.sender.dispatch).not.toHaveBeenCalled();
    }
  );

  it("rejects pending Token send before the typed dispatch boundary", async () => {
    const prerequisite = await persistPrerequisite("purchase", "valid");
    const harness = createHarness({ seedAllowance: "1" });
    const prepared = await harness.service.prepareTokenCreate(
      identity(),
      createInput(prerequisite.prepareId)
    );

    await expect(
      harness.service.sendTokenCreate(identity(), { prepareId: prepared.prepareId })
    ).rejects.toMatchObject({ code: "TOKEN_APPROVAL_REQUIRED", retriable: false });
    expect(harness.effects).toEqual({ claim: 0, sign: 0, submit: 0, broadcast: 0 });
  });

  it("rejects a forged APPROVED intent when its same-owner approval row remains pending", async () => {
    const prerequisite = await persistPrerequisite("purchase", "valid");
    const harness = createHarness({ seedAllowance: "1" });
    const prepared = await harness.service.prepareTokenCreate(
      identity(),
      createInput(prerequisite.prepareId)
    );
    await bundle.txIntentRepository.updateStatus(owner, prepared.prepareId, {
      status: "APPROVED",
      updatedAt: now
    });

    await expect(
      harness.service.sendTokenCreate(identity(), { prepareId: prepared.prepareId })
    ).rejects.toMatchObject({ code: "TOKEN_APPROVAL_REQUIRED", retriable: false });
    expect(harness.effects).toEqual({ claim: 0, sign: 0, submit: 0, broadcast: 0 });
  });

  it("delegates approved duplicate and concurrent sends only to the WP04 typed one-effect port", async () => {
    const prerequisite = await persistPrerequisite("purchase", "valid");
    const harness = createHarness({ seedAllowance: "1" });
    const prepared = await harness.service.prepareTokenCreate(
      identity(),
      createInput(prerequisite.prepareId)
    );
    await approvePrepared(prepared);

    const [first, second, third] = await Promise.all([
      harness.service.sendTokenCreate(identity(), { prepareId: prepared.prepareId }),
      harness.service.sendTokenCreate(identity(), { prepareId: prepared.prepareId }),
      harness.service.sendTokenCreate(identity(), { prepareId: prepared.prepareId })
    ]);

    expect(second).toEqual(first);
    expect(third).toEqual(first);
    expect(harness.effects).toEqual({ claim: 1, sign: 1, submit: 1, broadcast: 1 });
    expect(harness.sender.dispatch).toHaveBeenCalledWith(
      owner,
      prepared.prepareId,
      "TOKEN_CREATE"
    );
  });

  it("revalidates the separately approved Token cap immediately before purchase send", async () => {
    const cap = authorization();
    const harness = createHarness({ allowance: "200000000", authorization: cap });
    const prepared = await harness.service.prepareSeedPurchase(identity(), purchaseInput());
    await approvePrepared(prepared);
    cap.status = "PENDING";

    await expect(
      harness.service.sendSeedPurchase(identity(), { prepareId: prepared.prepareId })
    ).rejects.toMatchObject({ code: "TOKEN_CAP_NOT_APPROVED", retriable: false });
    expect(harness.effects).toEqual({ claim: 0, sign: 0, submit: 0, broadcast: 0 });
  });

  it("rechecks current global and provider write readiness before WP04 dispatch", async () => {
    const harness = createHarness({ allowance: "200000000" });
    const prepared = await harness.service.prepareSeedPurchase(identity(), purchaseInput());
    await approvePrepared(prepared);

    harness.setGlobalWriteEnabled(false);
    await expect(
      harness.service.sendSeedPurchase(identity(), { prepareId: prepared.prepareId })
    ).rejects.toMatchObject({ code: "WRITES_DISABLED", statusCode: 423 });
    expect(harness.sender.dispatch).not.toHaveBeenCalled();

    harness.setGlobalWriteEnabled(true);
    const tokenConfig = harness.config.token;
    if (tokenConfig === undefined) throw new Error("Token test configuration is missing");
    tokenConfig.chains.AELF.writeEnabled = false;
    await expect(
      harness.service.sendSeedPurchase(identity(), { prepareId: prepared.prepareId })
    ).rejects.toMatchObject({ code: "TOKEN_LIFECYCLE_DISABLED", statusCode: 503 });
    expect(harness.effects).toEqual({ claim: 0, sign: 0, submit: 0, broadcast: 0 });
  });

  it("rejects wrong-owner and wrong-operation Token send references before dispatch", async () => {
    const prerequisite = await persistPrerequisite("purchase", "valid");
    const harness = createHarness({ seedAllowance: "1" });
    const prepared = await harness.service.prepareTokenCreate(
      identity(),
      createInput(prerequisite.prepareId)
    );

    await expect(
      harness.service.sendTokenCreate(
        { ...identity(), userId: `${owner}-other` },
        { prepareId: prepared.prepareId }
      )
    ).rejects.toMatchObject({ code: "TOKEN_INTENT_NOT_FOUND", retriable: false });
    await expect(
      harness.service.sendTokenIssue(identity(), { prepareId: prepared.prepareId })
    ).rejects.toMatchObject({ code: "TOKEN_OPERATION_MISMATCH", retriable: false });
    expect(harness.effects).toEqual({ claim: 0, sign: 0, submit: 0, broadcast: 0 });
  });

  it.each([
    ["DENIED", "TOKEN_APPROVAL_DENIED"],
    ["EXPIRED", "TOKEN_INTENT_EXPIRED"],
    ["FAILED", "TOKEN_SEND_FAILED"]
  ] as const)("rejects %s Token sends before dispatch", async (status, code) => {
    const prerequisite = await persistPrerequisite("purchase", "valid");
    const harness = createHarness({ seedAllowance: "1" });
    const prepared = await harness.service.prepareTokenCreate(
      identity(),
      createInput(prerequisite.prepareId)
    );
    await bundle.txIntentRepository.updateStatus(owner, prepared.prepareId, {
      status,
      updatedAt: now
    });

    await expect(
      harness.service.sendTokenCreate(identity(), { prepareId: prepared.prepareId })
    ).rejects.toMatchObject({ code, retriable: false });
    expect(harness.effects).toEqual({ claim: 0, sign: 0, submit: 0, broadcast: 0 });
  });

  it.each(prerequisiteCases)(
    "revalidates post-prepare purchase -> create %s drift before WP04",
    async (variant, reason) => {
      const prerequisite = await persistPrerequisite("purchase", "valid");
      const harness = createHarness({ seedAllowance: "1" });
      const prepared = await harness.service.prepareTokenCreate(
        identity(),
        createInput(prerequisite.prepareId)
      );
      await approvePrepared(prepared);
      await driftPrerequisite("purchase", prerequisite.prepareId, variant);

      await expect(
        harness.service.sendTokenCreate(identity(), { prepareId: prepared.prepareId })
      ).rejects.toMatchObject({
        code: "TOKEN_PREREQUISITE_INTEGRITY",
        retriable: false,
        details: { reason }
      });
      expect(harness.effects).toEqual({ claim: 0, sign: 0, submit: 0, broadcast: 0 });
    }
  );

  it.each(prerequisiteCases)(
    "revalidates post-prepare create -> issue %s drift before WP04",
    async (variant, reason) => {
      const prerequisite = await persistPrerequisite("create", "valid");
      const harness = createHarness();
      const prepared = await harness.service.prepareTokenIssue(
        identity(),
        issueInput(prerequisite.prepareId)
      );
      await approvePrepared(prepared);
      await driftPrerequisite("create", prerequisite.prepareId, variant);

      await expect(
        harness.service.sendTokenIssue(identity(), { prepareId: prepared.prepareId })
      ).rejects.toMatchObject({
        code: "TOKEN_PREREQUISITE_INTEGRITY",
        retriable: false,
        details: { reason }
      });
      expect(harness.effects).toEqual({ claim: 0, sign: 0, submit: 0, broadcast: 0 });
    }
  );

  it.each(prerequisiteCases)(
    "rejects create -> issue prerequisite with %s through production repositories",
    async (variant, reason) => {
      const prerequisite = await persistPrerequisite("create", variant);
      const harness = createHarness();

      await expect(
        harness.service.prepareTokenIssue(identity(), issueInput(prerequisite.prepareId))
      ).rejects.toMatchObject({
        code: "TOKEN_PREREQUISITE_INTEGRITY",
        retriable: false,
        details: { reason }
      });
      expect(harness.sender.dispatch).not.toHaveBeenCalled();
    }
  );

  function createHarness(options: {
    symbol?: string;
    allowance?: string;
    seedAllowance?: string;
    quotePrice?: string;
    authorization?: TokenBudgetAuthorization | undefined;
  } = {}) {
    const requestedSymbol = options.symbol ?? "AGENT";
    const quoteReader = {
      getTokenSeedQuote: vi.fn(async ({ symbol }: { symbol: string }) => ({
        ...quote(symbol),
        ...(options.quotePrice === undefined ? {} : { priceAmount: options.quotePrice })
      }))
    };
    const chainReader: TokenLifecycleChainReader = {
      getAllowance: vi.fn(async (input) => ({
        ...input,
        amount: input.paymentSymbol === seedSymbol
          ? options.seedAllowance ?? "1"
          : options.allowance ?? "0"
      })),
      getBalance: vi.fn(async (input) => ({ ...input, amount: "1000000000" })),
      getTokenInfo: vi.fn(async (input) => ({ ...input, decimals: 8 })),
      resolveConfirmedSeed: vi.fn(async (input) => ({
        chainId: "AELF" as const,
        purchasePrepareId: input.purchasePrepareId,
        purchaseTxId: input.purchaseTxId,
        seedSymbol,
        tokenSymbol: input.tokenSymbol
      })),
      resolveConfirmedCreate: vi.fn(async (input) => ({
        chainId: "tDVV" as const,
        createPrepareId: input.createPrepareId,
        createTxId: input.createTxId,
        symbol: input.symbol,
        proxyIssuer: ownerTdvv,
        proxyAccountHash: tokenProxyHash,
        totalSupply: "1000",
        issuedSupply: "0"
      }))
    };
    const effects = { claim: 0, sign: 0, submit: 0, broadcast: 0 };
    const dispatchResults = new Map<string, Promise<Awaited<ReturnType<TokenLifecycleSender["dispatch"]>>>>();
    const sender: TokenLifecycleSender = {
      dispatch: vi.fn(async (_owner, prepareId, operation) => {
        const existing = dispatchResults.get(prepareId);
        if (existing !== undefined) return await existing;
        const effect = Promise.resolve().then(() => {
          effects.claim += 1;
          effects.sign += 1;
          effects.submit += 1;
          effects.broadcast += 1;
          return {
            prepareId,
            status: "SENT" as const,
            chainId: operation === "TOKEN_ISSUE" ? "tDVV" as const : "AELF" as const,
            txId: "e".repeat(64)
          };
        });
        dispatchResults.set(prepareId, effect);
        return await effect;
      })
    };
    const authorizationValue = Object.prototype.hasOwnProperty.call(options, "authorization")
      ? options.authorization
      : authorization();
    const budgetAuthorizer = {
      getAuthorization: vi.fn(async () => authorizationValue)
    };
    const config = tokenConfig();
    let globalWriteEnabled = true;
    const service = new TokenLifecycleService(
      {
        config,
        walletRepository: bundle.walletRepository,
        txIntentRepository: bundle.txIntentRepository,
        txDispatchRepository: bundle.txDispatchRepository,
        approvalEventRepository: bundle.approvalEventRepository,
        domainIntentService: new DomainIntentService(bundle.unitOfWork, {
          now: () => now,
          createId: (prefix) => `${prefix}_token_${++fixtureSequence}`
        }),
        quoteReader,
        chainReader,
        budgetAuthorizer,
        isGlobalWriteEnabled: () => globalWriteEnabled,
        sender,
        maxIssueAmount: "500"
      },
      {
        now: () => now,
        workflowIdFactory: () => `token-workflow-${requestedSymbol}`
      }
    );
    return {
      service,
      quoteReader,
      chainReader,
      sender,
      budgetAuthorizer,
      effects,
      config,
      setGlobalWriteEnabled(value: boolean) {
        globalWriteEnabled = value;
      }
    };
  }

  async function approvePrepared(prepared: { approvalId?: string }): Promise<void> {
    if (prepared.approvalId === undefined) throw new Error("prepared intent has no approval");
    await bundle.unitOfWork.decideApprovalAndIntent({
      ownerNyxUserId: owner,
      approvalId: prepared.approvalId,
      decision: "APPROVE",
      decidedAt: now
    });
  }

  async function confirmPrepared(
    prepared: {
      prepareId: string;
      approvalId?: string;
      operation: Parameters<TokenLifecycleSender["dispatch"]>[2];
      chainId: "AELF" | "tDVV";
    },
    txId: string
  ): Promise<void> {
    await approvePrepared(prepared);
    const intent = await bundle.txIntentRepository.getByOwner(owner, prepared.prepareId);
    if (intent === undefined) throw new Error("prepared prerequisite was not persisted");
    await bundle.txDispatchRepository.create({
      prepareId: intent.id,
      ownerNyxUserId: owner,
      walletId: intent.walletId,
      walletType: "EOA",
      operation: prepared.operation,
      chainId: prepared.chainId,
      payloadHash: intent.payloadHash,
      workerDispatchRef: `worker_confirm_reference_${++fixtureSequence}`,
      claimedAt: now,
      updatedAt: now
    });
    await bundle.txDispatchRepository.transition(owner, intent.id, {
      expectedStates: ["CLAIMED"],
      state: "SIGNED",
      txId,
      signedDigest,
      signedAt: now,
      updatedAt: now
    });
    await bundle.txDispatchRepository.transition(owner, intent.id, {
      expectedStates: ["SIGNED"],
      state: "SUBMITTED",
      submittedAt: now,
      updatedAt: now
    });
    await bundle.txIntentRepository.updateStatus(owner, intent.id, {
      status: "CONFIRMED",
      txId,
      updatedAt: now
    });
  }

  async function driftPrerequisite(
    family: "purchase" | "create",
    prepareId: string,
    variant: (typeof prerequisiteCases)[number][0]
  ): Promise<void> {
    if (variant === "wrong owner") {
      await database.run(
        "UPDATE tx_intents SET owner_nyx_user_id = ? WHERE id = ?",
        [`${owner}-other`, prepareId]
      );
      return;
    }
    if (variant === "wrong wallet") {
      await database.run(
        "UPDATE tx_intents SET wallet_id = ? WHERE id = ?",
        [`${walletId}-other-owner`, prepareId]
      );
      return;
    }
    if (variant === "wrong workflow") {
      await database.run(
        "UPDATE tx_intents SET workflow_id = ? WHERE id = ?",
        ["token-workflow-drift", prepareId]
      );
      return;
    }
    if (variant === "wrong operation kind") {
      const operation = family === "purchase" ? "TOKEN_ISSUE" : "TOKEN_SEED_PURCHASE";
      await database.run(
        "UPDATE tx_intents SET operation = ?, domain_kind = ? WHERE id = ?",
        [operation, operation, prepareId]
      );
      return;
    }
    if (variant === "wrong workflowStage") {
      await database.run(
        "UPDATE tx_intents SET workflow_stage = 'PREREQUISITE' WHERE id = ?",
        [prepareId]
      );
      return;
    }
    if (variant === "unconfirmed") {
      await database.run(
        "UPDATE tx_intents SET status = 'APPROVED' WHERE id = ?",
        [prepareId]
      );
      return;
    }
    if (variant === "failed") {
      await database.run(
        "UPDATE tx_intents SET status = 'FAILED' WHERE id = ?",
        [prepareId]
      );
      return;
    }
    if (variant === "unknown") {
      await database.run(
        "UPDATE tx_dispatches SET state = 'UNKNOWN', last_error_code = 'SUBMISSION_UNKNOWN' WHERE prepare_id = ?",
        [prepareId]
      );
      return;
    }
    if (variant === "stale") {
      await database.run(
        "UPDATE tx_intents SET expires_at = '2029-12-31T23:59:59.000Z' WHERE id = ?",
        [prepareId]
      );
      return;
    }
    await database.run(
      "UPDATE tx_intents SET tx_id = ? WHERE id = ?",
      ["4".repeat(64), prepareId]
    );
  }

  async function persistPrerequisite(
    family: "purchase" | "create",
    variant: (typeof prerequisiteCases)[number][0] | "valid",
    requestedWorkflowId = "token-workflow-AGENT"
  ): Promise<{ prepareId: string }> {
    const expected = prerequisiteFixture(family);
    const wrongKind = family === "purchase"
      ? prerequisiteFixture("create")
      : prerequisiteFixture("purchase");
    const wrongStage = seedApprovalFixture();
    const fixture = variant === "wrong operation kind"
      ? wrongKind
      : variant === "wrong workflowStage"
        ? wrongStage
        : expected;
    const rowOwner = variant === "wrong owner" ? `${owner}-other` : owner;
    const rowWallet = variant === "wrong owner"
      ? `${walletId}-other-owner`
      : walletId;
    const workflowId = requestedWorkflowId;
    const summaryWorkflowId = variant === "wrong workflow"
      ? "token-workflow-other"
      : workflowId;
    const stale = variant === "stale";
    const rowExpiresAt = stale ? "2029-12-31T23:59:59.000Z" : expiresAt;
    const observedAt = stale ? "2029-12-31T23:55:00.000Z" : now.toISOString();
    const fixturePayload = structuredClone(fixture.payload);
    if (fixture.kind === "TOKEN_SEED_PURCHASE") {
      fixturePayload.quotedAt = observedAt;
      fixturePayload.quoteExpiresAt = rowExpiresAt;
    }
    const domainIntentService = new DomainIntentService(bundle.unitOfWork, {
      now: () => now,
      createId: (prefix) => `${prefix}_matrix_${++fixtureSequence}`
    });
    const prepared = await domainIntentService.prepare({
      ownerNyxUserId: rowOwner,
      walletId: rowWallet,
      chainId: fixture.chainId,
      fromAddress: rowOwner === owner ? ownerAelf : address("J", "AELF"),
      toAddress: fixture.toAddress,
      kind: fixture.kind,
      idempotencyKey: `matrix-${family}-${variant.replace(/[^a-z0-9]+/giu, "-")}-${fixtureSequence}`,
      workflowId,
      workflowStage: fixture.stage,
      payload: fixturePayload,
      summary: {
        action: fixture.kind,
        walletId: rowWallet,
        workflowId: summaryWorkflowId,
        symbol: "AGENT",
        deadline: rowExpiresAt
      },
      providerSnapshot: fixture.snapshot(observedAt, rowExpiresAt),
      riskLevel: "HIGH",
      expiresAt: rowExpiresAt,
      createdAt: observedAt
    });
    const finalize = async (prepareId: string): Promise<{ prepareId: string }> => {
      if (variant === "wrong wallet") {
        await database.run(
          "UPDATE tx_intents SET wallet_id = ? WHERE id = ?",
          [`${walletId}-other-owner`, prepareId]
        );
        await database.run(
          "UPDATE tx_dispatches SET wallet_id = ? WHERE prepare_id = ?",
          [`${walletId}-other-owner`, prepareId]
        );
      }
      return { prepareId };
    };
    if (variant === "unconfirmed") return await finalize(prepared.intent.id);

    await bundle.unitOfWork.decideApprovalAndIntent({
      ownerNyxUserId: rowOwner,
      approvalId: prepared.approval.id,
      decision: "APPROVE",
      decidedAt: observedAt
    });
    const approved = await bundle.txIntentRepository.getByOwner(rowOwner, prepared.intent.id);
    if (approved === undefined) throw new Error("matrix prerequisite was not persisted");
    await bundle.txDispatchRepository.create({
      prepareId: approved.id,
      ownerNyxUserId: rowOwner,
      walletId: rowWallet,
      walletType: "EOA",
      operation: fixture.kind,
      chainId: approved.chainId,
      payloadHash: approved.payloadHash,
      workerDispatchRef: `worker_matrix_${fixtureSequence}`,
      claimedAt: observedAt,
      updatedAt: observedAt
    });
    if (variant === "failed") {
      await bundle.txDispatchRepository.transition(rowOwner, approved.id, {
        expectedStates: ["CLAIMED"],
        state: "FAILED",
        lastErrorCode: "PROVIDER_REJECTED",
        updatedAt: observedAt
      });
      await bundle.txIntentRepository.updateStatus(rowOwner, approved.id, {
        status: "FAILED",
        errorCode: "PROVIDER_REJECTED",
        updatedAt: observedAt
      });
      return await finalize(approved.id);
    }
    const durableTxId = family === "purchase" ? purchaseTxId : createTxId;
    if (variant === "unknown") {
      await bundle.txDispatchRepository.transition(rowOwner, approved.id, {
        expectedStates: ["CLAIMED"],
        state: "UNKNOWN",
        lastErrorCode: "SUBMISSION_UNKNOWN",
        updatedAt: observedAt
      });
      await bundle.txIntentRepository.updateStatus(rowOwner, approved.id, {
        status: "CONFIRMED",
        txId: durableTxId,
        updatedAt: observedAt
      });
      return await finalize(approved.id);
    }
    await bundle.txDispatchRepository.transition(rowOwner, approved.id, {
      expectedStates: ["CLAIMED"],
      state: "SIGNED",
      txId: durableTxId,
      signedDigest,
      signedAt: observedAt,
      updatedAt: observedAt
    });
    await bundle.txDispatchRepository.transition(rowOwner, approved.id, {
      expectedStates: ["SIGNED"],
      state: "SUBMITTED",
      submittedAt: observedAt,
      updatedAt: observedAt
    });
    await bundle.txIntentRepository.updateStatus(rowOwner, approved.id, {
      status: "CONFIRMED",
      txId: variant === "persisted txId mismatch" ? "3".repeat(64) : durableTxId,
      updatedAt: observedAt
    });
    return await finalize(approved.id);
  }

  async function countOwnerIntents(): Promise<number> {
    let count = 0;
    for (const idempotencyKey of [purchaseInput().idempotencyKey]) {
      if (await bundle.txIntentRepository.findByIdempotencyKey(owner, idempotencyKey)) count += 1;
    }
    return count;
  }
});

function identity() {
  return {
    userId: owner,
    scopes: [],
    roles: [],
    isAdmin: false,
    hasIdentityToken: true,
    hasDelegationToken: false
  };
}

function createInput(purchasePrepareId: string): PrepareTokenCreateInput {
  return {
    walletId,
    chainId: "AELF",
    purchasePrepareId,
    symbol: "AGENT",
    tokenName: "Agent Token",
    totalSupply: "1000",
    decimals: 8,
    issuer: ownerTdvv,
    targetIssueChain: "tDVV",
    isBurnable: true,
    externalInformation: { website: "https://example.invalid/token" },
    idempotencyKey: `token-create-${purchasePrepareId}`
  };
}

function issueInput(createPrepareId: string): PrepareTokenIssueInput {
  return {
    walletId,
    chainId: "tDVV",
    createPrepareId,
    symbol: "AGENT",
    amount: "500",
    recipient: ownerTdvv,
    memo: "Initial bounded issue",
    idempotencyKey: `token-issue-${createPrepareId}`
  };
}

function purchaseInput(): PrepareTokenSeedPurchaseInput {
  return {
    walletId,
    chainId: "AELF",
    symbol: "AGENT",
    issueTo,
    quoteId,
    maximumPayment: "2.5",
    tokenBudget: {
      authorizationId: "token-budget-authorization",
      approvedCap: "3",
      projectedExposure: "2.3",
      expectedFee: "0.1",
      reserve: "0.2",
      expectedPrerequisiteCount: 1,
      expiresAt
    },
    idempotencyKey: "token-purchase-idempotency"
  };
}

function authorization(): TokenBudgetAuthorization {
  return {
    authorizationId: "token-budget-authorization",
    ownerNyxUserId: owner,
    walletId,
    status: "APPROVED",
    quoteId,
    contractSetHash,
    paymentAmount: "2",
    approvedCap: "3",
    projectedExposure: "2.3",
    expectedFee: "0.1",
    reserve: "0.2",
    expectedPrerequisiteCount: 1,
    expiresAt
  };
}

function quote(symbol = "AGENT"): EforestTokenSeedQuote {
  return {
    symbol,
    tokenType: "FT",
    status: "AVAILABLE",
    priceSymbol: "ELF",
    priceAmount: "2",
    quoteId,
    contractSetHash,
    quotedAt: now.toISOString(),
    expiresAt
  };
}

interface PrerequisiteFixture {
  kind: "TOKEN_SEED_PURCHASE" | "TOKEN_SEED_APPROVE" | "TOKEN_CREATE";
  chainId: "AELF";
  stage: "PREREQUISITE" | "TARGET";
  toAddress: string;
  payload: PublicJsonObject;
  snapshot(observedAt: string, rowExpiresAt: string): ReturnType<typeof createProviderSnapshot>;
}

function prerequisiteFixture(family: "purchase" | "create"): PrerequisiteFixture {
  if (family === "purchase") {
    return {
      kind: "TOKEN_SEED_PURCHASE",
      chainId: "AELF",
      stage: "TARGET",
      toAddress: symbolRegister,
      payload: {
        contract: symbolRegister,
        method: "Buy",
        contractInput: { symbol: "AGENT", issueTo },
        symbol: "AGENT",
        priceSymbol: "ELF",
        paymentAmount: "2",
        paymentDecimals: 8,
        maxPayment: "2.5",
        issueTo,
        quoteId,
        quotedAt: now.toISOString(),
        quoteExpiresAt: expiresAt,
        contractSetHash,
        paymentApprovalPrepareId: null
      },
      snapshot: (observedAt, rowExpiresAt) => createProviderSnapshot({
        provider: "eforest",
        packageVersion: "0.4.3",
        chainId: "AELF",
        contracts: { multiToken: multiTokenAelf, symbolRegister, tokenAdapter },
        observedAt,
        expiresAt: rowExpiresAt,
        quote: {
          symbol: "AGENT",
          tokenType: "FT",
          status: "AVAILABLE",
          priceSymbol: "ELF",
          priceAmount: "2",
          maxPayment: "2.5",
          quoteId,
          contractSetHash,
          quotedAt: observedAt,
          expiresAt: rowExpiresAt
        }
      })
    };
  }
  return {
    kind: "TOKEN_CREATE",
    chainId: "AELF",
    stage: "TARGET",
    toAddress: tokenAdapter,
    payload: {
      contract: tokenAdapter,
      method: "CreateToken",
      contractInput: {
        symbol: "AGENT",
        tokenName: "Agent Token",
        seedSymbol,
        totalSupply: "1000",
        decimals: 8,
        owner: ownerAelf,
        issuer: ownerTdvv,
        isBurnable: true,
        issueChainId: 1_866_392,
        externalInfo: { value: { website: "https://example.invalid/token" } }
      },
      confirmedSeed: {
        chainId: "AELF",
        purchasePrepareId: "prep_purchase_fixture",
        purchaseTxId,
        seedSymbol,
        tokenSymbol: "AGENT"
      },
      issueChain: "tDVV",
      contractSetHash
    },
    snapshot: (observedAt, rowExpiresAt) => createProviderSnapshot({
      provider: "eforest",
      packageVersion: "0.4.3",
      chainId: "AELF",
      contracts: { multiToken: multiTokenAelf, symbolRegister, tokenAdapter },
      observedAt,
      expiresAt: rowExpiresAt,
      simulation: { contractSetHash, succeeded: true }
    })
  };
}

function seedApprovalFixture(): PrerequisiteFixture {
  return {
    kind: "TOKEN_SEED_APPROVE",
    chainId: "AELF",
    stage: "PREREQUISITE",
    toAddress: multiTokenAelf,
    payload: {
      contract: multiTokenAelf,
      method: "Approve",
      contractInput: { symbol: seedSymbol, spender: tokenAdapter, amount: "1" },
      confirmedSeed: {
        chainId: "AELF",
        purchasePrepareId: "prep_purchase_fixture",
        purchaseTxId,
        seedSymbol,
        tokenSymbol: "AGENT"
      },
      spender: tokenAdapter,
      maxSeedAmount: "1",
      contractSetHash
    },
    snapshot: (observedAt, rowExpiresAt) => createProviderSnapshot({
      provider: "eforest",
      packageVersion: "0.4.3",
      chainId: "AELF",
      contracts: { multiToken: multiTokenAelf, symbolRegister, tokenAdapter },
      observedAt,
      expiresAt: rowExpiresAt,
      simulation: { contractSetHash, succeeded: true }
    })
  };
}

function tokenConfig(): EforestProviderConfig {
  return {
    enabled: true,
    apiBaseUrl: "https://forest.example/api/",
    quoteTtlMs: 60_000,
    timeoutMs: 5_000,
    circuitFailureThreshold: 3,
    circuitOpenMs: 30_000,
    maxMetadataBytes: 16_384,
    maxRoyaltyBps: 1_000,
    maxSupply: "1000000000000000000",
    maxPaymentBySymbol: {},
    allowedSymbolPrefixes: [],
    chains: {
      AELF: { writeEnabled: false },
      tDVV: { writeEnabled: false }
    },
    token: {
      quoteEnabled: true,
      tokenType: "FT",
      paymentSymbol: "ELF",
      quoteTtlMs: 60_000,
      providerPackageVersion: "0.4.3",
      chains: {
        AELF: {
          writeEnabled: true,
          contracts: {
            multiToken: multiTokenAelf,
            symbolRegister,
            tokenAdapter,
            proxy: proxyAelf
          }
        },
        tDVV: {
          writeEnabled: true,
          contracts: { multiToken: multiTokenTdvv, proxy: proxyTdvv }
        }
      },
      contractSet: {
        schemaVersion: 1,
        provider: "eforest",
        providerPackageVersion: "0.4.3",
        apiBaseUrl: "https://forest.example/api/",
        tokenType: "FT",
        paymentSymbol: "ELF",
        quoteTtlMs: 60_000,
        chains: {
          AELF: {
            rpcUrl: "https://aelf-node.example/rpc/",
            contracts: {
              multiToken: multiTokenAelf,
              symbolRegister,
              tokenAdapter,
              proxy: proxyAelf
            }
          },
          tDVV: {
            rpcUrl: "https://tdvv-node.example/rpc/",
            contracts: { multiToken: multiTokenTdvv, proxy: proxyTdvv }
          }
        }
      }
    }
  };
}
