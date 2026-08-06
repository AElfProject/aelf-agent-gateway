import type { FastifyInstance } from "fastify";
import type { GatewayWriteMode } from "../config/write-mode.js";
import { GatewayHttpError } from "../schemas/errors.js";

export const guardedMutationRouteKeys = Object.freeze([
  "POST /wallets",
  "POST /wallets/:walletId/active",
  "POST /ca/auth/sessions",
  "POST /ca/auth/sessions/:sessionId/challenges",
  "POST /ca/auth/sessions/:sessionId/proofs",
  "POST /transfers/prepare",
  "POST /transfers/send",
  "POST /contracts/write/prepare",
  "POST /contracts/write/send",
  "POST /ca/recover/prepare",
  "POST /ca/recover/send",
  "POST /ca/guardians/prepare",
  "POST /ca/guardians/send",
  "POST /approvals/:approvalId",
  "POST /approvals/:approvalId/decision",
  "POST /defi/awaken/swaps/prepare",
  "POST /defi/awaken/swaps/send",
  "POST /dao/proposals/prepare",
  "POST /dao/proposals/send",
  "POST /dao/votes/prepare",
  "POST /dao/votes/send",
  "POST /nfts/collections/prepare",
  "POST /nfts/collections/send",
  "POST /nfts/items/prepare",
  "POST /nfts/items/send",
  "POST /nfts/listings/prepare",
  "POST /nfts/listings/send",
  "POST /nfts/purchases/prepare",
  "POST /nfts/purchases/send",
  "POST /nfts/transfers/prepare",
  "POST /nfts/transfers/send",
  "POST /tokens/seeds/purchase/prepare",
  "POST /tokens/seeds/purchase/send",
  "POST /tokens/create/prepare",
  "POST /tokens/create/send",
  "POST /tokens/issues/prepare",
  "POST /tokens/issues/send"
] as const);

const guardedMutationRoutes: ReadonlySet<string> = new Set(guardedMutationRouteKeys);

export async function registerWriteModePlugin(
  app: FastifyInstance,
  mode: GatewayWriteMode
): Promise<void> {
  app.addHook("onRequest", async (request) => {
    if (mode === "enabled") {
      return;
    }

    const routeKey = `${request.method} ${request.routeOptions.url}`;
    if (guardedMutationRoutes.has(routeKey)) {
      throw new GatewayHttpError("Gateway writes are temporarily disabled", {
        code: "WRITES_DISABLED",
        statusCode: 423,
        retriable: false
      });
    }
  });
}
