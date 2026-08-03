import type { ChainId } from "../db/schema.js";
import type {
  SumTxIntentRawAmountInput,
  TxIntentRepository
} from "../db/repositories/tx-intent-repository.js";
import type { AdvancedApprovalOperation, AdvancedApprovalSpendSnapshot } from "../domain/advanced-approval-policy.js";

export interface SpendHistoryInput {
  ownerNyxUserId: string;
  operation: AdvancedApprovalOperation;
  chainId: ChainId;
  symbol?: string;
  now: Date;
}

export class SpendHistoryService {
  constructor(private readonly txIntentRepository: TxIntentRepository) {}

  async getSpendSnapshot(input: SpendHistoryInput): Promise<AdvancedApprovalSpendSnapshot> {
    const dayStart = startOfUtcDay(input.now);
    const weekStart = startOfUtcWeek(input.now);

    const [dailyRaw, weeklyRaw] = await Promise.all([
      this.txIntentRepository.sumRawAmount(toSumInput(input, dayStart)),
      this.txIntentRepository.sumRawAmount(toSumInput(input, weekStart))
    ]);

    return { dailyRaw, weeklyRaw };
  }
}

function toSumInput(input: SpendHistoryInput, fromInclusive: Date): SumTxIntentRawAmountInput {
  const sumInput: SumTxIntentRawAmountInput = {
    ownerNyxUserId: input.ownerNyxUserId,
    chainId: input.chainId,
    createdAtFromInclusive: fromInclusive,
    createdAtToExclusive: input.now
  };

  if (input.symbol !== undefined) {
    sumInput.symbol = input.symbol;
  }

  return sumInput;
}

export function startOfUtcDay(value: Date): Date {
  return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()));
}

export function startOfUtcWeek(value: Date): Date {
  const dayStart = startOfUtcDay(value);
  const utcDay = dayStart.getUTCDay();
  const daysSinceMonday = utcDay === 0 ? 6 : utcDay - 1;
  return new Date(dayStart.getTime() - daysSinceMonday * 24 * 60 * 60 * 1_000);
}
