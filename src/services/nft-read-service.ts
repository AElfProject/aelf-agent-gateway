import type {
  EforestAdapter,
  EforestCollection,
  EforestItem,
  EforestMarketDetail,
  EforestPriceQuote
} from "../adapters/eforest-adapter.js";
import type { ChainId } from "../schemas/common.js";
import { GatewayHttpError } from "../schemas/errors.js";
import { callProvider, normalizeChainId, normalizePositiveDecimal, normalizeTokenSymbol } from "./awaken-read-service.js";

export class NftReadService {
  constructor(private readonly adapter: EforestAdapter) {}

  async getCollection(input: { chainId: ChainId; symbol: string }): Promise<EforestCollection> {
    return await callProvider(() =>
      this.adapter.getCollection({ chainId: normalizeChainId(input.chainId), symbol: normalizeNftSymbol(input.symbol) })
    );
  }

  async getItem(input: { chainId: ChainId; symbol: string }): Promise<EforestItem> {
    return await callProvider(() =>
      this.adapter.getItem({ chainId: normalizeChainId(input.chainId), symbol: normalizeNftSymbol(input.symbol) })
    );
  }

  async getMarketDetail(input: { chainId: ChainId; symbol: string }): Promise<EforestMarketDetail> {
    return await callProvider(() =>
      this.adapter.getMarketDetail({ chainId: normalizeChainId(input.chainId), symbol: normalizeNftSymbol(input.symbol) })
    );
  }

  async getPriceQuote(input: {
    chainId: ChainId;
    symbol: string;
    quantity?: string;
    paymentSymbol?: string;
  }): Promise<EforestPriceQuote> {
    const normalized = {
      chainId: normalizeChainId(input.chainId),
      symbol: normalizeNftSymbol(input.symbol),
      quantity: normalizePositiveDecimal(input.quantity ?? "1", "quantity")
    } as { chainId: ChainId; symbol: string; quantity: string; paymentSymbol?: string };
    if (input.paymentSymbol !== undefined) {
      normalized.paymentSymbol = normalizeTokenSymbol(input.paymentSymbol, "paymentSymbol");
    }
    return await callProvider(() => this.adapter.getPriceQuote(normalized));
  }
}

function normalizeNftSymbol(value: string): string {
  const symbol = value.trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9]{0,15}-[0-9]{1,16}$/u.test(symbol)) {
    throw new GatewayHttpError("NFT symbol is invalid", {
      code: "INVALID_DOMAIN_READ",
      statusCode: 400,
      retriable: false
    });
  }
  return symbol;
}
