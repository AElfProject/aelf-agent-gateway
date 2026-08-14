import type {
  EforestAdapter,
  EforestNftCollectionSeedQuote
} from "./eforest-adapter.js";
import { computeEforestNftSeedQuoteDigest } from "./eforest-adapter.js";
import { GatewayHttpError } from "../schemas/errors.js";
import type {
  ConfirmedSeedEvidence,
  NftSeedWorkflowReader
} from "../services/nft-write-service.js";

export interface NftSeedReaderOptions {
  now?: () => Date;
}

export interface NftSeedEvidenceSource {
  resolveConfirmedNftSeed(input: Parameters<NftSeedWorkflowReader["resolveConfirmedSeed"]>[0]):
    Promise<ConfirmedSeedEvidence>;
  resolveSyncedNftCollection(
    input: Parameters<NftSeedWorkflowReader["resolveSyncedCollection"]>[0]
  ): ReturnType<NftSeedWorkflowReader["resolveSyncedCollection"]>;
}

/** Read-only composition boundary for NFT SEED quote and confirmed public-chain evidence. */
export class NftSeedReader implements NftSeedWorkflowReader {
  constructor(
    private readonly quoteReader: Pick<EforestAdapter, "getNftCollectionSeedQuote">,
    private readonly evidenceSource: NftSeedEvidenceSource,
    private readonly options: NftSeedReaderOptions = {}
  ) {}

  async getQuote(
    input: Parameters<NftSeedWorkflowReader["getQuote"]>[0]
  ): Promise<EforestNftCollectionSeedQuote> {
    if (input.expectedQuoteDigest === undefined && input.expectedQuote === undefined) {
      return await this.quoteReader.getNftCollectionSeedQuote({ symbol: input.symbol });
    }
    if (input.expectedQuoteDigest === undefined || input.expectedQuote === undefined) {
      throw quoteChanged("NFT collection SEED expected quote facts and digest are required");
    }

    const issued = validateExpectedQuote(input.expectedQuote, input.symbol, input.expectedQuoteDigest);
    const now = (this.options.now?.() ?? new Date()).getTime();
    const expiresAt = Date.parse(issued.expiresAt);
    const quotedAt = Date.parse(issued.quotedAt);
    if (!Number.isFinite(now) || !Number.isFinite(quotedAt) || !Number.isFinite(expiresAt)) {
      throw quoteChanged("NFT collection SEED issued quote clock is invalid");
    }
    if (quotedAt > now || expiresAt <= quotedAt || expiresAt <= now) {
      throw quoteChanged("NFT collection SEED issued quote has expired");
    }

    const refreshed = await this.quoteReader.getNftCollectionSeedQuote({ symbol: input.symbol });
    if (!sameExecutionTerms(issued, refreshed)) {
      throw quoteChanged("NFT collection SEED quote changed before prepare");
    }
    return issued;
  }

  async resolveConfirmedSeed(
    input: Parameters<NftSeedWorkflowReader["resolveConfirmedSeed"]>[0]
  ): Promise<ConfirmedSeedEvidence> {
    return await this.evidenceSource.resolveConfirmedNftSeed(input);
  }

  async resolveSyncedCollection(
    input: Parameters<NftSeedWorkflowReader["resolveSyncedCollection"]>[0]
  ) {
    return await this.evidenceSource.resolveSyncedNftCollection(input);
  }
}

function validateExpectedQuote(
  quote: EforestNftCollectionSeedQuote,
  symbol: string,
  digest: string
): EforestNftCollectionSeedQuote {
  const expectedKeys = [
    "assetType",
    "available",
    "contractSetHash",
    "expiresAt",
    "price",
    "priceRaw",
    "priceSymbol",
    "providerTokenType",
    "quoteDigest",
    "quotedAt",
    "symbol"
  ];
  if (
    Object.keys(quote).sort().join("\0") !== expectedKeys.sort().join("\0") ||
    quote.assetType !== "NFT_COLLECTION" ||
    quote.providerTokenType !== "NFT" ||
    quote.symbol !== symbol ||
    quote.quoteDigest !== digest
  ) {
    throw quoteChanged("NFT collection SEED expected quote identity or digest has changed");
  }
  const { quoteDigest: _quoteDigest, ...digestInput } = quote;
  if (computeEforestNftSeedQuoteDigest(digestInput) !== digest) {
    throw quoteChanged("NFT collection SEED expected quote digest is invalid");
  }
  return Object.freeze({ ...quote });
}

function sameExecutionTerms(
  issued: EforestNftCollectionSeedQuote,
  refreshed: EforestNftCollectionSeedQuote
): boolean {
  return issued.assetType === refreshed.assetType &&
    issued.providerTokenType === refreshed.providerTokenType &&
    issued.symbol === refreshed.symbol &&
    issued.available === refreshed.available &&
    issued.priceSymbol === refreshed.priceSymbol &&
    issued.price === refreshed.price &&
    issued.priceRaw === refreshed.priceRaw &&
    issued.contractSetHash === refreshed.contractSetHash;
}

function quoteChanged(message: string): GatewayHttpError {
  return new GatewayHttpError(message, {
    code: "NFT_SEED_QUOTE_MISMATCH",
    statusCode: 409
  });
}
