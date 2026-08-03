import type { FastifyInstance } from "fastify";
import type {
  SendCaChallengeInput,
  StartCaAuthorizationInput,
  SubmitCaGuardianProofInput
} from "../domain/ca-auth-session.js";
import { requireUser } from "../plugins/auth.js";
import {
  caAuthChallengeResponses,
  caAuthSessionParamsSchema,
  caAuthSessionResponses,
  caAuthStartResponses,
  sendCaChallengeBodySchema,
  startCaAuthBodySchema,
  submitCaProofBodySchema
} from "../schemas/ca-auth.js";
import { setAuditMetadata } from "../services/audit-service.js";
import type { CaAuthService } from "../services/ca-auth-service.js";

interface CaAuthSessionParams {
  sessionId: string;
}

export async function registerCaAuthRoutes(
  app: FastifyInstance,
  caAuthService: CaAuthService
): Promise<void> {
  app.post(
    "/ca/auth/sessions",
    {
      schema: {
        tags: ["ca-auth"],
        operationId: "startAelfCaAuthorization",
        summary: "Start an owner-scoped CA authorization session bound to a curated target.",
        security: [{ GatewayBearerAuth: [] }],
        body: startCaAuthBodySchema,
        response: caAuthStartResponses
      }
    },
    async (request, reply) => {
      const identity = requireUser(request);
      const outcome = await caAuthService.start(
        identity,
        request.body as StartCaAuthorizationInput
      );
      setAuditMetadata(request, { riskLevel: "MEDIUM" });
      return await reply.code(outcome.statusCode).send(outcome.body);
    }
  );

  app.post(
    "/ca/auth/sessions/:sessionId/challenges",
    {
      schema: {
        tags: ["ca-auth"],
        operationId: "sendAelfCaChallenge",
        summary: "Send a single CA guardian challenge through the isolated provider worker.",
        security: [{ GatewayBearerAuth: [] }],
        params: caAuthSessionParamsSchema,
        body: sendCaChallengeBodySchema,
        response: caAuthChallengeResponses
      }
    },
    async (request, reply) => {
      const identity = requireUser(request);
      const params = request.params as CaAuthSessionParams;
      const result = await caAuthService.sendChallenge(
        identity,
        params.sessionId,
        request.body as SendCaChallengeInput
      );
      setAuditMetadata(request, { riskLevel: "HIGH" });
      return await reply.code(202).send(result);
    }
  );

  app.post(
    "/ca/auth/sessions/:sessionId/proofs",
    {
      schema: {
        tags: ["ca-auth"],
        operationId: "submitAelfCaGuardianProof",
        summary: "Submit one write-only guardian proof to an existing CA authorization session.",
        security: [{ GatewayBearerAuth: [] }],
        params: caAuthSessionParamsSchema,
        body: submitCaProofBodySchema,
        response: caAuthSessionResponses
      }
    },
    async (request) => {
      const identity = requireUser(request);
      const params = request.params as CaAuthSessionParams;
      const result = await caAuthService.submitProof(
        identity,
        params.sessionId,
        request.body as SubmitCaGuardianProofInput
      );
      setAuditMetadata(request, { riskLevel: "HIGH" });
      return result;
    }
  );

  app.get(
    "/ca/auth/sessions/:sessionId",
    {
      schema: {
        tags: ["ca-auth"],
        operationId: "getAelfCaAuthorizationStatus",
        summary: "Get owner-scoped public CA authorization status.",
        security: [{ GatewayBearerAuth: [] }],
        params: caAuthSessionParamsSchema,
        response: caAuthSessionResponses
      }
    },
    async (request) => {
      const identity = requireUser(request);
      const params = request.params as CaAuthSessionParams;
      return await caAuthService.get(identity, params.sessionId);
    }
  );
}
