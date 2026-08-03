import type { ChainId } from "../schemas/common.js";
import type { RiskLevel } from "../db/schema.js";
import { toRawAmount } from "./amount.js";

export interface RiskPolicyConfig {
  allowedChains: readonly ChainId[];
  allowedSymbols: readonly string[];
  maxSingleTransferHuman: string;
  maxDailyTransferHuman: string;
  approvalTtlSeconds: number;
  memoPrefix: string;
  allowHighRiskOperations: boolean;
}

export interface TransferRiskInput {
  chainId: ChainId;
  symbol: string;
  humanAmount: string;
  rawAmount: string;
  decimals: number;
  toAddress: string;
}

export interface RiskPolicyDecision {
  allowed: boolean;
  riskLevel: RiskLevel;
  reasons: string[];
  approvalTtlSeconds: number;
  memoPrefix: string;
}

export const defaultRiskPolicyConfig: RiskPolicyConfig = {
  allowedChains: ["AELF", "tDVV"],
  allowedSymbols: ["ELF"],
  maxSingleTransferHuman: "5",
  maxDailyTransferHuman: "20",
  approvalTtlSeconds: 300,
  memoPrefix: "nyxid:",
  allowHighRiskOperations: false
};

export class RiskPolicy {
  constructor(private readonly config: RiskPolicyConfig = defaultRiskPolicyConfig) {}

  evaluateTransfer(input: TransferRiskInput): RiskPolicyDecision {
    const reasons: string[] = [];
    const symbol = input.symbol.trim().toUpperCase();

    if (!this.config.allowedChains.includes(input.chainId)) {
      reasons.push(`CHAIN_NOT_ALLOWED:${input.chainId}`);
    }
    if (!this.config.allowedSymbols.includes(symbol)) {
      reasons.push(`SYMBOL_NOT_ALLOWED:${symbol}`);
    }

    const rawAmount = BigInt(input.rawAmount);
    const maxSingleRaw = BigInt(toRawAmount(this.config.maxSingleTransferHuman, input.decimals));
    const maxDailyRaw = BigInt(toRawAmount(this.config.maxDailyTransferHuman, input.decimals));

    if (rawAmount > maxSingleRaw) {
      reasons.push("SINGLE_TRANSFER_LIMIT_EXCEEDED");
    }
    if (rawAmount > maxDailyRaw) {
      reasons.push("DAILY_TRANSFER_LIMIT_EXCEEDED");
    }
    if (!this.config.allowHighRiskOperations && isKnownExchangeOnDappChain(input.chainId, input.toAddress)) {
      reasons.push("EXCHANGE_TRANSFER_FROM_DAPP_CHAIN_DENIED");
    }

    return {
      allowed: reasons.length === 0,
      riskLevel: reasons.length === 0 ? classifyAllowedTransfer(rawAmount, maxSingleRaw) : "FORBIDDEN",
      reasons,
      approvalTtlSeconds: this.config.approvalTtlSeconds,
      memoPrefix: this.config.memoPrefix
    };
  }
}

function classifyAllowedTransfer(rawAmount: bigint, maxSingleRaw: bigint): RiskLevel {
  return rawAmount * 2n > maxSingleRaw ? "MEDIUM" : "LOW";
}

function isKnownExchangeOnDappChain(chainId: ChainId, toAddress: string): boolean {
  return chainId === "tDVV" && /exchange/i.test(toAddress);
}
