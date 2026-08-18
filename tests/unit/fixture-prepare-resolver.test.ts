import fastify from "fastify";
import { describe, expect, it, vi } from "vitest";
import { buildReviewedFixturePlan } from "../../scripts/fixture-plan-builder.js";
import {
  FIXTURE_STEP_CATALOG,
  bindFixturePersistedIntent,
  bindFixturePredecessors,
  bindFixtureResolvedPrepare,
  createInitialFixtureLedger,
  fixtureDigest,
  fixtureResolvedRequestHash,
  fixtureWorkflowGroup,
  reserveFixtureExposure,
  settleFixtureExposure,
  transitionFixtureStep,
  type FixtureFreshPrepareFacts,
  type FixturePlanStep,
  type FixturePrepareFieldBinding,
  type FixturePrepareBody,
  type FixtureResolvedPrepareRequest,
  type FixtureStepId,
  type PrivateFixtureLedger,
  type ReviewedFixturePlan
} from "../../src/domain/fixture-closure.js";
import {
  parseFixtureFreshPrepareFacts,
  resolveFixturePrepareRequest
} from "../../src/services/fixture-prepare-resolver.js";
import { registerErrorHandler } from "../../src/plugins/error-handler.js";
import { registerTracePlugin } from "../../src/plugins/trace.js";
import { registerDaoWriteRoutes } from "../../src/routes/dao-write.js";
import { registerNftWriteRoutes } from "../../src/routes/nft-write.js";
import { registerTokenLifecycleRoutes } from "../../src/routes/token-lifecycle.js";
import type { DaoWriteService } from "../../src/services/dao-write-service.js";
import type { NftWriteService } from "../../src/services/nft-write-service.js";
import type { TokenLifecycleService } from "../../src/services/token-lifecycle-service.js";

describe("fixture prepare resolver", () => {
  it("keeps NFT SEED on AELF and executes collection plus trade lifecycle on tDVV", () => {
    const plan = fixturePlan();
    const chainByStep = new Map(plan.steps.map((step) => [step.stepId, step.chainId]));
    expect(chainByStep.get("NFT-SEED-PAYMENT-APPROVE")).toBe("AELF");
    expect(chainByStep.get("NFT-SEED-PURCHASE")).toBe("AELF");
    expect(chainByStep.get("NFT-COLLECTION-APPROVE")).toBe("tDVV");
    expect(chainByStep.get("NFT-COLLECTION-CREATE")).toBe("tDVV");
    expect(chainByStep.get("NFT-ITEM-CREATE")).toBe("tDVV");
    expect(chainByStep.get("NFT-LIST")).toBe("tDVV");
    expect(chainByStep.get("NFT-BUY")).toBe("tDVV");
    expect(chainByStep.get("NFT-RETURN")).toBe("tDVV");
  });

  it("binds item creation to itemSupply=10000 and each trade to tradeQuantity=1", () => {
    const graph = resolveGraph();
    const item = graph.captures.find(({ step }) => step.stepId === "NFT-ITEM-CREATE")!;
    const listing = graph.captures.find(({ step }) => step.stepId === "NFT-LIST")!;
    const purchase = graph.captures.find(({ step }) => step.stepId === "NFT-BUY")!;
    const returned = graph.captures.find(({ step }) => step.stepId === "NFT-RETURN")!;
    expect(item.resolved.body.totalSupply).toBe("10000");
    expect(listing.resolved.body.quantity).toBe("1");
    expect(purchase.resolved.body.quantity).toBe("1");
    expect(returned.resolved.body.quantity).toBe("1");
  });

  it.each([
    ["FT-CREATE", "symbol", "FT-SEED-PURCHASE"],
    ["NFT-COLLECTION-CREATE", "symbol", "NFT-SEED-PURCHASE"],
    ["NFT-LIST", "symbol", "NFT-ITEM-CREATE"]
  ] as const)("declares the exact ancestor for %s.%s", (stepId, target, ancestorStepId) => {
    const step = fixturePlan().steps.find((entry) => entry.stepId === stepId)!;
    const binding = step.prepareSpec.bindings.find((entry) => entry.target === target);

    expect(binding).toMatchObject({
      source: "PREDECESSOR_PUBLIC_FACT",
      field: "symbol",
      ancestorStepId
    });
  });

  it.each([
    ["FT-CREATE", "FT-SEED-APPROVE", "NYXGOVA", "NYXGOV"],
    ["NFT-COLLECTION-CREATE", "NFT-COLLECTION-APPROVE", "NYXARTA-0", "NYXART-0"],
    ["NFT-LIST", "NFT-LIST-APPROVE", "NYXARTA-1", "NYXART-1"]
  ] as const)(
    "resolves %s.symbol from its declared ancestor instead of immediate %s",
    (stepId, immediateStepId, immediateSymbol, expectedAncestorSymbol) => {
      const graph = resolveGraph(stepId);
      const capture = graph.captures.at(-1)!;
      const driftedLedger = {
        ...capture.ledgerBeforeBinding,
        steps: capture.ledgerBeforeBinding.steps.map((step) => step.stepId === immediateStepId
          ? { ...step, publicObservation: { ...step.publicObservation!, symbol: immediateSymbol } }
          : step)
      } as PrivateFixtureLedger;

      const resolved = resolveFixturePrepareRequest({
        plan: graph.plan,
        ledger: driftedLedger,
        stepId: capture.step.stepId,
        prepareFacts: freshPrepareFacts(graph.plan, capture.step),
        predecessorBindings: capture.resolved.predecessorBindings
      });

      expect(resolved.body.symbol).toBe(expectedAncestorSymbol);
    }
  );

  it.each(["NFT-BUY-APPROVE", "NFT-BUY"] as const)(
    "resolves %s listingId from the fresh provider listing instead of an NFT-LIST event identity",
    (stepId) => {
      const graph = resolveGraph(stepId);
      const capture = graph.captures.at(-1)!;
      const nftList = capture.ledgerBeforeBinding.steps.find(({ stepId: id }) => id === "NFT-LIST")!;
      const binding = capture.step.prepareSpec.bindings.find(({ target }) => target === "listingId");

      expect(nftList.publicObservation).not.toHaveProperty("publicId");
      expect(binding).toMatchObject({ source: "FRESH_FACT", field: "listingId" });
      expect(capture.resolved.body.listingId).toBe("provider-listing-18");
    }
  );

  it("resolves the closed 18-step graph with route, body, digest, workflow, and prepare continuity", () => {
    const result = resolveGraph();

    expect(result.captures).toHaveLength(FIXTURE_STEP_CATALOG.length);
    for (const capture of result.captures) {
      const { step, resolved, ledgerBeforeBinding } = capture;
      expect(resolved).toMatchObject({
        stepId: step.stepId,
        operation: step.operation,
        preparePath: step.preparePath,
        logicalWorkflowId: step.workflowId,
        idempotencyKey: step.idempotencyKey,
        reviewedRequestDigest: step.requestDigest
      });
      expect(resolved.body).toMatchObject({
        walletId: result.plan.wallets[step.walletRole].walletId,
        chainId: step.chainId,
        idempotencyKey: step.idempotencyKey
      });
      expect(resolved.resolvedRequestHash).toBe(fixtureResolvedRequestHash(
        step,
        resolved.body,
        resolved.predecessorBindings,
        resolved.expectedWorkflowId
      ));
      for (const binding of step.prepareSpec.bindings) {
        expect(readPath(resolved.body, binding.target), `${step.stepId}.${binding.target}`).toEqual(
          expectedBindingValue(result.plan, ledgerBeforeBinding, step, binding)
        );
      }
    }
  });

  it.each(FIXTURE_STEP_CATALOG)("rejects deleting every reviewed $stepId body binding", (descriptor) => {
    const capture = resolveGraph(descriptor.stepId).captures.at(-1)!;

    for (const binding of capture.step.prepareSpec.bindings) {
      const body = structuredClone(capture.resolved.body) as Record<string, unknown>;
      deletePath(body, binding.target);
      expect(
        () => bindFixtureResolvedPrepare(capture.ledgerBeforeBinding, {
          ...capture.resolved,
          body: body as FixturePrepareBody
        }),
        `${capture.step.stepId}.${binding.target}`
      ).toThrow("Fixture resolved request hash does not bind the route body");
    }
  });

  it.each(FIXTURE_STEP_CATALOG)("rejects a missing fresh fact for $stepId", (descriptor) => {
    const plan = fixturePlan();
    const step = plan.steps.find(({ stepId }) => stepId === descriptor.stepId)!;
    const facts = structuredClone(freshPrepareFacts(plan, step)) as unknown as Record<string, unknown>;
    const requiredFields = Object.keys(facts).filter((field) => field !== "kind");

    for (const field of requiredFields) {
      const candidate = structuredClone(facts);
      delete candidate[field];
      expect(
        () => parseFixtureFreshPrepareFacts(candidate, step.stepId),
        `${step.stepId}.${field}`
      ).toThrow();
    }
  });

  it("rejects a non-hash DAO proposal identity before route dispatch", () => {
    const graph = resolveGraph("DAO-VOTE");
    const capture = graph.captures.at(-1)!;
    const driftedLedger = {
      ...capture.ledgerBeforeBinding,
      steps: capture.ledgerBeforeBinding.steps.map((step) => step.stepId === "DAO-PROPOSAL"
        ? {
            ...step,
            publicObservation: { ...step.publicObservation!, publicId: "proposal-not-a-hash" }
          }
        : step)
    } as PrivateFixtureLedger;

    expect(() => resolveFixturePrepareRequest({
      plan: graph.plan,
      ledger: driftedLedger,
      stepId: capture.step.stepId,
      prepareFacts: freshPrepareFacts(graph.plan, capture.step),
      predecessorBindings: capture.resolved.predecessorBindings
    })).toThrow("Fixture confirmed predecessor publicId is not a canonical digest");
  });

  it("passes every resolved body through the real Fastify schema into inert services", async () => {
    const app = fastify({ logger: false, ajv: { customOptions: { removeAdditional: false } } });
    await registerTracePlugin(app);
    registerErrorHandler(app);
    app.decorateRequest("identity");
    app.addHook("onRequest", async (request) => {
      request.identity = {
        userId: "fixture-owner",
        scopes: ["aelf:gateway"],
        roles: [],
        isAdmin: false,
        hasIdentityToken: true,
        hasDelegationToken: true
      };
    });
    const inert = () => vi.fn(async () => { throw new Error("inert fixture provider"); });
    const routeSpies = {
      "/tokens/seeds/purchase/prepare": inert(),
      "/tokens/create/prepare": inert(),
      "/tokens/issues/prepare": inert(),
      "/dao/organizations/prepare": inert(),
      "/dao/proposals/prepare": inert(),
      "/dao/votes/prepare": inert(),
      "/nfts/collections/seeds/purchase/prepare": inert(),
      "/nfts/collections/prepare": inert(),
      "/nfts/items/prepare": inert(),
      "/nfts/listings/prepare": inert(),
      "/nfts/purchases/prepare": inert(),
      "/nfts/transfers/prepare": inert()
    } as const;
    await registerTokenLifecycleRoutes(app, {
      getSeedQuote: vi.fn(),
      prepareSeedPurchase: routeSpies["/tokens/seeds/purchase/prepare"],
      sendSeedPurchase: vi.fn(),
      prepareTokenCreate: routeSpies["/tokens/create/prepare"],
      sendTokenCreate: vi.fn(),
      prepareTokenIssue: routeSpies["/tokens/issues/prepare"],
      sendTokenIssue: vi.fn()
    } as unknown as TokenLifecycleService);
    await registerDaoWriteRoutes(app, {
      prepareOrganization: routeSpies["/dao/organizations/prepare"],
      sendOrganization: vi.fn(),
      prepareProposal: routeSpies["/dao/proposals/prepare"],
      sendProposal: vi.fn(),
      prepareVote: routeSpies["/dao/votes/prepare"],
      sendVote: vi.fn()
    } as unknown as DaoWriteService);
    await registerNftWriteRoutes(app, {
      getCollectionSeedQuote: vi.fn(),
      prepareCollectionSeedPurchase: routeSpies["/nfts/collections/seeds/purchase/prepare"],
      sendCollectionSeedPurchase: vi.fn(),
      prepareCollection: routeSpies["/nfts/collections/prepare"],
      sendCollection: vi.fn(),
      prepareItem: routeSpies["/nfts/items/prepare"],
      sendItem: vi.fn(),
      prepareListing: routeSpies["/nfts/listings/prepare"],
      sendListing: vi.fn(),
      preparePurchase: routeSpies["/nfts/purchases/prepare"],
      sendPurchase: vi.fn(),
      prepareTransfer: routeSpies["/nfts/transfers/prepare"],
      sendTransfer: vi.fn()
    } as unknown as NftWriteService);

    try {
      for (const capture of resolveGraph().captures) {
        const spy = routeSpies[capture.resolved.preparePath as keyof typeof routeSpies];
        const response = await app.inject({
          method: "POST",
          url: capture.resolved.preparePath,
          payload: capture.resolved.body
        });
        expect(response.statusCode, `${capture.step.stepId}: ${response.body}`).toBe(500);
        expect(spy).toHaveBeenLastCalledWith(expect.any(Object), capture.resolved.body);
      }
    } finally {
      await app.close();
    }
  });
});

interface ResolverCapture {
  readonly step: FixturePlanStep;
  readonly resolved: FixtureResolvedPrepareRequest;
  readonly ledgerBeforeBinding: PrivateFixtureLedger;
}

function resolveGraph(stopAt?: FixtureStepId): {
  readonly plan: ReviewedFixturePlan;
  readonly captures: readonly ResolverCapture[];
} {
  const plan = fixturePlan();
  let ledger = createInitialFixtureLedger(plan, "2026-08-14T00:00:00.000Z");
  const captures: ResolverCapture[] = [];
  const workflowByGroup = new Map<string, string>();

  for (const [index, step] of plan.steps.entries()) {
    const predecessorBindings = step.predecessorStepIds.map((stepId) => {
      const predecessor = ledger.steps.find((entry) => entry.stepId === stepId)!;
      return {
        stepId,
        effectDigest: predecessor.publicObservation!.effectDigest,
        stateDigest: predecessor.publicObservation!.observedStateDigest
      };
    });
    ledger = bindFixturePredecessors(ledger, step.stepId, predecessorBindings);
    ledger = reserveFixtureExposure(ledger, step.stepId, {
      valueRaw: "0",
      newAllowanceRaw: "0",
      feeReserveRaw: "1"
    });
    const resolved = resolveFixturePrepareRequest({
      plan,
      ledger,
      stepId: step.stepId,
      prepareFacts: freshPrepareFacts(plan, step),
      predecessorBindings
    });
    const group = fixtureWorkflowGroup(step.stepId);
    expect(resolved.expectedWorkflowId).toBe(workflowByGroup.get(group));
    captures.push({ step, resolved, ledgerBeforeBinding: ledger });
    if (step.stepId === stopAt) break;

    ledger = bindFixtureResolvedPrepare(ledger, resolved);
    const workflowId = resolved.expectedWorkflowId ?? `actual-${group}`;
    workflowByGroup.set(group, workflowId);
    const persistedIntentPayloadHash = fixtureDigest({ path: resolved.preparePath, body: resolved.body });
    const prepareId = `prepare-${step.stepId.toLowerCase()}`;
    const previewDigest = fixtureDigest({ kind: "preview", index });
    const approvalDigest = fixtureDigest({ kind: "approval", index });
    ledger = bindFixturePersistedIntent(ledger, step.stepId, {
      resolvedWorkflowId: workflowId,
      persistedIntentPayloadHash
    });
    ledger = transitionFixtureStep(ledger, step.stepId, "PREPARED", {
      prepareId,
      previewDigest,
      resolvedWorkflowId: workflowId,
      persistedIntentPayloadHash
    });
    ledger = transitionFixtureStep(ledger, step.stepId, "APPROVED", {
      prepareId,
      previewDigest,
      approvalDigest
    });
    ledger = transitionFixtureStep(ledger, step.stepId, "SENT", {
      prepareId,
      previewDigest,
      approvalDigest
    });
    const transactionId = fixtureDigest({ kind: "transaction", index });
    const effectDigest = fixtureDigest({ kind: "effect", index });
    const observedStateDigest = fixtureDigest({ kind: "state", index });
    ledger = settleFixtureExposure(ledger, step.stepId, {
      valueRaw: "0",
      newAllowanceRaw: "0",
      feeReserveRaw: "1",
      transactionId,
      effectDigest
    });
    ledger = transitionFixtureStep(ledger, step.stepId, "CONFIRMED", {
      prepareId,
      previewDigest,
      approvalDigest,
      publicObservation: {
        symbol: observationSymbol(step),
        ...(["DAO-CREATE", "DAO-PROPOSAL"].includes(step.stepId)
          ? { publicId: observationPublicId(step) }
          : {}),
        transactionId,
        aelfScanUrl: `https://testnet.aelfscan.io/${step.chainId}/tx/${transactionId}`,
        effectKind: step.expectedEffectKind,
        effectDigest,
        observedStateDigest
      }
    });
  }
  return { plan, captures };
}

function freshPrepareFacts(plan: ReviewedFixturePlan, step: FixturePlanStep): FixtureFreshPrepareFacts {
  const kind = step.stepId;
  const parse = (value: unknown) => parseFixtureFreshPrepareFacts(value, kind);
  if (kind === "FT-SEED-PAYMENT-APPROVE" || kind === "FT-SEED-PURCHASE") {
    return parse({
      kind,
      symbol: "NYXGOV",
      quoteId: "1".repeat(64),
      maximumPayment: "2.5",
      tokenBudget: {
        authorizationId: `budget-${kind.toLowerCase()}`,
        approvedCap: "4.75",
        projectedExposure: "2.5",
        expectedFee: "0.01",
        reserve: "0.01",
        expectedPrerequisiteCount: 1,
        expiresAt: step.expiresAt
      }
    });
  }
  if (kind === "DAO-PROPOSAL") {
    return parse({
      kind,
      daoId: observationPublicId(plan.steps.find(({ stepId }) => stepId === "DAO-CREATE")!),
      schemeAddress: `ELF_${"C".repeat(48)}_tDVV`,
      voteSchemeId: "3".repeat(64),
      activeTimePeriod: "3600",
      activeStartTime: "0",
      activeEndTime: "0",
      daoContract: `ELF_${"D".repeat(48)}_tDVV`,
      proposalToken: "4".repeat(64)
    });
  }
  if (kind === "DAO-VOTE") {
    return parse({
      kind,
      daoId: observationPublicId(plan.steps.find(({ stepId }) => stepId === "DAO-CREATE")!),
      votingItemId: "3".repeat(64),
      votingToken: "NYXGOV"
    });
  }
  if (kind === "NFT-SEED-PAYMENT-APPROVE" || kind === "NFT-SEED-PURCHASE") {
    const issuedQuote = {
      assetType: "NFT_COLLECTION" as const,
      providerTokenType: "NFT" as const,
      symbol: "NYXART-0",
      available: true as const,
      priceSymbol: "ELF" as const,
      price: "2",
      priceRaw: "200000000",
      quotedAt: "2026-08-14T00:00:00.000Z",
      expiresAt: step.expiresAt,
      contractSetHash: plan.contractSetHashes.AELF,
      quoteDigest: "5".repeat(64)
    };
    return parse({ kind, symbol: "NYXART-0", maxPrice: "2.5", quoteDigest: issuedQuote.quoteDigest, issuedQuote });
  }
  if (kind === "NFT-COLLECTION-APPROVE" || kind === "NFT-COLLECTION-CREATE") {
    return parse({ kind, seedSymbol: "SEED-321", maxFee: "0.1" });
  }
  if (kind === "NFT-ITEM-CREATE") return parse({ kind, symbol: "NYXART-1", maxFee: "0.1" });
  if (kind === "NFT-LIST-APPROVE" || kind === "NFT-LIST") {
    return parse({ kind, paymentAmount: "0.001", listingDurationSeconds: 3600 });
  }
  if (kind === "NFT-BUY-APPROVE" || kind === "NFT-BUY") {
    return parse({ kind, listingId: "provider-listing-18", maxPayment: "0.001" });
  }
  return parse({ kind });
}

function fixturePlan(): ReviewedFixturePlan {
  return buildReviewedFixturePlan({
    runId: "fixture-resolver-18",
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
  });
}

function observationSymbol(step: FixturePlanStep): string {
  if (!step.stepId.startsWith("NFT-")) return "NYXGOV";
  return ["NFT-ITEM-CREATE", "NFT-LIST-APPROVE", "NFT-LIST", "NFT-BUY-APPROVE", "NFT-BUY", "NFT-RETURN"]
    .includes(step.stepId) ? "NYXART-1" : "NYXART-0";
}

function observationPublicId(step: FixturePlanStep): string {
  if (step.stepId === "DAO-CREATE") return "2".repeat(64);
  if (step.stepId === "DAO-PROPOSAL") return "6".repeat(64);
  return `public-${step.stepId.toLowerCase()}`;
}

function readPath(value: FixturePrepareBody, path: string): unknown {
  return path.split(".").reduce<unknown>((current, key) => {
    if (current === null || typeof current !== "object" || Array.isArray(current)) return undefined;
    return (current as Record<string, unknown>)[key];
  }, value);
}

function expectedBindingValue(
  plan: ReviewedFixturePlan,
  ledger: PrivateFixtureLedger,
  step: FixturePlanStep,
  binding: FixturePrepareFieldBinding
): unknown {
  switch (binding.source) {
    case "PLAN_WALLET_ID":
      return plan.wallets[step.walletRole].walletId;
    case "PLAN_WALLET_ADDRESS":
      return plan.wallets[step.walletRole].address;
    case "PLAN_SELLER_ADDRESS":
      return plan.wallets.seller.address;
    case "PLAN_STEP_EXPIRY":
      return step.expiresAt;
    case "PLAN_DESCRIPTOR_HASH":
      return plan.descriptorHashes[step.domain];
    case "FRESH_FACT":
      return (freshPrepareFacts(plan, step) as unknown as Record<string, unknown>)[binding.field];
    case "PREDECESSOR_PUBLIC_FACT": {
      const predecessor = bindingPredecessor(ledger, step, binding);
      return predecessor.publicObservation?.[binding.field as "symbol" | "publicId"];
    }
    case "PREDECESSOR_PREPARE_ID":
      return bindingPredecessor(ledger, step, binding).prepareId;
  }
}

function bindingPredecessor(
  ledger: PrivateFixtureLedger,
  step: FixturePlanStep,
  binding: FixturePrepareFieldBinding
) {
  const predecessorStepId = binding.ancestorStepId ?? step.predecessorStepIds.at(-1);
  return ledger.steps.find(({ stepId }) => stepId === predecessorStepId)!;
}

function deletePath(value: Record<string, unknown>, path: string): void {
  const keys = path.split(".");
  const finalKey = keys.pop()!;
  const parent = keys.reduce<Record<string, unknown> | undefined>((current, key) => {
    const next = current?.[key];
    return next !== null && typeof next === "object" && !Array.isArray(next)
      ? next as Record<string, unknown>
      : undefined;
  }, value);
  if (parent !== undefined) delete parent[finalKey];
}
