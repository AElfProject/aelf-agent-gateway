import type { EforestAdapter } from "./eforest-adapter.js";
import type {
  ConfirmedSeedEvidence,
  NftSeedWorkflowReader
} from "../services/nft-write-service.js";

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
    private readonly evidenceSource: NftSeedEvidenceSource
  ) {}

  async getQuote(input: { symbol: string }) {
    return await this.quoteReader.getNftCollectionSeedQuote(input);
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
