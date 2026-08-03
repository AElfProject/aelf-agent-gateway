import type { FastifyInstance } from "fastify";
import type { GatewayWriteMode } from "../config/write-mode.js";
import { GatewayHttpError } from "../schemas/errors.js";

const guardedMutationRoutes = new Set([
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
  "POST /approvals/:approvalId/decision"
]);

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
