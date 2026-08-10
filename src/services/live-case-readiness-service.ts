import {
  LIVE_CASE_CATALOG,
  livePrerequisiteNextAction,
  type LiveCaseId
} from "../domain/live-acceptance.js";
import {
  createTokenQuoteBinding,
  evaluateLiveCaseReadiness,
  type AwakenSwapFacts,
  type CoreContractFacts,
  type CoreTransferFacts,
  type DaoProposalCreateFacts,
  type DaoVoteFacts,
  type LiveCaseFacts,
  type LiveCasePrerequisiteCode,
  type LiveCaseReadinessResult,
  type NftCollectionCreateFacts,
  type NftItemCreateFacts,
  type NftListingGateFacts,
  type NftPurchaseFacts,
  type NftTransferFacts,
  type TokenCreateFacts,
  type TokenIssueFacts,
  type TokenQuoteBinding,
  type TokenQuoteGateFacts,
  type TokenSeedPurchaseFacts
} from "../domain/live-case-readiness.js";

const maxPageSize = 20;
const maxProviderTimeoutMs = 15_000;
const defaultOptions: Required<LiveCaseReadinessServiceOptions> = Object.freeze({
  pageSize: maxPageSize,
  providerTimeoutMs: maxProviderTimeoutMs
});
const liveCaseIds = new Set<string>(LIVE_CASE_CATALOG.map(({ caseId }) => caseId));

export type LiveCaseReadinessServiceErrorCode =
  | "LIVE_CASE_UNKNOWN"
  | "LIVE_READINESS_OPTIONS_INVALID"
  | "LIVE_READINESS_TIMESTAMP_INVALID";

export class LiveCaseReadinessServiceError extends Error {
  constructor(
    readonly code: LiveCaseReadinessServiceErrorCode,
    message: string,
    readonly traceId = "live-case-readiness"
  ) {
    super(message);
    this.name = "LiveCaseReadinessServiceError";
  }
}

export interface LiveCaseReadContext {
  readonly caseId: LiveCaseId;
  readonly evaluatedAt: string;
  readonly pageSize: number;
  readonly timeoutMs: number;
  readonly signal: AbortSignal;
}

export interface CoreReadinessReader {
  readTransfer(context: LiveCaseReadContext & { readonly caseId: "CORE-01" }): Promise<CoreTransferFacts>;
  readHarmlessContract(context: LiveCaseReadContext & { readonly caseId: "CORE-02" }): Promise<CoreContractFacts>;
}

export interface AwakenReadinessReader {
  readSwap(context: LiveCaseReadContext & { readonly caseId: "AWAKEN-01" }): Promise<AwakenSwapFacts>;
}

export interface DaoReadinessReader {
  readProposalCreate(context: LiveCaseReadContext & { readonly caseId: "DAO-01" }): Promise<DaoProposalCreateFacts>;
  readVote(context: LiveCaseReadContext & { readonly caseId: "DAO-02" }): Promise<DaoVoteFacts>;
}

export interface NftReadinessReader {
  readCollectionCreate(context: LiveCaseReadContext & { readonly caseId: "NFT-01" }): Promise<NftCollectionCreateFacts>;
  readItemCreate(context: LiveCaseReadContext & { readonly caseId: "NFT-02" }): Promise<NftItemCreateFacts>;
  readListing(context: LiveCaseReadContext & { readonly caseId: "NFT-03" }): Promise<NftListingGateFacts>;
  readPurchase(context: LiveCaseReadContext & { readonly caseId: "NFT-04" }): Promise<NftPurchaseFacts>;
  readTransfer(context: LiveCaseReadContext & { readonly caseId: "NFT-05" }): Promise<NftTransferFacts>;
}

export interface TokenReadinessReader {
  readQuote(context: LiveCaseReadContext & { readonly caseId: "TOKEN-01" }): Promise<TokenQuoteGateFacts>;
  readSeedPurchase(context: LiveCaseReadContext & { readonly caseId: "TOKEN-02" }): Promise<TokenSeedPurchaseFacts>;
  readCreate(context: LiveCaseReadContext & { readonly caseId: "TOKEN-03" }): Promise<TokenCreateFacts>;
  readIssue(context: LiveCaseReadContext & { readonly caseId: "TOKEN-04" }): Promise<TokenIssueFacts>;
}

export interface LiveCaseReadinessReaders {
  readonly core: CoreReadinessReader;
  readonly awaken: AwakenReadinessReader;
  readonly dao: DaoReadinessReader;
  readonly nft: NftReadinessReader;
  readonly token: TokenReadinessReader;
}

export interface LiveCaseReadinessServiceOptions {
  readonly pageSize?: number;
  readonly providerTimeoutMs?: number;
}

export interface LiveCaseReadinessEvaluation {
  readonly caseId: LiveCaseId;
  readonly result: LiveCaseReadinessResult;
  readonly tokenQuoteBinding?: TokenQuoteBinding;
}

export interface EvaluateLiveCaseRequest {
  readonly caseId: string;
  readonly evaluatedAt: string;
}

type CaseReader = (context: LiveCaseReadContext) => Promise<LiveCaseFacts>;

export class LiveCaseReadinessService {
  private readonly options: Required<LiveCaseReadinessServiceOptions>;
  private readonly readerByCaseId: Readonly<Record<LiveCaseId, CaseReader>>;

  constructor(readers: LiveCaseReadinessReaders, options: LiveCaseReadinessServiceOptions = {}) {
    this.options = validateOptions({ ...defaultOptions, ...options });
    this.readerByCaseId = Object.freeze({
      "CORE-01": async (context) => await readers.core.readTransfer(asContext(context, "CORE-01")),
      "CORE-02": async (context) => await readers.core.readHarmlessContract(asContext(context, "CORE-02")),
      "AWAKEN-01": async (context) => await readers.awaken.readSwap(asContext(context, "AWAKEN-01")),
      "DAO-01": async (context) => await readers.dao.readProposalCreate(asContext(context, "DAO-01")),
      "DAO-02": async (context) => await readers.dao.readVote(asContext(context, "DAO-02")),
      "NFT-01": async (context) => await readers.nft.readCollectionCreate(asContext(context, "NFT-01")),
      "NFT-02": async (context) => await readers.nft.readItemCreate(asContext(context, "NFT-02")),
      "NFT-03": async (context) => await readers.nft.readListing(asContext(context, "NFT-03")),
      "NFT-04": async (context) => await readers.nft.readPurchase(asContext(context, "NFT-04")),
      "NFT-05": async (context) => await readers.nft.readTransfer(asContext(context, "NFT-05")),
      "TOKEN-01": async (context) => await readers.token.readQuote(asContext(context, "TOKEN-01")),
      "TOKEN-02": async (context) => await readers.token.readSeedPurchase(asContext(context, "TOKEN-02")),
      "TOKEN-03": async (context) => await readers.token.readCreate(asContext(context, "TOKEN-03")),
      "TOKEN-04": async (context) => await readers.token.readIssue(asContext(context, "TOKEN-04"))
    });
  }

  async evaluate(request: EvaluateLiveCaseRequest): Promise<LiveCaseReadinessEvaluation> {
    const caseId = requireCaseId(request.caseId);
    requireUtc(request.evaluatedAt);
    const context: LiveCaseReadContext = Object.freeze({
      caseId,
      evaluatedAt: request.evaluatedAt,
      pageSize: this.options.pageSize,
      timeoutMs: this.options.providerTimeoutMs,
      signal: AbortSignal.timeout(this.options.providerTimeoutMs)
    });

    let facts: LiveCaseFacts;
    try {
      facts = await readWithAbort(this.readerByCaseId[caseId](context), context.signal);
    } catch {
      return { caseId, result: blocked("ENDPOINT") };
    }
    if (facts.binding.caseId !== caseId || facts.binding.evaluatedAt !== request.evaluatedAt) {
      return { caseId, result: blocked("CASE_IDENTITY") };
    }

    const result = evaluateLiveCaseReadiness(facts);
    if (caseId === "TOKEN-01" && facts.classification === "TOKEN_QUOTE" && result.status === "READY") {
      const tokenQuoteBinding = createTokenQuoteBinding(facts);
      return tokenQuoteBinding === undefined ? { caseId, result: blocked("STABLE_QUOTE") } : {
        caseId,
        result,
        tokenQuoteBinding
      };
    }
    return { caseId, result };
  }

  async evaluateAll(request: { readonly evaluatedAt: string }): Promise<readonly LiveCaseReadinessEvaluation[]> {
    const results: LiveCaseReadinessEvaluation[] = [];
    for (const { caseId } of LIVE_CASE_CATALOG) {
      results.push(await this.evaluate({ caseId, evaluatedAt: request.evaluatedAt }));
    }
    return Object.freeze(results);
  }
}

function validateOptions(options: Required<LiveCaseReadinessServiceOptions>): Required<LiveCaseReadinessServiceOptions> {
  if (!Number.isInteger(options.pageSize) || options.pageSize < 1 || options.pageSize > maxPageSize) {
    throw new LiveCaseReadinessServiceError(
      "LIVE_READINESS_OPTIONS_INVALID",
      `Readiness page size must be between 1 and ${maxPageSize}`
    );
  }
  if (
    !Number.isInteger(options.providerTimeoutMs) ||
    options.providerTimeoutMs < 1 ||
    options.providerTimeoutMs > maxProviderTimeoutMs
  ) {
    throw new LiveCaseReadinessServiceError(
      "LIVE_READINESS_OPTIONS_INVALID",
      `Readiness provider timeout must be between 1 and ${maxProviderTimeoutMs} milliseconds`
    );
  }
  return Object.freeze(options);
}

function requireCaseId(value: string): LiveCaseId {
  if (!liveCaseIds.has(value)) {
    throw new LiveCaseReadinessServiceError("LIVE_CASE_UNKNOWN", "Unknown live acceptance case ID");
  }
  return value as LiveCaseId;
}

function requireUtc(value: string): void {
  const timestamp = Date.parse(value);
  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[.]\d{3}Z$/u.test(value) ||
    !Number.isFinite(timestamp) ||
    new Date(timestamp).toISOString() !== value
  ) {
    throw new LiveCaseReadinessServiceError(
      "LIVE_READINESS_TIMESTAMP_INVALID",
      "Readiness evaluation time must be an exact UTC timestamp"
    );
  }
}

function asContext<CaseId extends LiveCaseId>(
  context: LiveCaseReadContext,
  caseId: CaseId
): LiveCaseReadContext & { readonly caseId: CaseId } {
  if (context.caseId !== caseId) {
    throw new LiveCaseReadinessServiceError("LIVE_CASE_UNKNOWN", "Live case reader binding is inconsistent");
  }
  return context as LiveCaseReadContext & { readonly caseId: CaseId };
}

function blocked(prerequisiteCode: LiveCasePrerequisiteCode): LiveCaseReadinessResult {
  return Object.freeze({
    status: "BLOCKED_EXTERNAL",
    prerequisiteCode,
    nextAction: livePrerequisiteNextAction(prerequisiteCode)
  });
}

async function readWithAbort<Result>(operation: Promise<Result>, signal: AbortSignal): Promise<Result> {
  if (signal.aborted) throw signal.reason;
  return await new Promise<Result>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    operation.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}
