import type { FastifyInstance, FastifyRequest } from "fastify";
import type { GatewayConfig } from "../schemas/common.js";
import { GatewayHttpError } from "../schemas/errors.js";
import { hasAdminAccess, NyxIdentityService, type NyxIdentityContext } from "../services/nyx-identity-service.js";

declare module "fastify" {
  interface FastifyRequest {
    identity?: NyxIdentityContext;
  }
}

const publicPathPrefixes = ["/health", "/openapi.json", "/docs"] as const;

export async function registerAuthPlugin(
  app: FastifyInstance,
  config: GatewayConfig,
  identityService: NyxIdentityService
): Promise<void> {
  app.decorateRequest("identity");

  app.addHook("onRequest", async (request) => {
    if (isPublicPath(request.url)) {
      request.identity = identityService.anonymous();
      return;
    }

    if (config.gatewayBearerToken === undefined) {
      throw new GatewayHttpError("Gateway bearer token is not configured", {
        code: "UNAUTHORIZED",
        statusCode: 401,
        retriable: false
      });
    }

    const authorization = request.headers.authorization;
    const expected = `Bearer ${config.gatewayBearerToken}`;

    if (authorization !== expected) {
      throw new GatewayHttpError("Gateway bearer token is required", {
        code: "UNAUTHORIZED",
        statusCode: 401,
        retriable: false
      });
    }

    request.identity = await identityService.authenticate(request.headers);
  });
}

export function requireUser(request: FastifyRequest): NyxIdentityContext {
  if (request.identity?.userId === undefined) {
    throw new GatewayHttpError("NyxID user identity is required", {
      code: "UNAUTHORIZED",
      statusCode: 401,
      retriable: false
    });
  }

  return request.identity;
}

export function requireAdmin(request: FastifyRequest): NyxIdentityContext {
  const identity = requireUser(request);

  if (!hasAdminAccess(identity)) {
    throw new GatewayHttpError("Verified NyxID administrator subject is required", {
      code: "FORBIDDEN",
      statusCode: 403,
      retriable: false
    });
  }

  return identity;
}

function isPublicPath(path: string): boolean {
  return publicPathPrefixes.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}
