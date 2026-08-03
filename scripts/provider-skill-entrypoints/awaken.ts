import {
  getLiquidityPositions,
  getPair,
  getQuote
} from "../../node_modules/@awaken-finance/agent-kit/src/core/query.ts";
import {
  runWithAwakenViewInvoker,
  type AwakenViewInvoker
} from "gateway:awaken-read-runtime";

export function getAwakenSwapQuote(
  config: Parameters<typeof getQuote>[0],
  params: Parameters<typeof getQuote>[1],
  viewInvoker: AwakenViewInvoker
) {
  return runWithAwakenViewInvoker(viewInvoker, () => getQuote(config, params));
}

export function getAwakenPair(
  config: Parameters<typeof getPair>[0],
  params: Parameters<typeof getPair>[1]
) {
  return getPair(config, params);
}

export function getAwakenLiquidityPositions(
  config: Parameters<typeof getLiquidityPositions>[0],
  params: Parameters<typeof getLiquidityPositions>[1],
  viewInvoker: AwakenViewInvoker
) {
  return runWithAwakenViewInvoker(viewInvoker, () => getLiquidityPositions(config, params));
}
