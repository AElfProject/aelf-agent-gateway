import type { FastifyInstance } from "fastify";
import type { GatewayWriteDomain, GatewayWriteMode } from "../config/write-mode.js";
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
  "POST /dao/organizations/prepare",
  "POST /dao/organizations/send",
  "POST /dao/proposals/prepare",
  "POST /dao/proposals/send",
  "POST /dao/votes/prepare",
  "POST /dao/votes/send",
  "POST /nfts/collections/prepare",
  "POST /nfts/collections/seeds/purchase/prepare",
  "POST /nfts/collections/seeds/purchase/send",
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

const sharedMutationRoutes = new Set<string>([
  "POST /approvals/:approvalId",
  "POST /approvals/:approvalId/decision"
]);

const providerMutationDomains: Readonly<Record<string, GatewayWriteDomain>> = Object.freeze({
  "POST /defi/awaken/swaps/prepare": "AWAKEN",
  "POST /defi/awaken/swaps/send": "AWAKEN",
  "POST /dao/organizations/prepare": "DAO",
  "POST /dao/organizations/send": "DAO",
  "POST /dao/proposals/prepare": "DAO",
  "POST /dao/proposals/send": "DAO",
  "POST /dao/votes/prepare": "DAO",
  "POST /dao/votes/send": "DAO",
  "POST /nfts/collections/prepare": "EFOREST",
  "POST /nfts/collections/seeds/purchase/prepare": "EFOREST",
  "POST /nfts/collections/seeds/purchase/send": "EFOREST",
  "POST /nfts/collections/send": "EFOREST",
  "POST /nfts/items/prepare": "EFOREST",
  "POST /nfts/items/send": "EFOREST",
  "POST /nfts/listings/prepare": "EFOREST",
  "POST /nfts/listings/send": "EFOREST",
  "POST /nfts/purchases/prepare": "EFOREST",
  "POST /nfts/purchases/send": "EFOREST",
  "POST /nfts/transfers/prepare": "EFOREST",
  "POST /nfts/transfers/send": "EFOREST",
  "POST /tokens/seeds/purchase/prepare": "EFOREST",
  "POST /tokens/seeds/purchase/send": "EFOREST",
  "POST /tokens/create/prepare": "EFOREST",
  "POST /tokens/create/send": "EFOREST",
  "POST /tokens/issues/prepare": "EFOREST",
  "POST /tokens/issues/send": "EFOREST"
});

export async function registerWriteModePlugin(
  app: FastifyInstance,
  mode: GatewayWriteMode,
  activeDomain?: GatewayWriteDomain | null
): Promise<void> {
  app.addHook("onRequest", async (request) => {
    const routeKey = `${request.method} ${request.routeOptions.url}`;
    if (!guardedMutationRoutes.has(routeKey)) return;
    const routeDomain = providerMutationDomains[routeKey] ?? "CORE";
    const allowed = mode === "enabled" && (
      activeDomain === undefined ||
      (activeDomain !== null && (sharedMutationRoutes.has(routeKey) || routeDomain === activeDomain))
    );
    if (!allowed) {
      throw new GatewayHttpError("Gateway writes are temporarily disabled", {
        code: "WRITES_DISABLED",
        statusCode: 423,
        retriable: false
      });
    }
  });
}
