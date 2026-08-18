import { createHash } from "node:crypto";

export const FIXTURE_AELF_CAP_RAW = "475000000";
export const FIXTURE_TDVV_CAP_RAW = "25000000";
export const FIXTURE_FT_SYMBOL_FALLBACKS = ["NYXGOV", "NYXGOVA", "NYXGOVB"] as const;
export const FIXTURE_NFT_SYMBOL_FALLBACKS = ["NYXART-0", "NYXARTA-0"] as const;
export const FIXTURE_STEP_STATES = [
  "PLANNED",
  "READINESS",
  "PREPARED",
  "APPROVED",
  "SENT",
  "RECONCILING",
  "CONFIRMED",
  "FAILED",
  "QUARANTINED",
  "STOPPED"
] as const;
export type FixtureStepState = (typeof FIXTURE_STEP_STATES)[number];
export type FixtureChainId = "AELF" | "tDVV";
export type FixtureDomain = "TOKEN" | "DAO" | "NFT";
export type FixtureWalletRole = "seller" | "buyer";

export interface FixtureStepDescriptor {
  readonly stepId: string;
  readonly operation: string;
  readonly expectedEffectKind: string;
  readonly chainId: FixtureChainId;
  readonly domain: FixtureDomain;
  readonly walletRole: FixtureWalletRole;
  readonly predecessorStepIds: readonly string[];
  readonly preparePath: string;
  readonly sendPath: string;
}

export type FixturePrepareBindingSource =
  | "PLAN_WALLET_ID"
  | "PLAN_WALLET_ADDRESS"
  | "PLAN_SELLER_ADDRESS"
  | "PLAN_STEP_EXPIRY"
  | "PLAN_DESCRIPTOR_HASH"
  | "FRESH_FACT"
  | "PREDECESSOR_PUBLIC_FACT"
  | "PREDECESSOR_PREPARE_ID";

export interface FixturePrepareFieldBinding {
  readonly target: string;
  readonly source: FixturePrepareBindingSource;
  readonly field: string;
  readonly ancestorStepId?: string;
}

interface FixtureStepDefinition extends FixtureStepDescriptor {
  readonly workflowGroup: string;
  readonly prepareBindings: readonly FixturePrepareFieldBinding[];
  readonly freshFields: readonly string[];
}

const planWallet = (target = "walletId"): FixturePrepareFieldBinding =>
  Object.freeze({ target, source: "PLAN_WALLET_ID", field: "walletId" });
const planAddress = (target: string): FixturePrepareFieldBinding =>
  Object.freeze({ target, source: "PLAN_WALLET_ADDRESS", field: "address" });
const sellerAddress = (target: string): FixturePrepareFieldBinding =>
  Object.freeze({ target, source: "PLAN_SELLER_ADDRESS", field: "address" });
const expiry = (target: string): FixturePrepareFieldBinding =>
  Object.freeze({ target, source: "PLAN_STEP_EXPIRY", field: "expiresAt" });
const descriptor = (target: string): FixturePrepareFieldBinding =>
  Object.freeze({ target, source: "PLAN_DESCRIPTOR_HASH", field: "descriptorHash" });
const fresh = (target: string, field = target): FixturePrepareFieldBinding =>
  Object.freeze({ target, source: "FRESH_FACT", field });
const predecessorPublic = (
  target: string,
  field: string,
  ancestorStepId?: string
): FixturePrepareFieldBinding =>
  Object.freeze({
    target,
    source: "PREDECESSOR_PUBLIC_FACT",
    field,
    ...(ancestorStepId === undefined ? {} : { ancestorStepId })
  });
const predecessorPrepare = (target: string, ancestorStepId?: string): FixturePrepareFieldBinding =>
  Object.freeze({
    target,
    source: "PREDECESSOR_PREPARE_ID",
    field: "prepareId",
    ...(ancestorStepId === undefined ? {} : { ancestorStepId })
  });

export const FIXTURE_STEP_DEFINITIONS = Object.freeze([
  defineFixtureStep(
    "FT-SEED-PAYMENT-APPROVE", "TOKEN_SEED_PAYMENT_APPROVE", "AELF", "TOKEN", "seller", [],
    "/tokens/seeds/purchase", "ft-lifecycle",
    [planWallet(), fresh("symbol"), planAddress("issueTo"), fresh("quoteId"), fresh("maximumPayment"), fresh("tokenBudget")]
  ),
  defineFixtureStep(
    "FT-SEED-PURCHASE", "TOKEN_SEED_PURCHASE", "AELF", "TOKEN", "seller", ["FT-SEED-PAYMENT-APPROVE"],
    "/tokens/seeds/purchase", "ft-lifecycle",
    [
      planWallet(), fresh("symbol"), planAddress("issueTo"), fresh("quoteId"), fresh("maximumPayment"),
      fresh("tokenBudget"), predecessorPrepare("prerequisitePrepareId")
    ]
  ),
  defineFixtureStep(
    "FT-SEED-APPROVE", "TOKEN_SEED_APPROVE", "AELF", "TOKEN", "seller", ["FT-SEED-PURCHASE"],
    "/tokens/create", "ft-lifecycle",
    [planWallet(), predecessorPrepare("purchasePrepareId"), predecessorPublic("symbol", "symbol")]
  ),
  defineFixtureStep(
    "FT-CREATE", "TOKEN_CREATE", "AELF", "TOKEN", "seller", ["FT-SEED-APPROVE"],
    "/tokens/create", "ft-lifecycle",
    [
      planWallet(), predecessorPrepare("prerequisitePrepareId"),
      predecessorPrepare("purchasePrepareId", "FT-SEED-PURCHASE"),
      predecessorPublic("symbol", "symbol", "FT-SEED-PURCHASE")
    ]
  ),
  defineFixtureStep(
    "FT-ISSUE", "TOKEN_ISSUE", "tDVV", "TOKEN", "seller", ["FT-CREATE"],
    "/tokens/issues", "ft-lifecycle",
    [planWallet(), predecessorPrepare("createPrepareId"), predecessorPublic("symbol", "symbol"), planAddress("recipient")]
  ),
  defineFixtureStep(
    "DAO-CREATE", "DAO_CREATE", "tDVV", "DAO", "seller", ["FT-ISSUE"],
    "/dao/organizations", "dao-create",
    [planWallet(), predecessorPublic("governanceToken", "symbol"), descriptor("descriptorHash"), expiry("expiresAt")]
  ),
  defineFixtureStep(
    "DAO-PROPOSAL", "DAO_PROPOSAL_CREATE", "tDVV", "DAO", "seller", ["DAO-CREATE"],
    "/dao/proposals", "dao-proposal",
    [
      planWallet(), fresh("proposalBasicInfo.daoId", "daoId"),
      fresh("proposalBasicInfo.schemeAddress", "schemeAddress"),
      fresh("proposalBasicInfo.voteSchemeId", "voteSchemeId"),
      fresh("proposalBasicInfo.activeTimePeriod", "activeTimePeriod"),
      fresh("proposalBasicInfo.activeStartTime", "activeStartTime"),
      fresh("proposalBasicInfo.activeEndTime", "activeEndTime"), expiry("expiry"),
      fresh("transaction.toAddress", "daoContract"), fresh("transaction.params.daoId", "daoId"),
      fresh("token", "proposalToken")
    ]
  ),
  defineFixtureStep(
    "DAO-VOTE", "DAO_VOTE", "tDVV", "DAO", "seller", ["DAO-PROPOSAL"],
    "/dao/votes", "dao-vote",
    [
      planWallet(), predecessorPublic("proposalId", "publicId"), fresh("daoId"),
      fresh("votingItemId"), fresh("votingToken"), expiry("expiry")
    ]
  ),
  defineFixtureStep(
    "NFT-SEED-PAYMENT-APPROVE", "NFT_SEED_PAYMENT_APPROVE", "AELF", "NFT", "seller", ["DAO-VOTE"],
    "/nfts/collections/seeds/purchase", "nft-collection",
    [
      planWallet(), fresh("symbol"), planAddress("issueTo"), fresh("maxPrice"),
      fresh("quoteDigest"), fresh("issuedQuote")
    ]
  ),
  defineFixtureStep(
    "NFT-SEED-PURCHASE", "TOKEN_SEED_PURCHASE", "AELF", "NFT", "seller", ["NFT-SEED-PAYMENT-APPROVE"],
    "/nfts/collections/seeds/purchase", "nft-collection",
    [
      planWallet(), fresh("symbol"), planAddress("issueTo"), fresh("maxPrice"),
      fresh("quoteDigest"), fresh("issuedQuote"), predecessorPrepare("prerequisitePrepareId")
    ]
  ),
  defineFixtureStep(
    "NFT-COLLECTION-APPROVE", "NFT_COLLECTION_CREATE_APPROVE", "tDVV", "NFT", "seller", ["NFT-SEED-PURCHASE"],
    "/nfts/collections", "nft-collection",
    [
      planWallet(), predecessorPublic("symbol", "symbol", "NFT-SEED-PURCHASE"), fresh("seedSymbol"),
      predecessorPrepare("purchasePrepareId"), fresh("maxFee")
    ]
  ),
  defineFixtureStep(
    "NFT-COLLECTION-CREATE", "NFT_COLLECTION_CREATE", "tDVV", "NFT", "seller", ["NFT-COLLECTION-APPROVE"],
    "/nfts/collections", "nft-collection",
    [
      planWallet(), predecessorPublic("symbol", "symbol", "NFT-SEED-PURCHASE"), fresh("seedSymbol"),
      predecessorPrepare("purchasePrepareId", "NFT-SEED-PURCHASE"), predecessorPrepare("prerequisitePrepareId"),
      fresh("maxFee")
    ]
  ),
  defineFixtureStep(
    "NFT-ITEM-CREATE", "NFT_ITEM_CREATE", "tDVV", "NFT", "seller", ["NFT-COLLECTION-CREATE"],
    "/nfts/items", "nft-item",
    [planWallet(), predecessorPublic("parentSymbol", "symbol"), fresh("symbol"), fresh("maxFee")]
  ),
  defineFixtureStep(
    "NFT-LIST-APPROVE", "NFT_LIST_APPROVE", "tDVV", "NFT", "seller", ["NFT-ITEM-CREATE"],
    "/nfts/listings", "nft-listing",
    [planWallet(), predecessorPublic("symbol", "symbol"), fresh("paymentAmount"), fresh("listingDurationSeconds")]
  ),
  defineFixtureStep(
    "NFT-LIST", "NFT_LIST", "tDVV", "NFT", "seller", ["NFT-LIST-APPROVE"],
    "/nfts/listings", "nft-listing",
    [
      planWallet(), predecessorPublic("symbol", "symbol", "NFT-ITEM-CREATE"), fresh("paymentAmount"),
      fresh("listingDurationSeconds"), predecessorPrepare("prerequisitePrepareId")
    ]
  ),
  defineFixtureStep(
    "NFT-BUY-APPROVE", "NFT_BUY_APPROVE", "tDVV", "NFT", "buyer", ["NFT-LIST"],
    "/nfts/purchases", "nft-purchase",
    [
      planWallet(), predecessorPublic("symbol", "symbol", "NFT-ITEM-CREATE"),
      fresh("listingId"), fresh("maxPayment")
    ]
  ),
  defineFixtureStep(
    "NFT-BUY", "NFT_BUY", "tDVV", "NFT", "buyer", ["NFT-BUY-APPROVE"],
    "/nfts/purchases", "nft-purchase",
    [
      planWallet(), predecessorPublic("symbol", "symbol", "NFT-ITEM-CREATE"),
      fresh("listingId"), fresh("maxPayment"),
      predecessorPrepare("prerequisitePrepareId")
    ]
  ),
  defineFixtureStep(
    "NFT-RETURN", "NFT_TRANSFER", "tDVV", "NFT", "buyer", ["NFT-BUY"],
    "/nfts/transfers", "nft-return",
    [planWallet(), predecessorPublic("symbol", "symbol"), sellerAddress("recipient")]
  )
] satisfies readonly FixtureStepDefinition[]);

export type FixtureStepId = (typeof FIXTURE_STEP_DEFINITIONS)[number]["stepId"];
export type FixtureOperation = (typeof FIXTURE_STEP_DEFINITIONS)[number]["operation"];

export const FIXTURE_STEP_CATALOG = Object.freeze(FIXTURE_STEP_DEFINITIONS.map((definition) => Object.freeze({
  stepId: definition.stepId,
  operation: definition.operation,
  expectedEffectKind: definition.expectedEffectKind,
  chainId: definition.chainId,
  domain: definition.domain,
  walletRole: definition.walletRole,
  predecessorStepIds: definition.predecessorStepIds,
  preparePath: definition.preparePath,
  sendPath: definition.sendPath
})));

const fixtureStepDefinitionsById = new Map(
  FIXTURE_STEP_DEFINITIONS.map((definition) => [definition.stepId, definition] as const)
);

type FixturePrepareSpecFor<Kind extends FixtureStepId> = {
  readonly schemaVersion: 1;
  readonly kind: Kind;
  readonly bindings: readonly FixturePrepareFieldBinding[];
};

export type FixturePrepareSpec = {
  readonly [Kind in FixtureStepId]: FixturePrepareSpecFor<Kind>;
}[FixtureStepId];

export function createFixturePrepareSpec<Kind extends FixtureStepId>(
  stepId: Kind
): FixturePrepareSpecFor<Kind> {
  const bindings = fixtureStepDefinition(stepId).prepareBindings;
  return Object.freeze({
    schemaVersion: 1,
    kind: stepId,
    bindings: Object.freeze(bindings.map((binding) => Object.freeze({ ...binding })))
  });
}

export function fixtureWorkflowGroup(stepId: FixtureStepId): string {
  return fixtureStepDefinition(stepId).workflowGroup;
}

export function fixtureFreshPrepareFields(stepId: FixtureStepId): readonly string[] {
  return fixtureStepDefinition(stepId).freshFields;
}

function fixtureStepDefinition(stepId: FixtureStepId): FixtureStepDefinition {
  const definition = fixtureStepDefinitionsById.get(stepId);
  if (definition === undefined) planError("Fixture step is outside the closed catalog");
  return definition;
}

function defineFixtureStep<const StepId extends string, const Operation extends string>(
  stepId: StepId,
  operation: Operation,
  chainId: FixtureChainId,
  domain: FixtureDomain,
  walletRole: FixtureWalletRole,
  predecessorStepIds: readonly string[],
  routeRoot: string,
  workflowGroup: string,
  prepareBindings: readonly FixturePrepareFieldBinding[]
): FixtureStepDefinition & {
  readonly stepId: StepId;
  readonly operation: Operation;
  readonly expectedEffectKind: Operation;
} {
  return Object.freeze({
    stepId,
    operation,
    expectedEffectKind: operation,
    chainId,
    domain,
    walletRole,
    predecessorStepIds: Object.freeze([...predecessorStepIds]),
    preparePath: `${routeRoot}/prepare`,
    sendPath: `${routeRoot}/send`,
    workflowGroup,
    prepareBindings: Object.freeze([...prepareBindings]),
    freshFields: Object.freeze([...new Set(prepareBindings
      .filter(({ source }) => source === "FRESH_FACT")
      .map(({ field }) => field))])
  });
}
export interface FixtureWalletPlan {
  readonly walletId: string;
  readonly ownerNyxUserId: string;
  readonly address: string;
}

export interface FixturePlanStep extends FixtureStepDescriptor {
  readonly stepId: FixtureStepId;
  readonly operation: FixtureOperation;
  readonly expectedEffectKind: FixtureOperation;
  readonly workflowId: string;
  readonly idempotencyKey: string;
  readonly requestDigest: string;
  readonly prepareSpec: FixturePrepareSpec;
  readonly expiresAt: string;
}

export interface ReviewedFixturePlan {
  readonly schemaVersion: 2;
  readonly runId: string;
  readonly revision: string;
  readonly approvalProvider: "LOCAL";
  readonly mobileDeliveryCount: 0;
  readonly wallets: Readonly<Record<FixtureWalletRole, FixtureWalletPlan>>;
  readonly symbolFallbacks: {
    readonly ft: typeof FIXTURE_FT_SYMBOL_FALLBACKS;
    readonly nftCollection: typeof FIXTURE_NFT_SYMBOL_FALLBACKS;
  };
  readonly assets: {
    readonly governanceToken: {
      readonly name: "Nyx Governance Test Token";
      readonly decimals: 8;
      readonly displaySupply: "1000000000";
      readonly atomicSupply: "100000000000000000";
      readonly issueDisplayAmount: "1000";
      readonly issueAtomicAmount: "100000000000";
    };
    readonly nft: {
      readonly collectionSupply: "1";
      readonly itemSupply: "10000";
      readonly tradeQuantity: "1";
      readonly decimals: 0;
      readonly priceSymbol: "ELF";
      readonly priceRaw: "100000";
    };
  };
  readonly caps: Readonly<Record<FixtureChainId, string>>;
  readonly contractSetHashes: Readonly<Record<FixtureChainId, string>>;
  readonly descriptorHashes: Readonly<Record<FixtureDomain, string>>;
  readonly steps: readonly FixturePlanStep[];
}

export class FixtureClosureError extends Error {
  constructor(
    readonly code:
      | "FIXTURE_PLAN_INVALID"
      | "FIXTURE_LEDGER_INVALID"
      | "FIXTURE_SCHEMA_UPGRADE_REQUIRED"
      | "FIXTURE_CAP_EXCEEDED"
      | "FIXTURE_STATE_INVALID"
      | "FIXTURE_PUBLIC_BOUNDARY_INVALID",
    message: string,
    readonly traceId = "fixture-closure"
  ) {
    super(message);
    this.name = "FixtureClosureError";
  }
}

export function parseReviewedFixturePlan(value: unknown): ReviewedFixturePlan {
  const root = record(value, "fixture plan");
  exactKeys(root, [
    "schemaVersion", "runId", "revision", "approvalProvider", "mobileDeliveryCount",
    "wallets", "symbolFallbacks", "assets", "caps", "contractSetHashes",
    "descriptorHashes", "steps"
  ]);
  if (root.schemaVersion !== 2) {
    upgradeError("Fixture plan version requires an explicit schema 2 rebuild; automatic migration is forbidden");
  }
  if (root.approvalProvider !== "LOCAL" || root.mobileDeliveryCount !== 0) {
    planError("Fixture plan requires LOCAL approval and zero Mobile delivery");
  }
  const runId = identifier(root.runId, "run ID");
  const revision = text(root.revision, "revision", 40);
  if (!/^[0-9a-f]{7,40}$/u.test(revision)) planError("Fixture plan revision is invalid");
  const wallets = parseWallets(root.wallets);
  if (
    wallets.seller.address === wallets.buyer.address ||
    wallets.seller.walletId === wallets.buyer.walletId ||
    wallets.seller.ownerNyxUserId !== wallets.buyer.ownerNyxUserId
  ) {
    planError("Fixture seller and buyer must be distinct wallets under the same owner");
  }
  const symbolFallbacks = parseFallbacks(root.symbolFallbacks);
  const assets = parseAssets(root.assets);
  const caps = parseExactMap(root.caps, ["AELF", "tDVV"] as const, "caps");
  if (caps.AELF !== FIXTURE_AELF_CAP_RAW || caps.tDVV !== FIXTURE_TDVV_CAP_RAW) {
    planError("Fixture plan caps must match the independent hard caps");
  }
  const contractSetHashes = parseDigestMap(
    root.contractSetHashes,
    ["AELF", "tDVV"] as const,
    "contract set hashes"
  );
  const descriptorHashes = parseDigestMap(
    root.descriptorHashes,
    ["TOKEN", "DAO", "NFT"] as const,
    "descriptor hashes"
  );
  if (!Array.isArray(root.steps) || root.steps.length !== FIXTURE_STEP_CATALOG.length) {
    planError("Fixture plan must contain the closed step catalog");
  }
  const steps = root.steps.map((candidate, index) => parsePlanStep(candidate, index));
  assertWorkflowGroups(steps);
  if (new Set(steps.map(({ idempotencyKey }) => idempotencyKey)).size !== steps.length) {
    planError("Fixture idempotency keys must be unique");
  }
  const plan: ReviewedFixturePlan = Object.freeze({
    schemaVersion: 2,
    runId,
    revision,
    approvalProvider: "LOCAL",
    mobileDeliveryCount: 0,
    wallets,
    symbolFallbacks,
    assets,
    caps,
    contractSetHashes,
    descriptorHashes,
    steps: Object.freeze(steps)
  });
  for (const entry of plan.steps) {
    if (entry.requestDigest !== fixtureReviewedRequestDigest(plan, entry)) {
      planError("Fixture request digest does not bind the reviewed prepare specification");
    }
  }
  return plan;
}

function assertWorkflowGroups(steps: readonly FixturePlanStep[]): void {
  const workflowByGroup = new Map<string, string>();
  const groupByWorkflow = new Map<string, string>();
  for (const step of steps) {
    const group = fixtureWorkflowGroup(step.stepId as FixtureStepId);
    const existingWorkflow = workflowByGroup.get(group);
    if (existingWorkflow !== undefined && existingWorkflow !== step.workflowId) {
      planError("Fixture workflow group continuity is invalid");
    }
    const existingGroup = groupByWorkflow.get(step.workflowId);
    if (existingGroup !== undefined && existingGroup !== group) {
      planError("Fixture logical workflow IDs must not cross workflow groups");
    }
    workflowByGroup.set(group, step.workflowId);
    groupByWorkflow.set(step.workflowId, group);
  }
}

export function fixtureReviewedRequestDigest(
  plan: Pick<ReviewedFixturePlan,
    "schemaVersion" | "runId" | "revision" | "wallets" | "assets" |
    "contractSetHashes" | "descriptorHashes">,
  step: Omit<FixturePlanStep, "requestDigest">
): string {
  const { requestDigest: _ignoredRequestDigest, ...reviewedStep } = step as FixturePlanStep;
  return fixtureDigest({
    schemaVersion: 2,
    runId: plan.runId,
    revision: plan.revision,
    step: reviewedStep,
    wallet: plan.wallets[step.walletRole],
    assets: plan.assets,
    contractSetHash: plan.contractSetHashes[step.chainId],
    descriptorHash: plan.descriptorHashes[step.domain]
  });
}

function parseWallets(value: unknown): ReviewedFixturePlan["wallets"] {
  const wallets = record(value, "wallets");
  exactKeys(wallets, ["seller", "buyer"]);
  return Object.freeze({
    seller: parseWallet(wallets.seller, "seller"),
    buyer: parseWallet(wallets.buyer, "buyer")
  });
}

function parseWallet(value: unknown, role: FixtureWalletRole): FixtureWalletPlan {
  const wallet = record(value, `${role} wallet`);
  exactKeys(wallet, ["walletId", "ownerNyxUserId", "address"]);
  const address = text(wallet.address, `${role} address`, 60);
  if (!/^[1-9A-HJ-NP-Za-km-z]{40,60}$/u.test(address)) {
    planError(`Fixture ${role} address is invalid`);
  }
  return Object.freeze({
    walletId: identifier(wallet.walletId, `${role} wallet ID`),
    ownerNyxUserId: identifier(wallet.ownerNyxUserId, `${role} owner`),
    address
  });
}

function parseFallbacks(value: unknown): ReviewedFixturePlan["symbolFallbacks"] {
  const fallbacks = record(value, "symbol fallbacks");
  exactKeys(fallbacks, ["ft", "nftCollection"]);
  if (!sameStringArray(fallbacks.ft, FIXTURE_FT_SYMBOL_FALLBACKS)) {
    planError("FT symbol fallback set or order is invalid");
  }
  if (!sameStringArray(fallbacks.nftCollection, FIXTURE_NFT_SYMBOL_FALLBACKS)) {
    planError("NFT collection symbol fallback set or order is invalid");
  }
  return Object.freeze({
    ft: FIXTURE_FT_SYMBOL_FALLBACKS,
    nftCollection: FIXTURE_NFT_SYMBOL_FALLBACKS
  });
}

function parseAssets(value: unknown): ReviewedFixturePlan["assets"] {
  const assets = record(value, "assets");
  exactKeys(assets, ["governanceToken", "nft"]);
  const token = record(assets.governanceToken, "governance token");
  exactKeys(token, [
    "name", "decimals", "displaySupply", "atomicSupply", "issueDisplayAmount",
    "issueAtomicAmount"
  ]);
  if (
    token.name !== "Nyx Governance Test Token" || token.decimals !== 8 ||
    token.displaySupply !== "1000000000" || token.atomicSupply !== "100000000000000000" ||
    token.issueDisplayAmount !== "1000" || token.issueAtomicAmount !== "100000000000"
  ) {
    planError("Governance Token constants are invalid");
  }
  const nft = record(assets.nft, "NFT asset");
  exactKeys(nft, ["collectionSupply", "itemSupply", "tradeQuantity", "decimals", "priceSymbol", "priceRaw"]);
  if (
    nft.collectionSupply !== "1" || nft.itemSupply !== "10000" || nft.tradeQuantity !== "1" || nft.decimals !== 0 ||
    nft.priceSymbol !== "ELF" || nft.priceRaw !== "100000"
  ) {
    planError("NFT constants are invalid");
  }
  return Object.freeze({
    governanceToken: Object.freeze({
      name: "Nyx Governance Test Token",
      decimals: 8,
      displaySupply: "1000000000",
      atomicSupply: "100000000000000000",
      issueDisplayAmount: "1000",
      issueAtomicAmount: "100000000000"
    }),
    nft: Object.freeze({
      collectionSupply: "1",
      itemSupply: "10000",
      tradeQuantity: "1",
      decimals: 0,
      priceSymbol: "ELF",
      priceRaw: "100000"
    })
  });
}

function parsePlanStep(value: unknown, index: number): FixturePlanStep {
  const expected = FIXTURE_STEP_CATALOG[index];
  if (expected === undefined) planError("Fixture step exceeds the closed catalog");
  const candidate = record(value, "fixture step");
  exactKeys(candidate, [
    "stepId", "operation", "expectedEffectKind", "chainId", "domain", "walletRole", "predecessorStepIds",
    "preparePath", "sendPath", "workflowId", "idempotencyKey", "requestDigest", "prepareSpec", "expiresAt"
  ]);
  if (
    candidate.stepId !== expected.stepId || candidate.operation !== expected.operation ||
    candidate.expectedEffectKind !== expected.expectedEffectKind ||
    candidate.chainId !== expected.chainId || candidate.domain !== expected.domain ||
    candidate.walletRole !== expected.walletRole || candidate.preparePath !== expected.preparePath ||
    candidate.sendPath !== expected.sendPath ||
    !sameStringArray(candidate.predecessorStepIds, expected.predecessorStepIds)
  ) {
    planError("Fixture step drifted from the closed catalog order");
  }
  const requestDigest = digest(candidate.requestDigest, "request digest");
  const prepareSpec = parseFixturePrepareSpec(candidate.prepareSpec, expected.stepId);
  const expiresAt = utc(candidate.expiresAt, "step expiry");
  return Object.freeze({
    ...expected,
    workflowId: identifier(candidate.workflowId, "workflow ID"),
    idempotencyKey: identifier(candidate.idempotencyKey, "idempotency key"),
    requestDigest,
    prepareSpec,
    expiresAt
  });
}

function parseFixturePrepareSpec(value: unknown, stepId: FixtureStepId): FixturePrepareSpec {
  const expected = createFixturePrepareSpec(stepId);
  if (fixtureDigest(value) !== fixtureDigest(expected)) {
    planError("Fixture prepare spec drifted from the closed step binding catalog");
  }
  return expected;
}

export interface FixtureTokenBudgetFacts {
  readonly authorizationId: string;
  readonly approvedCap: string;
  readonly projectedExposure: string;
  readonly expectedFee: string;
  readonly reserve: string;
  readonly expectedPrerequisiteCount: number;
  readonly expiresAt: string;
}

export interface FixtureNftSeedQuoteFacts {
  readonly assetType: "NFT_COLLECTION";
  readonly providerTokenType: "NFT";
  readonly symbol: string;
  readonly available: true;
  readonly priceSymbol: "ELF";
  readonly price: string;
  readonly priceRaw: string;
  readonly quotedAt: string;
  readonly expiresAt: string;
  readonly contractSetHash: string;
  readonly quoteDigest: string;
}

interface FixtureFreshPrepareFactsByStep {
  readonly "FT-SEED-PAYMENT-APPROVE": {
    readonly symbol: string;
    readonly quoteId: string;
    readonly maximumPayment: string;
    readonly tokenBudget: FixtureTokenBudgetFacts;
  };
  readonly "FT-SEED-PURCHASE": FixtureFreshPrepareFactsByStep["FT-SEED-PAYMENT-APPROVE"];
  readonly "FT-SEED-APPROVE": Record<never, never>;
  readonly "FT-CREATE": Record<never, never>;
  readonly "FT-ISSUE": Record<never, never>;
  readonly "DAO-CREATE": Record<never, never>;
  readonly "DAO-PROPOSAL": {
    readonly daoId: string;
    readonly schemeAddress: string;
    readonly voteSchemeId: string;
    readonly activeTimePeriod: string;
    readonly activeStartTime: string;
    readonly activeEndTime: string;
    readonly daoContract: string;
    readonly proposalToken: string;
  };
  readonly "DAO-VOTE": {
    readonly daoId: string;
    readonly votingItemId: string;
    readonly votingToken: string;
  };
  readonly "NFT-SEED-PAYMENT-APPROVE": {
    readonly symbol: string;
    readonly maxPrice: string;
    readonly quoteDigest: string;
    readonly issuedQuote: FixtureNftSeedQuoteFacts;
  };
  readonly "NFT-SEED-PURCHASE": FixtureFreshPrepareFactsByStep["NFT-SEED-PAYMENT-APPROVE"];
  readonly "NFT-COLLECTION-APPROVE": { readonly seedSymbol: string; readonly maxFee: string };
  readonly "NFT-COLLECTION-CREATE": FixtureFreshPrepareFactsByStep["NFT-COLLECTION-APPROVE"];
  readonly "NFT-ITEM-CREATE": { readonly symbol: string; readonly maxFee: string };
  readonly "NFT-LIST-APPROVE": {
    readonly paymentAmount: "0.001";
    readonly listingDurationSeconds: number;
  };
  readonly "NFT-LIST": FixtureFreshPrepareFactsByStep["NFT-LIST-APPROVE"];
  readonly "NFT-BUY-APPROVE": { readonly listingId: string; readonly maxPayment: "0.001" };
  readonly "NFT-BUY": FixtureFreshPrepareFactsByStep["NFT-BUY-APPROVE"];
  readonly "NFT-RETURN": Record<never, never>;
}

export type FixtureFreshPrepareFacts = {
  readonly [Kind in FixtureStepId]: Readonly<{ readonly kind: Kind } & FixtureFreshPrepareFactsByStep[Kind]>;
}[FixtureStepId];

export type FixturePrepareJsonValue =
  | string
  | number
  | boolean
  | null
  | readonly FixturePrepareJsonValue[]
  | { readonly [key: string]: FixturePrepareJsonValue };
export type FixturePrepareBody = Readonly<Record<string, FixturePrepareJsonValue>>;

export interface FixtureResolvedPrepareRequest {
  readonly stepId: FixtureStepId;
  readonly operation: FixtureOperation;
  readonly preparePath: string;
  readonly logicalWorkflowId: string;
  readonly expectedWorkflowId?: string;
  readonly idempotencyKey: string;
  readonly reviewedRequestDigest: string;
  readonly resolvedRequestHash: string;
  readonly body: FixturePrepareBody;
  readonly predecessorBindings: readonly FixturePredecessorBinding[];
}

function deepFreezeFixtureJson(value: FixturePrepareJsonValue): FixturePrepareJsonValue {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return Object.freeze(value.map(deepFreezeFixtureJson));
  const source = value as Readonly<Record<string, FixturePrepareJsonValue>>;
  const result = Object.fromEntries(Object.entries(source).map(([key, entry]) => {
    if (/credential|password|private.?key|mnemonic|keystore|signed.?bytes|bearer|raw.?provider/iu.test(key)) {
      planError("Fixture prepare facts contain forbidden private material");
    }
    return [key, deepFreezeFixtureJson(entry)];
  }));
  return Object.freeze(result);
}

export interface FixtureExposureReservation {
  readonly reservationId: string;
  readonly stepId: string;
  readonly valueRaw: string;
  readonly newAllowanceRaw: string;
  readonly feeReserveRaw: string;
  readonly totalRaw: string;
}

export interface FixtureExposureConfirmation extends FixtureExposureReservation {
  readonly transactionId: string;
  readonly effectDigest: string;
}

export interface FixtureChainExposureLedger {
  readonly capRaw: string;
  readonly reservations: readonly FixtureExposureReservation[];
  readonly confirmations: readonly FixtureExposureConfirmation[];
}

export interface FixturePredecessorBinding {
  readonly stepId: string;
  readonly effectDigest: string;
  readonly stateDigest: string;
}

export interface FixturePublicObservation {
  readonly symbol?: string;
  readonly publicId?: string;
  readonly amountRaw?: string;
  readonly quantity?: string;
  readonly transactionId: string;
  readonly aelfScanUrl: string;
  readonly effectKind: string;
  readonly effectDigest: string;
  readonly observedStateDigest: string;
}

export interface PrivateFixtureStep extends FixturePlanStep {
  readonly walletId: string;
  readonly ownerNyxUserId: string;
  readonly publicAddress: string;
  readonly state: FixtureStepState;
  readonly predecessorBindings: readonly FixturePredecessorBinding[];
  readonly reservationId?: string;
  readonly resolvedPreparePath?: string;
  readonly resolvedPrepareBody?: FixturePrepareBody;
  readonly resolvedRequestHash?: string;
  readonly expectedWorkflowId?: string;
  readonly resolvedWorkflowId?: string;
  readonly persistedIntentPayloadHash?: string;
  readonly prepareId?: string;
  readonly previewDigest?: string;
  readonly approvalDigest?: string;
  readonly publicObservation?: FixturePublicObservation;
}

export interface PrivateFixtureLedger {
  readonly schemaVersion: 2;
  readonly runId: string;
  readonly revision: string;
  readonly planDigest: string;
  readonly startedAt: string;
  readonly updatedAt: string;
  readonly mode: "PREFLIGHT" | "EXECUTING" | "STOPPED" | "COMPLETE";
  readonly activeDomain: FixtureDomain | null;
  readonly exposures: Readonly<Record<FixtureChainId, FixtureChainExposureLedger>>;
  readonly steps: readonly PrivateFixtureStep[];
  readonly mobileDeliveryCount: 0;
  readonly postureChecks: {
    readonly startDisabled: boolean;
    readonly afterIntentDisabledCount: number;
    readonly errorDisabled: boolean;
    readonly exitDisabled: boolean;
  };
  readonly stopCode?: string;
}

export function createInitialFixtureLedger(
  plan: ReviewedFixturePlan,
  timestamp: string
): PrivateFixtureLedger {
  const observedAt = utc(timestamp, "ledger timestamp");
  return Object.freeze({
    schemaVersion: 2,
    runId: plan.runId,
    revision: plan.revision,
    planDigest: fixtureDigest(plan),
    startedAt: observedAt,
    updatedAt: observedAt,
    mode: "PREFLIGHT",
    activeDomain: null,
    exposures: Object.freeze({
      AELF: emptyExposure(FIXTURE_AELF_CAP_RAW),
      tDVV: emptyExposure(FIXTURE_TDVV_CAP_RAW)
    }),
    steps: Object.freeze(plan.steps.map((entry) => {
      const wallet = plan.wallets[entry.walletRole];
      return Object.freeze({
        ...entry,
        walletId: wallet.walletId,
        ownerNyxUserId: wallet.ownerNyxUserId,
        publicAddress: wallet.address,
        state: "PLANNED" as const,
        predecessorBindings: Object.freeze([])
      });
    })),
    mobileDeliveryCount: 0,
    postureChecks: Object.freeze({
      startDisabled: false,
      afterIntentDisabledCount: 0,
      errorDisabled: false,
      exitDisabled: false
    })
  });
}

export function parsePrivateFixtureLedger(value: unknown): PrivateFixtureLedger {
  try {
    const root = record(value, "private fixture ledger");
    exactKeys(root, [
      "schemaVersion", "runId", "revision", "planDigest", "startedAt", "updatedAt",
      "mode", "activeDomain", "exposures", "steps", "mobileDeliveryCount",
      "postureChecks"
    ], ["stopCode"]);
    if (root.schemaVersion !== 2) {
      upgradeError("Private fixture ledger version requires an explicit schema 2 rebuild; automatic migration is forbidden");
    }
    if (root.mobileDeliveryCount !== 0) {
      stateError("Private fixture ledger control values are invalid");
    }
    const runId = identifier(root.runId, "run ID");
    const revision = text(root.revision, "revision", 40);
    if (!/^[0-9a-f]{7,40}$/u.test(revision)) stateError("Private fixture revision is invalid");
    const planDigest = digest(root.planDigest, "plan digest");
    const startedAt = utc(root.startedAt, "startedAt");
    const updatedAt = utc(root.updatedAt, "updatedAt");
    if (Date.parse(updatedAt) < Date.parse(startedAt)) stateError("Private fixture ledger time moved backward");
    if (!includesValue(["PREFLIGHT", "EXECUTING", "STOPPED", "COMPLETE"] as const, root.mode)) {
      stateError("Private fixture ledger mode is invalid");
    }
    const mode = root.mode;
    const activeDomain = root.activeDomain === null
      ? null
      : includesValue(["TOKEN", "DAO", "NFT"] as const, root.activeDomain)
        ? root.activeDomain
        : stateError("Private fixture active domain is invalid");
    const exposuresSource = record(root.exposures, "fixture exposures");
    exactKeys(exposuresSource, ["AELF", "tDVV"]);
    const exposures = Object.freeze({
      AELF: parseChainExposure(exposuresSource.AELF, "AELF", FIXTURE_AELF_CAP_RAW),
      tDVV: parseChainExposure(exposuresSource.tDVV, "tDVV", FIXTURE_TDVV_CAP_RAW)
    });
    if (!Array.isArray(root.steps) || root.steps.length !== FIXTURE_STEP_CATALOG.length) {
      stateError("Private fixture ledger must contain the closed step catalog");
    }
    const steps = Object.freeze(root.steps.map((entry, index) => parsePrivateStep(entry, index)));
    const postureChecks = parsePostureChecks(root.postureChecks);
    const stopCode = root.stopCode === undefined ? undefined : text(root.stopCode, "stop code", 64);
    if (mode === "STOPPED" && stopCode === undefined) stateError("Stopped fixture ledger requires a stop code");
    if (mode === "COMPLETE" && !hasCompleteFixtureEffects(steps)) {
      stateError("Complete fixture ledger requires unique reviewed effects for every step");
    }
    const ledger: PrivateFixtureLedger = Object.freeze({
      schemaVersion: 2,
      runId,
      revision,
      planDigest,
      startedAt,
      updatedAt,
      mode,
      activeDomain,
      exposures,
      steps,
      mobileDeliveryCount: 0,
      postureChecks,
      ...(stopCode === undefined ? {} : { stopCode })
    });
    assertLedgerExposureCoherence(ledger);
    return ledger;
  } catch (error) {
    if (
      error instanceof FixtureClosureError &&
      (error.code === "FIXTURE_LEDGER_INVALID" || error.code === "FIXTURE_SCHEMA_UPGRADE_REQUIRED")
    ) throw error;
    throw new FixtureClosureError("FIXTURE_LEDGER_INVALID", "Private fixture ledger failed validation");
  }
}

function parseChainExposure(
  value: unknown,
  chainId: FixtureChainId,
  expectedCap: string
): FixtureChainExposureLedger {
  const source = record(value, `${chainId} exposure ledger`);
  exactKeys(source, ["capRaw", "reservations", "confirmations"]);
  if (source.capRaw !== expectedCap || !Array.isArray(source.reservations) || !Array.isArray(source.confirmations)) {
    stateError(`${chainId} exposure ledger is invalid`);
  }
  const reservations = Object.freeze(source.reservations.map(parseReservation));
  const confirmations = Object.freeze(source.confirmations.map(parseConfirmation));
  if (
    new Set(reservations.map(({ stepId }) => stepId)).size !== reservations.length ||
    new Set(confirmations.map(({ stepId }) => stepId)).size !== confirmations.length
  ) {
    stateError(`${chainId} exposure entries must be unique per step`);
  }
  return Object.freeze({ capRaw: expectedCap, reservations, confirmations });
}

function parseReservation(value: unknown): FixtureExposureReservation {
  const source = record(value, "fixture reservation");
  exactKeys(source, [
    "reservationId", "stepId", "valueRaw", "newAllowanceRaw", "feeReserveRaw", "totalRaw"
  ]);
  const exposure = parseExposureInput({
    valueRaw: text(source.valueRaw, "reserved value", 20),
    newAllowanceRaw: text(source.newAllowanceRaw, "reserved allowance", 20),
    feeReserveRaw: text(source.feeReserveRaw, "reserved fee", 20)
  });
  if (source.totalRaw !== exposure.totalRaw) stateError("Fixture reservation total is inconsistent");
  return Object.freeze({
    reservationId: identifier(source.reservationId, "reservation ID"),
    stepId: text(source.stepId, "reservation step ID", 64),
    ...exposure
  });
}

function parseConfirmation(value: unknown): FixtureExposureConfirmation {
  const source = record(value, "fixture confirmation");
  exactKeys(source, [
    "reservationId", "stepId", "valueRaw", "newAllowanceRaw", "feeReserveRaw", "totalRaw",
    "transactionId", "effectDigest"
  ]);
  const reservation = parseReservation({
    reservationId: source.reservationId,
    stepId: source.stepId,
    valueRaw: source.valueRaw,
    newAllowanceRaw: source.newAllowanceRaw,
    feeReserveRaw: source.feeReserveRaw,
    totalRaw: source.totalRaw
  });
  return Object.freeze({
    ...reservation,
    transactionId: canonicalTransactionIdentity(source.transactionId, stateError),
    effectDigest: canonicalEffectIdentity(source.effectDigest, stateError)
  });
}

function parsePrivateStep(value: unknown, index: number): PrivateFixtureStep {
  const source = record(value, "private fixture step");
  exactKeys(source, [
    "stepId", "operation", "expectedEffectKind", "chainId", "domain", "walletRole", "predecessorStepIds",
    "preparePath", "sendPath", "workflowId", "idempotencyKey", "requestDigest", "prepareSpec", "expiresAt",
    "walletId", "ownerNyxUserId", "publicAddress", "state", "predecessorBindings"
  ], [
    "reservationId", "resolvedPreparePath", "resolvedPrepareBody", "resolvedRequestHash",
    "expectedWorkflowId", "resolvedWorkflowId", "persistedIntentPayloadHash", "prepareId", "previewDigest",
    "approvalDigest", "publicObservation"
  ]);
  const planStep = parsePlanStep({
    stepId: source.stepId,
    operation: source.operation,
    expectedEffectKind: source.expectedEffectKind,
    chainId: source.chainId,
    domain: source.domain,
    walletRole: source.walletRole,
    predecessorStepIds: source.predecessorStepIds,
    preparePath: source.preparePath,
    sendPath: source.sendPath,
    workflowId: source.workflowId,
    idempotencyKey: source.idempotencyKey,
    requestDigest: source.requestDigest,
    prepareSpec: source.prepareSpec,
    expiresAt: source.expiresAt
  }, index);
  const publicAddress = text(source.publicAddress, "public wallet address", 60);
  if (!/^[1-9A-HJ-NP-Za-km-z]{40,60}$/u.test(publicAddress)) stateError("Private fixture wallet address is invalid");
  if (!includesValue(FIXTURE_STEP_STATES, source.state)) stateError("Private fixture step state is invalid");
  if (!Array.isArray(source.predecessorBindings)) stateError("Fixture predecessor bindings must be an array");
  const predecessorBindings = Object.freeze(source.predecessorBindings.map((entry) => {
    const binding = record(entry, "predecessor binding");
    exactKeys(binding, ["stepId", "effectDigest", "stateDigest"]);
    return Object.freeze({
      stepId: text(binding.stepId, "predecessor step ID", 64),
      effectDigest: digest(binding.effectDigest, "predecessor effect digest"),
      stateDigest: digest(binding.stateDigest, "predecessor state digest")
    });
  }));
  if (!sameStringArray(predecessorBindings.map(({ stepId }) => stepId), planStep.predecessorStepIds)) {
    if (predecessorBindings.length !== 0) stateError("Private fixture predecessor binding order is invalid");
  }
  const result: PrivateFixtureStep = Object.freeze({
    ...planStep,
    walletId: identifier(source.walletId, "wallet ID"),
    ownerNyxUserId: identifier(source.ownerNyxUserId, "owner"),
    publicAddress,
    state: source.state,
    predecessorBindings,
    ...(source.reservationId === undefined ? {} : { reservationId: identifier(source.reservationId, "reservation ID") }),
    ...(source.resolvedPreparePath === undefined
      ? {}
      : { resolvedPreparePath: text(source.resolvedPreparePath, "resolved prepare path", 128) }),
    ...(source.resolvedPrepareBody === undefined
      ? {}
      : { resolvedPrepareBody: parseFixturePrepareBody(source.resolvedPrepareBody) }),
    ...(source.resolvedRequestHash === undefined
      ? {}
      : { resolvedRequestHash: digest(source.resolvedRequestHash, "resolved request hash") }),
    ...(source.expectedWorkflowId === undefined
      ? {}
      : { expectedWorkflowId: identifier(source.expectedWorkflowId, "expected workflow ID") }),
    ...(source.resolvedWorkflowId === undefined
      ? {}
      : { resolvedWorkflowId: identifier(source.resolvedWorkflowId, "resolved workflow ID") }),
    ...(source.persistedIntentPayloadHash === undefined
      ? {}
      : {
          persistedIntentPayloadHash: digest(
            source.persistedIntentPayloadHash,
            "persisted intent payload hash"
          )
        }),
    ...(source.prepareId === undefined ? {} : { prepareId: identifier(source.prepareId, "prepare ID") }),
    ...(source.previewDigest === undefined ? {} : { previewDigest: digest(source.previewDigest, "preview digest") }),
    ...(source.approvalDigest === undefined ? {} : { approvalDigest: digest(source.approvalDigest, "approval digest") }),
    ...(source.publicObservation === undefined
      ? {}
      : { publicObservation: parseFixturePublicObservation(source.publicObservation, planStep.chainId) })
  });
  const hasResolvedRequest = result.resolvedPreparePath !== undefined ||
    result.resolvedPrepareBody !== undefined || result.resolvedRequestHash !== undefined;
  if (hasResolvedRequest) {
    if (
      result.resolvedPreparePath !== result.preparePath || result.resolvedPrepareBody === undefined ||
      result.resolvedRequestHash === undefined || result.resolvedRequestHash !== fixtureResolvedRequestHash(
        result,
        result.resolvedPrepareBody,
        result.predecessorBindings,
        result.expectedWorkflowId
      )
    ) stateError("Private fixture resolved request binding is incomplete or drifted");
  }
  if (["PREPARED", "APPROVED", "SENT", "RECONCILING", "CONFIRMED"].includes(result.state)) {
    if (
      result.prepareId === undefined || result.previewDigest === undefined || !hasResolvedRequest ||
      result.resolvedWorkflowId === undefined || result.persistedIntentPayloadHash === undefined
    ) stateError("Prepared state lost immutable intent or resolved request fields");
  }
  if (["APPROVED", "SENT", "RECONCILING", "CONFIRMED"].includes(result.state) && result.approvalDigest === undefined) {
    stateError("Approved state lost durable approval fields");
  }
  if ((result.state === "CONFIRMED") !== (result.publicObservation !== undefined)) {
    stateError("Confirmed state and public observation are inconsistent");
  }
  return result;
}

function parsePostureChecks(value: unknown): PrivateFixtureLedger["postureChecks"] {
  const source = record(value, "posture checks");
  exactKeys(source, ["startDisabled", "afterIntentDisabledCount", "errorDisabled", "exitDisabled"]);
  if (
    typeof source.startDisabled !== "boolean" || typeof source.errorDisabled !== "boolean" ||
    typeof source.exitDisabled !== "boolean" || !Number.isSafeInteger(source.afterIntentDisabledCount) ||
    Number(source.afterIntentDisabledCount) < 0 || Number(source.afterIntentDisabledCount) > FIXTURE_STEP_CATALOG.length
  ) {
    stateError("Fixture posture checks are invalid");
  }
  return Object.freeze({
    startDisabled: source.startDisabled,
    afterIntentDisabledCount: Number(source.afterIntentDisabledCount),
    errorDisabled: source.errorDisabled,
    exitDisabled: source.exitDisabled
  });
}

function assertLedgerExposureCoherence(ledger: PrivateFixtureLedger): void {
  for (const chainId of ["AELF", "tDVV"] as const) {
    fixtureExposureSnapshot(ledger, chainId);
    const exposure = ledger.exposures[chainId];
    for (const reservation of exposure.reservations) {
      const step = requireLedgerStep(ledger, reservation.stepId);
      if (step.chainId !== chainId || step.reservationId !== reservation.reservationId) {
        stateError("Fixture reservation does not match its step");
      }
    }
    for (const confirmation of exposure.confirmations) {
      const step = requireLedgerStep(ledger, confirmation.stepId);
      if (
        step.chainId !== chainId || step.state !== "CONFIRMED" ||
        step.publicObservation?.transactionId !== confirmation.transactionId ||
        step.publicObservation.effectDigest !== confirmation.effectDigest
      ) {
        stateError("Fixture confirmation does not match its step");
      }
    }
  }
  if (!hasUniqueFixtureEffects(ledger.steps)) {
    stateError("Fixture transaction and effect identities must be globally unique and reviewed");
  }
}

function hasCompleteFixtureEffects(steps: readonly PrivateFixtureStep[]): boolean {
  return steps.every(({ state }) => state === "CONFIRMED") && hasUniqueFixtureEffects(steps);
}

function hasUniqueFixtureEffects(steps: readonly PrivateFixtureStep[]): boolean {
  const confirmed = steps.filter(({ state }) => state === "CONFIRMED");
  const observations = confirmed.map(({ publicObservation }) => publicObservation);
  if (observations.some((observation) => observation === undefined)) return false;
  if (confirmed.some((step) => step.publicObservation?.effectKind !== step.expectedEffectKind)) return false;
  const transactionIds = observations.map((observation) => observation!.transactionId);
  const effectDigests = observations.map((observation) => observation!.effectDigest);
  return new Set(transactionIds).size === transactionIds.length &&
    new Set(effectDigests).size === effectDigests.length;
}

function emptyExposure(capRaw: string): FixtureChainExposureLedger {
  return Object.freeze({ capRaw, reservations: Object.freeze([]), confirmations: Object.freeze([]) });
}

export interface FixtureExposureInput {
  readonly valueRaw: string;
  readonly newAllowanceRaw: string;
  readonly feeReserveRaw: string;
}

export function reserveFixtureExposure(
  ledger: PrivateFixtureLedger,
  stepId: string,
  input: FixtureExposureInput
): PrivateFixtureLedger {
  const fixtureStep = requireLedgerStep(ledger, stepId);
  const reservationId = `reservation-${stepId.toLowerCase()}`;
  const exposure = parseExposureInput(input);
  const chainLedger = ledger.exposures[fixtureStep.chainId];
  const existing = chainLedger.reservations.find((entry) => entry.stepId === stepId);
  if (existing !== undefined) {
    if (canonicalFixtureJson(existing) !== canonicalFixtureJson({ reservationId, stepId, ...exposure })) {
      stateError("Fixture reservation identity drifted");
    }
    return ledger;
  }
  if (fixtureStep.state !== "PLANNED" && fixtureStep.state !== "READINESS") {
    stateError("Fixture exposure can only be reserved before prepare");
  }
  const projected = sumRaw([
    ...chainLedger.confirmations.map(({ totalRaw }) => totalRaw),
    ...chainLedger.reservations.map(({ totalRaw }) => totalRaw),
    exposure.totalRaw
  ]);
  if (projected > BigInt(chainLedger.capRaw)) {
    throw new FixtureClosureError("FIXTURE_CAP_EXCEEDED", `${fixtureStep.chainId} fixture cap would be exceeded`);
  }
  return replaceLedgerStep({
    ...ledger,
    exposures: Object.freeze({
      ...ledger.exposures,
      [fixtureStep.chainId]: Object.freeze({
        ...chainLedger,
        reservations: Object.freeze([
          ...chainLedger.reservations,
          Object.freeze({ reservationId, stepId, ...exposure })
        ])
      })
    })
  }, stepId, Object.freeze({ ...fixtureStep, state: "READINESS", reservationId }));
}

export function settleFixtureExposure(
  ledger: PrivateFixtureLedger,
  stepId: string,
  input: FixtureExposureInput & { readonly transactionId: string; readonly effectDigest: string }
): PrivateFixtureLedger {
  const fixtureStep = requireLedgerStep(ledger, stepId);
  const chainLedger = ledger.exposures[fixtureStep.chainId];
  const reservation = chainLedger.reservations.find((entry) => entry.stepId === stepId);
  const existing = chainLedger.confirmations.find((entry) => entry.stepId === stepId);
  const actual = parseExposureInput(input);
  const transactionId = canonicalTransactionIdentity(input.transactionId, stateError);
  const effectDigest = canonicalEffectIdentity(input.effectDigest, stateError);
  if (existing !== undefined) {
    if (
      existing.transactionId !== transactionId || existing.effectDigest !== effectDigest ||
      existing.valueRaw !== actual.valueRaw || existing.newAllowanceRaw !== actual.newAllowanceRaw ||
      existing.feeReserveRaw !== actual.feeReserveRaw
    ) {
      stateError("Fixture confirmation identity drifted");
    }
    return ledger;
  }
  if (reservation === undefined) stateError("Fixture confirmation requires a reservation");
  const existingConfirmations = Object.values(ledger.exposures).flatMap(({ confirmations }) => confirmations);
  if (existingConfirmations.some((confirmation) =>
    confirmation.stepId !== stepId &&
    (confirmation.transactionId === transactionId || confirmation.effectDigest === effectDigest)
  )) {
    stateError("Fixture transaction and effect identities must be globally unique");
  }
  if (
    BigInt(actual.valueRaw) > BigInt(reservation.valueRaw) ||
    BigInt(actual.newAllowanceRaw) > BigInt(reservation.newAllowanceRaw) ||
    BigInt(actual.feeReserveRaw) > BigInt(reservation.feeReserveRaw)
  ) {
    stateError("Fixture confirmation exceeds its reservation");
  }
  const confirmation = Object.freeze({
    reservationId: reservation.reservationId,
    stepId,
    ...actual,
    transactionId,
    effectDigest
  });
  return Object.freeze({
    ...ledger,
    exposures: Object.freeze({
      ...ledger.exposures,
      [fixtureStep.chainId]: Object.freeze({
        ...chainLedger,
        reservations: Object.freeze(chainLedger.reservations.filter((entry) => entry.stepId !== stepId)),
        confirmations: Object.freeze([...chainLedger.confirmations, confirmation])
      })
    })
  });
}

export function releaseFixtureExposure(
  ledger: PrivateFixtureLedger,
  stepId: string
): PrivateFixtureLedger {
  const fixtureStep = requireLedgerStep(ledger, stepId);
  if (
    fixtureStep.prepareId !== undefined || fixtureStep.publicObservation !== undefined ||
    !["PLANNED", "READINESS", "FAILED", "STOPPED"].includes(fixtureStep.state)
  ) {
    stateError("Fixture reservation cannot be released after an intent may exist");
  }
  const chainLedger = ledger.exposures[fixtureStep.chainId];
  return Object.freeze({
    ...ledger,
    exposures: Object.freeze({
      ...ledger.exposures,
      [fixtureStep.chainId]: Object.freeze({
        ...chainLedger,
        reservations: Object.freeze(chainLedger.reservations.filter((entry) => entry.stepId !== stepId))
      })
    })
  });
}

export function fixtureExposureSnapshot(
  ledger: PrivateFixtureLedger,
  chainId: FixtureChainId
): { readonly capRaw: string; readonly confirmedRaw: string; readonly reservedRaw: string; readonly remainingRaw: string } {
  const state = ledger.exposures[chainId];
  const confirmed = sumRaw(state.confirmations.map(({ totalRaw }) => totalRaw));
  const reserved = sumRaw(state.reservations.map(({ totalRaw }) => totalRaw));
  const cap = raw(state.capRaw, "exposure cap");
  if (confirmed + reserved > cap) stateError("Fixture exposure ledger exceeds its cap");
  return Object.freeze({
    capRaw: cap.toString(),
    confirmedRaw: confirmed.toString(),
    reservedRaw: reserved.toString(),
    remainingRaw: (cap - confirmed - reserved).toString()
  });
}

export function bindFixturePredecessors(
  ledger: PrivateFixtureLedger,
  stepId: string,
  bindings: readonly FixturePredecessorBinding[]
): PrivateFixtureLedger {
  const fixtureStep = requireLedgerStep(ledger, stepId);
  if (!sameStringArray(bindings.map(({ stepId: id }) => id), fixtureStep.predecessorStepIds)) {
    stateError("Fixture predecessor order drifted");
  }
  bindings.forEach((binding) => {
    digest(binding.effectDigest, "predecessor effect digest");
    digest(binding.stateDigest, "predecessor state digest");
    const predecessor = requireLedgerStep(ledger, binding.stepId);
    if (
      predecessor.state !== "CONFIRMED" ||
      predecessor.publicObservation?.effectDigest !== binding.effectDigest ||
      predecessor.publicObservation.observedStateDigest !== binding.stateDigest
    ) {
      stateError("Fixture predecessor is not freshly confirmed");
    }
  });
  return replaceLedgerStep(ledger, stepId, Object.freeze({
    ...fixtureStep,
    predecessorBindings: Object.freeze(bindings.map((binding) => Object.freeze({ ...binding })))
  }));
}

export function bindFixtureResolvedPrepare(
  ledger: PrivateFixtureLedger,
  resolved: FixtureResolvedPrepareRequest
): PrivateFixtureLedger {
  const step = requireLedgerStep(ledger, resolved.stepId);
  const hasDurableResolvedRequest = step.resolvedPreparePath !== undefined &&
    step.resolvedPrepareBody !== undefined && step.resolvedRequestHash !== undefined;
  if (
    step.reservationId === undefined ||
    (step.state !== "READINESS" && !hasDurableResolvedRequest)
  ) {
    stateError("Fixture resolved request requires durable readiness and exposure reservation");
  }
  if (
    resolved.operation !== step.operation || resolved.preparePath !== step.preparePath ||
    resolved.logicalWorkflowId !== step.workflowId || resolved.idempotencyKey !== step.idempotencyKey ||
    resolved.reviewedRequestDigest !== step.requestDigest ||
    canonicalFixtureJson(resolved.predecessorBindings) !== canonicalFixtureJson(step.predecessorBindings)
  ) stateError("Fixture resolved request identity drifted from the reviewed step");
  const body = parseFixturePrepareBody(resolved.body);
  const expectedHash = fixtureResolvedRequestHash(
    step,
    body,
    step.predecessorBindings,
    resolved.expectedWorkflowId
  );
  if (resolved.resolvedRequestHash !== expectedHash) {
    stateError("Fixture resolved request hash does not bind the route body");
  }
  if (hasDurableResolvedRequest) {
    if (
      step.resolvedPreparePath !== resolved.preparePath ||
      canonicalFixtureJson(step.resolvedPrepareBody) !== canonicalFixtureJson(body) ||
      step.resolvedRequestHash !== expectedHash || step.expectedWorkflowId !== resolved.expectedWorkflowId
    ) stateError("Fixture resolved request changed after durable binding");
    return ledger;
  }
  return replaceLedgerStep(ledger, step.stepId, Object.freeze({
    ...step,
    resolvedPreparePath: resolved.preparePath,
    resolvedPrepareBody: body,
    resolvedRequestHash: expectedHash,
    ...(resolved.expectedWorkflowId === undefined ? {} : { expectedWorkflowId: resolved.expectedWorkflowId })
  }));
}

export function bindFixturePersistedIntent(
  ledger: PrivateFixtureLedger,
  stepId: string,
  binding: {
    readonly resolvedWorkflowId: string;
    readonly persistedIntentPayloadHash: string;
  }
): PrivateFixtureLedger {
  const step = requireLedgerStep(ledger, stepId);
  if (
    step.state !== "READINESS" || step.resolvedRequestHash === undefined ||
    step.resolvedPrepareBody === undefined || step.resolvedPreparePath === undefined
  ) stateError("Fixture persisted intent requires a durable resolved request");
  const resolvedWorkflowId = identifier(binding.resolvedWorkflowId, "resolved workflow ID");
  const persistedIntentPayloadHash = digest(
    binding.persistedIntentPayloadHash,
    "persisted intent payload hash"
  );
  if (step.expectedWorkflowId !== undefined && step.expectedWorkflowId !== resolvedWorkflowId) {
    stateError("Fixture persisted intent broke prerequisite workflow continuity");
  }
  if (step.resolvedWorkflowId !== undefined || step.persistedIntentPayloadHash !== undefined) {
    if (
      step.resolvedWorkflowId !== resolvedWorkflowId ||
      step.persistedIntentPayloadHash !== persistedIntentPayloadHash
    ) stateError("Fixture persisted intent identity drifted");
    return ledger;
  }
  return replaceLedgerStep(ledger, stepId, Object.freeze({
    ...step,
    resolvedWorkflowId,
    persistedIntentPayloadHash
  }));
}

export function fixtureResolvedRequestHash(
  step: Pick<FixturePlanStep, "operation" | "preparePath" | "workflowId" | "idempotencyKey" | "requestDigest">,
  body: FixturePrepareBody,
  predecessorBindings: readonly FixturePredecessorBinding[],
  expectedWorkflowId?: string
): string {
  return fixtureDigest({
    schemaVersion: 1,
    operation: step.operation,
    preparePath: step.preparePath,
    logicalWorkflowId: step.workflowId,
    ...(expectedWorkflowId === undefined ? {} : { expectedWorkflowId }),
    idempotencyKey: step.idempotencyKey,
    reviewedRequestDigest: step.requestDigest,
    predecessorBindings,
    body
  });
}

export function parseFixturePrepareBody(value: unknown): FixturePrepareBody {
  const source = record(value, "fixture resolved prepare body");
  if (Object.keys(source).length === 0) stateError("Fixture resolved prepare body is empty");
  return deepFreezeFixtureJson(parseFixtureJsonValue(source)) as FixturePrepareBody;
}

function parseFixtureJsonValue(value: unknown, depth = 0): FixturePrepareJsonValue {
  if (depth > 8) stateError("Fixture resolved prepare body nesting is excessive");
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) stateError("Fixture resolved prepare body number is invalid");
    return value;
  }
  if (Array.isArray(value)) {
    if (value.length > 64) stateError("Fixture resolved prepare body array is excessive");
    return value.map((entry) => parseFixtureJsonValue(entry, depth + 1));
  }
  if (value === null || typeof value !== "object") {
    stateError("Fixture resolved prepare body contains a non-JSON value");
  }
  const source = value as Record<string, unknown>;
  if (Object.keys(source).length > 64) stateError("Fixture resolved prepare body object is excessive");
  return Object.fromEntries(Object.entries(source).map(([key, entry]) => {
    if (key.length === 0 || key.length > 128) stateError("Fixture resolved prepare body key is invalid");
    return [key, parseFixtureJsonValue(entry, depth + 1)];
  }));
}

const allowedTransitions: Readonly<Record<FixtureStepState, readonly FixtureStepState[]>> = Object.freeze({
  PLANNED: ["READINESS", "STOPPED"],
  READINESS: ["READINESS", "PREPARED", "FAILED", "STOPPED"],
  PREPARED: ["PREPARED", "APPROVED", "RECONCILING", "FAILED", "QUARANTINED", "STOPPED"],
  APPROVED: ["APPROVED", "SENT", "RECONCILING", "FAILED", "QUARANTINED", "STOPPED"],
  SENT: ["SENT", "RECONCILING", "CONFIRMED", "FAILED", "QUARANTINED", "STOPPED"],
  RECONCILING: ["RECONCILING", "CONFIRMED", "FAILED", "QUARANTINED", "STOPPED"],
  CONFIRMED: ["CONFIRMED"],
  FAILED: ["FAILED"],
  QUARANTINED: ["QUARANTINED"],
  STOPPED: ["STOPPED"]
});

export interface FixtureStepTransition {
  readonly prepareId?: string;
  readonly previewDigest?: string;
  readonly approvalDigest?: string;
  readonly publicObservation?: FixturePublicObservation;
  readonly resolvedWorkflowId?: string;
  readonly persistedIntentPayloadHash?: string;
}

export function transitionFixtureStep(
  ledger: PrivateFixtureLedger,
  stepId: string,
  nextState: FixtureStepState,
  transition: FixtureStepTransition = {}
): PrivateFixtureLedger {
  const current = requireLedgerStep(ledger, stepId);
  if (!allowedTransitions[current.state].includes(nextState)) {
    stateError(`Fixture step cannot transition from ${current.state} to ${nextState}`);
  }
  const publicObservation = nextState === "CONFIRMED"
    ? parseFixturePublicObservation(transition.publicObservation, current.chainId)
    : transition.publicObservation;
  const next = Object.freeze({
    ...current,
    ...transition,
    ...(publicObservation === undefined ? {} : { publicObservation }),
    state: nextState
  });
  if (["PREPARED", "APPROVED", "SENT", "RECONCILING", "CONFIRMED"].includes(nextState)) {
    if (
      next.prepareId === undefined || next.previewDigest === undefined ||
      next.resolvedPreparePath === undefined || next.resolvedPrepareBody === undefined ||
      next.resolvedRequestHash === undefined || next.resolvedWorkflowId === undefined ||
      next.persistedIntentPayloadHash === undefined
    ) {
      stateError("Prepared fixture state requires immutable prepare and preview bindings");
    }
    identifier(next.prepareId, "prepare ID");
    digest(next.previewDigest, "preview digest");
  }
  if (["APPROVED", "SENT", "RECONCILING", "CONFIRMED"].includes(nextState)) {
    if (next.approvalDigest === undefined) stateError("Approved fixture state requires durable approval");
    digest(next.approvalDigest, "approval digest");
  }
  return replaceLedgerStep(ledger, stepId, next);
}

export function updateFixtureLedger(
  ledger: PrivateFixtureLedger,
  patch: Partial<Pick<PrivateFixtureLedger,
    "updatedAt" | "mode" | "activeDomain" | "postureChecks" | "stopCode"
  >>
): PrivateFixtureLedger {
  const updatedAt = patch.updatedAt === undefined ? ledger.updatedAt : utc(patch.updatedAt, "updatedAt");
  if (Date.parse(updatedAt) < Date.parse(ledger.updatedAt)) stateError("Fixture ledger time cannot move backward");
  if (patch.stopCode !== undefined) text(patch.stopCode, "stop code", 64);
  return Object.freeze({ ...ledger, ...patch, updatedAt });
}

export function clearFixtureLedgerStop(ledger: PrivateFixtureLedger): PrivateFixtureLedger {
  const { stopCode: _stopCode, ...active } = ledger;
  return Object.freeze(active);
}

export interface PublicFixtureStepEvidence {
  readonly stepId: string;
  readonly operation: string;
  readonly chainId: FixtureChainId;
  readonly walletRole: FixtureWalletRole;
  readonly address: string;
  readonly symbol?: string;
  readonly publicId?: string;
  readonly amountRaw?: string;
  readonly quantity?: string;
  readonly transactionId: string;
  readonly aelfScanUrl: string;
  readonly effect: {
    readonly kind: string;
    readonly digest: string;
  };
  readonly observedStateDigest: string;
  readonly terminalStatus: "CONFIRMED";
}

export interface PublicFixtureEvidence {
  readonly schemaVersion: 1;
  readonly runId: string;
  readonly revision: string;
  readonly generatedAt: string;
  readonly terminalStatus: "PREFLIGHT" | "STOPPED" | "COMPLETE";
  readonly steps: readonly PublicFixtureStepEvidence[];
}

export function projectPublicFixtureEvidence(ledger: PrivateFixtureLedger): PublicFixtureEvidence {
  const terminalStatus = ledger.mode === "EXECUTING" ? "STOPPED" : ledger.mode;
  const steps = ledger.steps.flatMap((fixtureStep): readonly PublicFixtureStepEvidence[] => {
    if (fixtureStep.state !== "CONFIRMED" || fixtureStep.publicObservation === undefined) return [];
    const observation = parseFixturePublicObservation(fixtureStep.publicObservation, fixtureStep.chainId);
    return [Object.freeze({
      stepId: fixtureStep.stepId,
      operation: fixtureStep.operation,
      chainId: fixtureStep.chainId,
      walletRole: fixtureStep.walletRole,
      address: fixtureStep.publicAddress,
      ...(observation.symbol === undefined ? {} : { symbol: observation.symbol }),
      ...(observation.publicId === undefined ? {} : { publicId: observation.publicId }),
      ...(observation.amountRaw === undefined ? {} : { amountRaw: observation.amountRaw }),
      ...(observation.quantity === undefined ? {} : { quantity: observation.quantity }),
      transactionId: `tx:${observation.transactionId}`,
      aelfScanUrl: observation.aelfScanUrl,
      effect: Object.freeze({
        kind: observation.effectKind,
        digest: `sha256:${observation.effectDigest}`
      }),
      observedStateDigest: `sha256:${observation.observedStateDigest}`,
      terminalStatus: "CONFIRMED" as const
    })];
  });
  return Object.freeze({
    schemaVersion: 1,
    runId: ledger.runId,
    revision: ledger.revision,
    generatedAt: ledger.updatedAt,
    terminalStatus,
    steps: Object.freeze(steps)
  });
}

export function fixtureDigest(value: unknown): string {
  return createHash("sha256").update(canonicalFixtureJson(value)).digest("hex");
}

function canonicalFixtureJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalFixtureJson).join(",")}]`;
  const source = value as Record<string, unknown>;
  return `{${Object.keys(source)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalFixtureJson(source[key])}`)
    .join(",")}}`;
}

export function parseFixturePublicObservation(
  value: unknown,
  chainId: FixtureChainId
): FixturePublicObservation {
  const observation = record(value, "public observation");
  exactKeys(
    observation,
    ["transactionId", "aelfScanUrl", "effectKind", "effectDigest", "observedStateDigest"],
    ["symbol", "publicId", "amountRaw", "quantity"]
  );
  const transactionId = canonicalTransactionIdentity(observation.transactionId, publicBoundaryError);
  const effectDigest = canonicalEffectIdentity(observation.effectDigest, publicBoundaryError);
  const aelfScanUrl = canonicalAelfScanUrl(observation.aelfScanUrl, chainId, transactionId);
  const result: FixturePublicObservation = {
    transactionId,
    aelfScanUrl,
    effectKind: identifier(observation.effectKind, "effect kind"),
    effectDigest,
    observedStateDigest: digest(observation.observedStateDigest, "observed state digest"),
    ...(observation.symbol === undefined ? {} : { symbol: text(observation.symbol, "symbol", 32) }),
    ...(observation.publicId === undefined ? {} : { publicId: text(observation.publicId, "public ID", 128) }),
    ...(observation.amountRaw === undefined ? {} : { amountRaw: raw(observation.amountRaw, "amount").toString() }),
    ...(observation.quantity === undefined ? {} : { quantity: raw(observation.quantity, "quantity").toString() })
  };
  return Object.freeze(result);
}

function canonicalAelfScanUrl(value: unknown, chainId: FixtureChainId, transactionId: string): string {
  if (typeof value !== "string" || value.length === 0 || value.length > 200) {
    publicBoundaryError("Public AElfScan URL is invalid");
  }
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    publicBoundaryError("Public AElfScan URL is invalid");
  }
  const hosts = ["aelfscan.io", "testnet.aelfscan.io"];
  const authority = /^https:\/\/([^/]+)\//u.exec(value)?.[1];
  const path = parsed.pathname.split("/");
  if (
    parsed.protocol !== "https:" || !hosts.includes(parsed.hostname) || authority !== parsed.hostname ||
    parsed.username !== "" || parsed.password !== "" || parsed.port !== "" ||
    parsed.search !== "" || parsed.hash !== "" || path.length !== 4 || path[0] !== "" ||
    path[1] !== chainId || path[2] !== "tx"
  ) {
    publicBoundaryError("Public AElfScan URL is invalid");
  }
  const urlTransactionId = canonicalHashIdentity(path[3], undefined, "AElfScan transaction", publicBoundaryError);
  if (urlTransactionId !== transactionId) {
    publicBoundaryError("Public AElfScan transaction does not match the observation");
  }
  return `https://${parsed.hostname}/${chainId}/tx/${transactionId}`;
}

function canonicalTransactionIdentity(value: unknown, invalid: (message: string) => never): string {
  return canonicalHashIdentity(value, "tx", "transaction ID", invalid);
}

function canonicalEffectIdentity(value: unknown, invalid: (message: string) => never): string {
  return canonicalHashIdentity(value, "sha256", "effect digest", invalid);
}

function canonicalHashIdentity(
  value: unknown,
  prefix: "tx" | "sha256" | undefined,
  label: string,
  invalid: (message: string) => never
): string {
  if (typeof value !== "string") invalid(`Fixture ${label} is invalid`);
  const expression = prefix === undefined
    ? /^([0-9a-f]{64})$/iu
    : new RegExp(`^(?:${prefix}:)?([0-9a-f]{64})$`, "iu");
  const match = expression.exec(value);
  if (match?.[1] === undefined || (value.includes(":") && !value.startsWith(`${prefix}:`))) {
    invalid(`Fixture ${label} is invalid`);
  }
  return match[1].toLowerCase();
}

function parseExposureInput(input: FixtureExposureInput) {
  const value = raw(input.valueRaw, "value");
  const allowance = raw(input.newAllowanceRaw, "new allowance");
  const fee = raw(input.feeReserveRaw, "fee reserve");
  const total = value + allowance + fee;
  if (total > 9_223_372_036_854_775_807n) stateError("Fixture exposure sum overflows int64");
  return Object.freeze({
    valueRaw: value.toString(),
    newAllowanceRaw: allowance.toString(),
    feeReserveRaw: fee.toString(),
    totalRaw: total.toString()
  });
}

function replaceLedgerStep(
  ledger: PrivateFixtureLedger,
  stepId: string,
  replacement: PrivateFixtureStep
): PrivateFixtureLedger {
  return Object.freeze({
    ...ledger,
    steps: Object.freeze(ledger.steps.map((entry) => entry.stepId === stepId ? replacement : entry))
  });
}

function requireLedgerStep(ledger: PrivateFixtureLedger, stepId: string): PrivateFixtureStep {
  const fixtureStep = ledger.steps.find((entry) => entry.stepId === stepId);
  if (fixtureStep === undefined) stateError("Unknown fixture step");
  return fixtureStep;
}

function parseExactMap<const Keys extends readonly string[]>(
  value: unknown,
  keys: Keys,
  label: string
): Readonly<Record<Keys[number], string>> {
  const source = record(value, label);
  exactKeys(source, keys);
  return Object.freeze(Object.fromEntries(keys.map((key) => [key, raw(source[key], `${label} ${key}`).toString()]))) as
    Readonly<Record<Keys[number], string>>;
}

function parseDigestMap<const Keys extends readonly string[]>(
  value: unknown,
  keys: Keys,
  label: string
): Readonly<Record<Keys[number], string>> {
  const source = record(value, label);
  exactKeys(source, keys);
  return Object.freeze(Object.fromEntries(keys.map((key) => [key, digest(source[key], `${label} ${key}`)]))) as
    Readonly<Record<Keys[number], string>>;
}

function record(value: unknown, label: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    planError(`${label} must be an object`);
  }
  return value as Record<string, unknown>;
}

function exactKeys(
  value: Record<string, unknown>,
  required: readonly string[],
  optional: readonly string[] = []
): void {
  const allowed = new Set([...required, ...optional]);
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

function sumRaw(values: readonly string[]): bigint {
  return values.reduce((sum, value) => {
    const next = sum + raw(value, "exposure");
    if (next > 9_223_372_036_854_775_807n) stateError("Fixture exposure sum overflows int64");
    return next;
  }, 0n);
}

function sameStringArray(value: unknown, expected: readonly string[]): boolean {
  return Array.isArray(value) && value.length === expected.length &&
    value.every((entry, index) => entry === expected[index]);
}

function includesValue<const Values extends readonly string[]>(
  values: Values,
  value: unknown
): value is Values[number] {
  return typeof value === "string" && values.some((candidate) => candidate === value);
}

function planError(message: string): never {
  throw new FixtureClosureError("FIXTURE_PLAN_INVALID", message);
}

function upgradeError(message: string): never {
  throw new FixtureClosureError("FIXTURE_SCHEMA_UPGRADE_REQUIRED", message);
}

function stateError(message: string): never {
  throw new FixtureClosureError("FIXTURE_STATE_INVALID", message);
}

function publicBoundaryError(message: string): never {
  throw new FixtureClosureError("FIXTURE_PUBLIC_BOUNDARY_INVALID", message);
}
