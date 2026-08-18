import {
  FIXTURE_FT_SYMBOL_FALLBACKS,
  FIXTURE_NFT_SYMBOL_FALLBACKS,
  FixtureClosureError,
  fixtureDigest,
  fixtureFreshPrepareFields,
  fixtureResolvedRequestHash,
  fixtureWorkflowGroup,
  parseFixturePrepareBody,
  type FixtureFreshPrepareFacts,
  type FixtureNftSeedQuoteFacts,
  type FixtureOperation,
  type FixturePlanStep,
  type FixturePredecessorBinding,
  type FixturePrepareBody,
  type FixturePrepareJsonValue,
  type FixtureResolvedPrepareRequest,
  type FixtureStepId,
  type FixtureTokenBudgetFacts,
  type PrivateFixtureLedger,
  type PrivateFixtureStep,
  type ReviewedFixturePlan
} from "../domain/fixture-closure.js";

export function parseFixtureFreshPrepareFacts(
  value: unknown,
  stepId: FixtureStepId
): FixtureFreshPrepareFacts {
  const source = record(value, "fixture fresh prepare facts");
  const expectedFields = fixtureFreshPrepareFields(stepId);
  exactKeys(source, ["kind", ...expectedFields]);
  if (source.kind !== stepId) planError("Fixture fresh prepare facts kind does not match the step");
  const parsed: Record<string, FixturePrepareJsonValue> = { kind: stepId };
  for (const field of expectedFields) parsed[field] = parseFreshPrepareField(stepId, field, source[field]);
  return parseFixturePrepareBody(parsed) as FixtureFreshPrepareFacts;
}

function parseFreshPrepareField(
  stepId: FixtureStepId,
  field: string,
  value: unknown
): FixturePrepareJsonValue {
  if (["quoteId", "quoteDigest", "daoId", "voteSchemeId", "votingItemId", "proposalToken"].includes(field)) {
    return digest(value, field);
  }
  if (["schemeAddress", "daoContract"].includes(field)) return text(value, field, 160);
  if (["activeTimePeriod", "activeStartTime", "activeEndTime"].includes(field)) {
    return raw(value, field).toString();
  }
  if (field === "listingDurationSeconds") {
    if (!Number.isInteger(value) || Number(value) < 60 || Number(value) > 31_536_000) {
      planError("Fixture listing duration is invalid");
    }
    return Number(value);
  }
  if (field === "tokenBudget") {
    return parseTokenBudget(value) as unknown as FixturePrepareJsonValue;
  }
  if (field === "issuedQuote") {
    return parseNftSeedQuote(value) as unknown as FixturePrepareJsonValue;
  }
  if (field === "listingId") return identifier(value, "listing ID");
  const candidate = text(value, field, 128);
  if (field === "symbol") {
    const valid = stepId.startsWith("NFT-SEED")
      ? FIXTURE_NFT_SYMBOL_FALLBACKS.includes(candidate as (typeof FIXTURE_NFT_SYMBOL_FALLBACKS)[number])
      : FIXTURE_FT_SYMBOL_FALLBACKS.includes(candidate as (typeof FIXTURE_FT_SYMBOL_FALLBACKS)[number]) ||
        /^[A-Z][A-Z0-9]{0,15}-1$/u.test(candidate);
    if (!valid) planError("Fixture selected symbol is outside the reviewed fallback or item form");
  }
  if (field === "seedSymbol" && !/^SEED-[1-9][0-9]{0,15}$/u.test(candidate)) {
    planError("Fixture SEED symbol is invalid");
  }
  if (["maximumPayment", "maxPrice", "maxFee"].includes(field) && !isPositiveDecimal(candidate)) {
    planError("Fixture bounded payment is invalid");
  }
  if ((field === "paymentAmount" || field === "maxPayment") && candidate !== "0.001") {
    planError("Fixture NFT price must remain exactly 0.001 ELF");
  }
  if (field === "votingToken" && !FIXTURE_FT_SYMBOL_FALLBACKS.includes(
    candidate as (typeof FIXTURE_FT_SYMBOL_FALLBACKS)[number]
  )) planError("Fixture voting token is outside the reviewed fallback set");
  return candidate;
}

function parseTokenBudget(value: unknown): FixtureTokenBudgetFacts {
  const source = record(value, "fixture token budget");
  exactKeys(source, [
    "authorizationId", "approvedCap", "projectedExposure", "expectedFee", "reserve",
    "expectedPrerequisiteCount", "expiresAt"
  ]);
  if (
    !Number.isInteger(source.expectedPrerequisiteCount) || Number(source.expectedPrerequisiteCount) < 0 ||
    Number(source.expectedPrerequisiteCount) > 4
  ) planError("Fixture token budget prerequisite count is invalid");
  const result: FixtureTokenBudgetFacts = {
    authorizationId: identifier(source.authorizationId, "budget authorization ID"),
    approvedCap: positiveDecimal(source.approvedCap, "approved cap"),
    projectedExposure: positiveDecimal(source.projectedExposure, "projected exposure"),
    expectedFee: positiveDecimal(source.expectedFee, "expected fee"),
    reserve: positiveDecimal(source.reserve, "reserve"),
    expectedPrerequisiteCount: Number(source.expectedPrerequisiteCount),
    expiresAt: utc(source.expiresAt, "budget expiry")
  };
  return Object.freeze(result);
}

function parseNftSeedQuote(value: unknown): FixtureNftSeedQuoteFacts {
  const source = record(value, "fixture NFT SEED quote");
  exactKeys(source, [
    "assetType", "providerTokenType", "symbol", "available", "priceSymbol", "price", "priceRaw",
    "quotedAt", "expiresAt", "contractSetHash", "quoteDigest"
  ]);
  if (
    source.assetType !== "NFT_COLLECTION" || source.providerTokenType !== "NFT" || source.available !== true ||
    source.priceSymbol !== "ELF" || !FIXTURE_NFT_SYMBOL_FALLBACKS.includes(
      source.symbol as (typeof FIXTURE_NFT_SYMBOL_FALLBACKS)[number]
    )
  ) planError("Fixture NFT SEED quote identity is invalid");
  const result: FixtureNftSeedQuoteFacts = {
    assetType: "NFT_COLLECTION",
    providerTokenType: "NFT",
    symbol: text(source.symbol, "NFT quote symbol", 18),
    available: true,
    priceSymbol: "ELF",
    price: positiveDecimal(source.price, "NFT quote price"),
    priceRaw: raw(source.priceRaw, "NFT quote raw price").toString(),
    quotedAt: utc(source.quotedAt, "NFT quote time"),
    expiresAt: utc(source.expiresAt, "NFT quote expiry"),
    contractSetHash: digest(source.contractSetHash, "NFT quote contract set"),
    quoteDigest: digest(source.quoteDigest, "NFT quote digest")
  };
  if (Date.parse(result.expiresAt) <= Date.parse(result.quotedAt)) planError("Fixture NFT SEED quote is expired");
  return Object.freeze(result);
}

export function resolveFixturePrepareRequest(input: {
  readonly plan: ReviewedFixturePlan;
  readonly ledger: PrivateFixtureLedger;
  readonly stepId: FixtureStepId;
  readonly prepareFacts: FixtureFreshPrepareFacts;
  readonly predecessorBindings: readonly FixturePredecessorBinding[];
}): FixtureResolvedPrepareRequest {
  const step = input.plan.steps.find((entry) => entry.stepId === input.stepId);
  const privateStep = input.ledger.steps.find((entry) => entry.stepId === input.stepId);
  if (step === undefined || privateStep === undefined) stateError("Fixture prepare resolution step is missing");
  const facts = parseFixtureFreshPrepareFacts(input.prepareFacts, input.stepId);
  assertResolutionPredecessors(step, input.ledger, input.predecessorBindings);
  const body = resolveFixturePrepareBody(input.plan, input.ledger, step, facts);
  const expectedWorkflowId = resolvedWorkflowForGroup(input.ledger, step);
  const resolvedRequestHash = fixtureResolvedRequestHash(
    step,
    body,
    input.predecessorBindings,
    expectedWorkflowId
  );
  return Object.freeze({
    stepId: input.stepId,
    operation: step.operation as FixtureOperation,
    preparePath: step.preparePath,
    logicalWorkflowId: step.workflowId,
    ...(expectedWorkflowId === undefined ? {} : { expectedWorkflowId }),
    idempotencyKey: step.idempotencyKey,
    reviewedRequestDigest: step.requestDigest,
    resolvedRequestHash,
    body,
    predecessorBindings: Object.freeze(input.predecessorBindings.map((binding) => Object.freeze({ ...binding })))
  });
}

function resolveFixturePrepareBody(
  plan: ReviewedFixturePlan,
  ledger: PrivateFixtureLedger,
  step: FixturePlanStep,
  facts: FixtureFreshPrepareFacts
): FixturePrepareBody {
  const freshFacts = facts as unknown as Record<string, FixturePrepareJsonValue>;
  const base = {
    walletId: plan.wallets[step.walletRole].walletId,
    chainId: step.chainId,
    idempotencyKey: step.idempotencyKey
  } satisfies FixturePrepareBody;
  let body: FixturePrepareBody;
  switch (step.stepId as FixtureStepId) {
    case "FT-SEED-PAYMENT-APPROVE":
    case "FT-SEED-PURCHASE":
      body = {
        ...base,
        chainId: "AELF",
        symbol: freshFacts.symbol!,
        issueTo: plan.wallets[step.walletRole].address,
        quoteId: freshFacts.quoteId!,
        maximumPayment: freshFacts.maximumPayment!,
        tokenBudget: freshFacts.tokenBudget!,
        ...(step.stepId === "FT-SEED-PURCHASE"
          ? { prerequisitePrepareId: predecessorPrepareId(ledger, step, "prerequisitePrepareId") }
          : {})
      };
      break;
    case "FT-SEED-APPROVE":
    case "FT-CREATE": {
      body = {
        ...base,
        chainId: "AELF",
        purchasePrepareId: predecessorPrepareId(ledger, step, "purchasePrepareId"),
        symbol: predecessorObservationText(ledger, step, "symbol"),
        tokenName: plan.assets.governanceToken.name,
        totalSupply: plan.assets.governanceToken.atomicSupply,
        decimals: plan.assets.governanceToken.decimals,
        issuer: plan.wallets.seller.address,
        targetIssueChain: "tDVV",
        isBurnable: true,
        externalInformation: { fixture: "mission-18" },
        ...(step.stepId === "FT-CREATE"
          ? { prerequisitePrepareId: predecessorPrepareId(ledger, step, "prerequisitePrepareId") }
          : {})
      };
      break;
    }
    case "FT-ISSUE":
      body = {
        ...base,
        chainId: "tDVV",
        createPrepareId: predecessorPrepareId(ledger, step, "createPrepareId"),
        symbol: predecessorObservationText(ledger, step, "symbol"),
        amount: plan.assets.governanceToken.issueAtomicAmount,
        recipient: plan.wallets.seller.address,
        memo: "Mission 18 governance fixture"
      };
      break;
    case "DAO-CREATE":
      body = {
        ...base,
        chainId: "tDVV",
        name: "Nyx Governance Test DAO",
        description: "Disposable Gateway governance fixture",
        governanceToken: predecessorObservationText(ledger, step, "governanceToken"),
        governanceMechanism: "REFERENDUM",
        voteMechanism: "TOKEN_BALLOT",
        thresholdPolicy: {
          kind: "ONE_TOKEN_TEST",
          proposalTokenAmount: "100000000",
          voteTokenAmount: "100000000"
        },
        isTreasuryNeeded: false,
        isNetworkDao: false,
        descriptorHash: plan.descriptorHashes.DAO,
        expiresAt: step.expiresAt
      };
      break;
    case "DAO-PROPOSAL": {
      const daoId = requiredObservationText(confirmedStep(ledger, "DAO-CREATE"), "publicId");
      if (freshFacts.daoId !== daoId) stateError("Fixture DAO proposal facts drifted from confirmed DAO identity");
      body = {
        ...base,
        chainId: "tDVV",
        entrypoint: "CreateProposal",
        proposalBasicInfo: {
          daoId,
          proposalTitle: "Start Gateway Governance Test",
          proposalDescription: "Disposable metadata update",
          schemeAddress: freshFacts.schemeAddress!,
          voteSchemeId: freshFacts.voteSchemeId!,
          activeTimePeriod: freshFacts.activeTimePeriod!,
          activeStartTime: freshFacts.activeStartTime!,
          activeEndTime: freshFacts.activeEndTime!
        },
        onChainProposalType: "GOVERNANCE",
        transaction: {
          kind: "DAO_UPDATE_METADATA",
          toAddress: freshFacts.daoContract!,
          contractMethodName: "UpdateMetadata",
          params: {
            daoId,
            metadata: { logoUrl: "", description: "Gateway fixture active", socialMedia: {} }
          }
        },
        token: freshFacts.proposalToken!,
        expiry: step.expiresAt
      };
      break;
    }
    case "DAO-VOTE": {
      const daoId = requiredObservationText(confirmedStep(ledger, "DAO-CREATE"), "publicId");
      if (freshFacts.daoId !== daoId) stateError("Fixture DAO vote facts drifted from confirmed DAO identity");
      body = {
        ...base,
        chainId: "tDVV",
        daoId,
        proposalId: predecessorObservationDigest(ledger, step, "proposalId"),
        votingItemId: freshFacts.votingItemId!,
        option: "APPROVE",
        voteAmount: "100000000",
        votingToken: freshFacts.votingToken!,
        memo: "Mission 18 governance fixture vote",
        expiry: step.expiresAt
      };
      break;
    }
    case "NFT-SEED-PAYMENT-APPROVE":
    case "NFT-SEED-PURCHASE":
      body = {
        ...base,
        chainId: "AELF",
        symbol: freshFacts.symbol!,
        assetType: "NFT_COLLECTION",
        issueTo: plan.wallets.seller.address,
        maxPrice: freshFacts.maxPrice!,
        quoteDigest: freshFacts.quoteDigest!,
        issuedQuote: freshFacts.issuedQuote!,
        ...(step.stepId === "NFT-SEED-PURCHASE"
          ? { prerequisitePrepareId: predecessorPrepareId(ledger, step, "prerequisitePrepareId") }
          : {})
      };
      break;
    case "NFT-COLLECTION-APPROVE":
    case "NFT-COLLECTION-CREATE": {
      body = {
        ...base,
        chainId: "tDVV",
        issueChainId: "tDVV",
        symbol: predecessorObservationText(ledger, step, "symbol"),
        seedSymbol: freshFacts.seedSymbol!,
        purchasePrepareId: predecessorPrepareId(ledger, step, "purchasePrepareId"),
        name: "Nyx Art Test Collection",
        totalSupply: plan.assets.nft.collectionSupply,
        burnable: false,
        metadata: { fixture: "mission-18" },
        feeSymbol: "ELF",
        maxFee: freshFacts.maxFee!,
        ...(step.stepId === "NFT-COLLECTION-CREATE"
          ? { prerequisitePrepareId: predecessorPrepareId(ledger, step, "prerequisitePrepareId") }
          : {})
      };
      break;
    }
    case "NFT-ITEM-CREATE": {
      const parentSymbol = predecessorObservationText(ledger, step, "parentSymbol");
      const itemSymbol = freshFacts.symbol!;
      if (typeof itemSymbol !== "string" || itemSymbol !== `${parentSymbol.slice(0, -1)}1`) {
        stateError("Fixture NFT item symbol does not derive from the confirmed collection");
      }
      body = {
        ...base,
        parentSymbol,
        symbol: itemSymbol,
        name: "Nyx Art Test Item",
        totalSupply: plan.assets.nft.itemSupply,
        burnable: false,
        metadata: { fixture: "mission-18" },
        feeSymbol: "ELF",
        maxFee: freshFacts.maxFee!
      };
      break;
    }
    case "NFT-LIST-APPROVE":
    case "NFT-LIST":
      body = {
        ...base,
        symbol: predecessorObservationText(ledger, step, "symbol"),
        quantity: plan.assets.nft.tradeQuantity,
        paymentSymbol: plan.assets.nft.priceSymbol,
        paymentAmount: freshFacts.paymentAmount!,
        listingDurationSeconds: freshFacts.listingDurationSeconds!,
        ...(step.stepId === "NFT-LIST"
          ? { prerequisitePrepareId: predecessorPrepareId(ledger, step, "prerequisitePrepareId") }
          : {})
      };
      break;
    case "NFT-BUY-APPROVE":
    case "NFT-BUY":
      body = {
        ...base,
        symbol: predecessorObservationText(ledger, step, "symbol"),
        listingId: freshFacts.listingId!,
        quantity: plan.assets.nft.tradeQuantity,
        paymentSymbol: plan.assets.nft.priceSymbol,
        maxPayment: freshFacts.maxPayment!,
        ...(step.stepId === "NFT-BUY"
          ? { prerequisitePrepareId: predecessorPrepareId(ledger, step, "prerequisitePrepareId") }
          : {})
      };
      break;
    case "NFT-RETURN":
      body = {
        ...base,
        symbol: predecessorObservationText(ledger, step, "symbol"),
        quantity: plan.assets.nft.tradeQuantity,
        recipient: plan.wallets.seller.address
      };
      break;
    default:
      stateError("Fixture prepare resolution reached an unknown closed step");
  }
  const parsed = parseFixturePrepareBody(body);
  assertCatalogPrepareBindings(plan, ledger, step, facts, parsed);
  return parsed;
}

function assertResolutionPredecessors(
  step: FixturePlanStep,
  ledger: PrivateFixtureLedger,
  bindings: readonly FixturePredecessorBinding[]
): void {
  if (bindings.length !== step.predecessorStepIds.length) {
    stateError("Fixture prepare resolution predecessor count drifted");
  }
  for (const [index, stepId] of step.predecessorStepIds.entries()) {
    const binding = bindings[index];
    const predecessor = confirmedStep(ledger, stepId as FixtureStepId);
    if (
      binding?.stepId !== stepId || binding.effectDigest !== predecessor.publicObservation!.effectDigest ||
      binding.stateDigest !== predecessor.publicObservation!.observedStateDigest
    ) stateError("Fixture prepare resolution predecessor binding drifted");
  }
}

function confirmedStep(ledger: PrivateFixtureLedger, stepId: FixtureStepId): PrivateFixtureStep {
  const step = ledger.steps.find((entry) => entry.stepId === stepId);
  if (
    step === undefined || step.state !== "CONFIRMED" || step.publicObservation === undefined ||
    step.prepareId === undefined
  ) stateError("Fixture prepare resolution requires a confirmed predecessor");
  return step;
}

function predecessorPrepareId(
  ledger: PrivateFixtureLedger,
  step: FixturePlanStep,
  target: string
): string {
  const binding = predecessorBinding(step, target, "PREDECESSOR_PREPARE_ID");
  if (binding.field !== "prepareId") stateError("Fixture predecessor prepare binding field is invalid");
  return confirmedStep(ledger, binding.stepId).prepareId!;
}

function predecessorObservationText(
  ledger: PrivateFixtureLedger,
  step: FixturePlanStep,
  target: string
): string {
  const binding = predecessorBinding(step, target, "PREDECESSOR_PUBLIC_FACT");
  if (binding.field !== "symbol" && binding.field !== "publicId") {
    stateError("Fixture predecessor public binding field is invalid");
  }
  return requiredObservationText(confirmedStep(ledger, binding.stepId), binding.field);
}

function predecessorObservationDigest(
  ledger: PrivateFixtureLedger,
  step: FixturePlanStep,
  target: string
): string {
  const binding = predecessorBinding(step, target, "PREDECESSOR_PUBLIC_FACT");
  if (binding.field !== "publicId") stateError("Fixture predecessor digest binding field is invalid");
  return requiredObservationDigest(confirmedStep(ledger, binding.stepId), binding.field);
}

function predecessorBinding(
  step: FixturePlanStep,
  target: string,
  source: "PREDECESSOR_PUBLIC_FACT" | "PREDECESSOR_PREPARE_ID"
): { readonly stepId: FixtureStepId; readonly field: string } {
  const binding = step.prepareSpec.bindings.find((candidate) => candidate.target === target);
  if (binding === undefined || binding.source !== source) {
    stateError("Fixture prepare resolver is missing its catalog predecessor binding");
  }
  const stepId = binding.ancestorStepId ?? step.predecessorStepIds.at(-1);
  if (stepId === undefined) stateError("Fixture catalog predecessor binding has no source step");
  return { stepId: stepId as FixtureStepId, field: binding.field };
}

function requiredObservationText(
  step: PrivateFixtureStep,
  field: "symbol" | "publicId"
): string {
  const value = step.publicObservation?.[field];
  if (value === undefined) stateError(`Fixture confirmed predecessor is missing ${field}`);
  return value;
}

function requiredObservationDigest(
  step: PrivateFixtureStep,
  field: "publicId"
): string {
  const value = requiredObservationText(step, field);
  if (!/^[0-9a-f]{64}$/iu.test(value)) {
    stateError(`Fixture confirmed predecessor ${field} is not a canonical digest`);
  }
  return value.toLowerCase();
}

function assertCatalogPrepareBindings(
  plan: ReviewedFixturePlan,
  ledger: PrivateFixtureLedger,
  step: FixturePlanStep,
  facts: FixtureFreshPrepareFacts,
  body: FixturePrepareBody
): void {
  for (const binding of step.prepareSpec.bindings) {
    const actual = readPrepareBodyPath(body, binding.target);
    let expected: unknown;
    switch (binding.source) {
      case "PLAN_WALLET_ID":
        expected = plan.wallets[step.walletRole].walletId;
        break;
      case "PLAN_WALLET_ADDRESS":
        expected = plan.wallets[step.walletRole].address;
        break;
      case "PLAN_SELLER_ADDRESS":
        expected = plan.wallets.seller.address;
        break;
      case "PLAN_STEP_EXPIRY":
        expected = step.expiresAt;
        break;
      case "PLAN_DESCRIPTOR_HASH":
        expected = plan.descriptorHashes[step.domain];
        break;
      case "FRESH_FACT":
        expected = (facts as unknown as Record<string, FixturePrepareJsonValue>)[binding.field];
        break;
      case "PREDECESSOR_PUBLIC_FACT":
        expected = predecessorObservationText(ledger, step, binding.target);
        break;
      case "PREDECESSOR_PREPARE_ID":
        expected = predecessorPrepareId(ledger, step, binding.target);
        break;
    }
    if (actual === undefined || expected === undefined || fixtureDigest(actual) !== fixtureDigest(expected)) {
      stateError(`Fixture prepare body drifted from catalog source ${step.stepId}.${binding.target}`);
    }
  }
}

function readPrepareBodyPath(body: FixturePrepareBody, path: string): FixturePrepareJsonValue | undefined {
  return path.split(".").reduce<FixturePrepareJsonValue | undefined>((current, key) => {
    if (current === null || typeof current !== "object" || Array.isArray(current)) return undefined;
    return (current as { readonly [key: string]: FixturePrepareJsonValue })[key];
  }, body);
}

function resolvedWorkflowForGroup(
  ledger: PrivateFixtureLedger,
  step: FixturePlanStep
): string | undefined {
  const group = fixtureWorkflowGroup(step.stepId as FixtureStepId);
  const stepIndex = ledger.steps.findIndex((entry) => entry.stepId === step.stepId);
  const workflows = new Set(ledger.steps.slice(0, stepIndex)
    .filter((entry) => fixtureWorkflowGroup(entry.stepId as FixtureStepId) === group)
    .flatMap((entry) => entry.resolvedWorkflowId === undefined ? [] : [entry.resolvedWorkflowId]));
  if (workflows.size > 1) stateError("Fixture resolved workflow continuity drifted");
  return workflows.values().next().value as string | undefined;
}

function stateError(message: string): never {
  throw new FixtureClosureError("FIXTURE_STATE_INVALID", message);
}

function record(value: unknown, label: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    planError(`${label} must be an object`);
  }
  return value as Record<string, unknown>;
}

function exactKeys(value: Record<string, unknown>, required: readonly string[]): void {
  const allowed = new Set(required);
  if (required.some((key) => !Object.hasOwn(value, key)) || Object.keys(value).some((key) => !allowed.has(key))) {
    planError("Fixture object contains missing or unknown fields");
  }
}

function text(value: unknown, label: string, maximum = 128): string {
  if (
    typeof value !== "string" || value.length === 0 || value.length > maximum ||
    /[\u0000-\u001f\u007f]/u.test(value)
  ) {
    planError(`Fixture ${label} is invalid`);
  }
  return value;
}

function identifier(value: unknown, label: string): string {
  const result = text(value, label);
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{2,127}$/u.test(result)) planError(`Fixture ${label} is invalid`);
  return result;
}

function digest(value: unknown, label: string): string {
  if (typeof value !== "string" || !/^[0-9a-f]{64}$/u.test(value)) planError(`Fixture ${label} is invalid`);
  return value;
}

function utc(value: unknown, label: string): string {
  const result = text(value, label, 32);
  const parsed = new Date(result);
  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[.]\d{3}Z$/u.test(result) ||
    !Number.isFinite(parsed.getTime()) || parsed.toISOString() !== result
  ) {
    planError(`Fixture ${label} is invalid`);
  }
  return result;
}

function raw(value: unknown, label: string): bigint {
  if (typeof value !== "string" || !/^(0|[1-9][0-9]*)$/u.test(value)) {
    planError(`Fixture ${label} must be a canonical raw integer string`);
  }
  const parsed = BigInt(value);
  if (parsed > 9_223_372_036_854_775_807n) planError(`Fixture ${label} exceeds int64`);
  return parsed;
}

function positiveDecimal(value: unknown, label: string): string {
  const candidate = text(value, label, 80);
  if (!isPositiveDecimal(candidate)) planError(`Fixture ${label} is invalid`);
  return candidate;
}

function isPositiveDecimal(value: string): boolean {
  return /^(?=.*[1-9])(?:0|[1-9][0-9]*)(?:[.][0-9]*[1-9])?$/u.test(value);
}

function planError(message: string): never {
  throw new FixtureClosureError("FIXTURE_PLAN_INVALID", message);
}
