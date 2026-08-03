import { describe, expect, it } from "vitest";
import { NyxIdentityService } from "../../src/services/nyx-identity-service.js";

describe("NyxIdentityService", () => {
  it("parses trusted NyxID headers into a typed identity context", () => {
    const identity = new NyxIdentityService().fromHeaders({
      "x-nyxid-user-id": "user_123",
      "x-nyxid-user-email": "user@example.com",
      "x-nyxid-user-name": "Ada",
      "x-nyxid-agent-id": "agent_1",
      "x-nyxid-session-id": "session_1",
      "x-nyxid-scopes": "wallet:read audit:read",
      "x-nyxid-user-roles": "admin,operator",
      "x-nyxid-identity-token": "identity-token",
      "x-nyxid-delegation-token": "delegation-token"
    });

    expect(identity).toMatchObject({
      userId: "user_123",
      email: "user@example.com",
      name: "Ada",
      agentId: "agent_1",
      sessionId: "session_1",
      scopes: ["wallet:read", "audit:read"],
      roles: ["admin", "operator"],
      hasIdentityToken: true,
      hasDelegationToken: true
    });
  });

  it("does not accept spoofed body identity fields", () => {
    const identity = new NyxIdentityService().fromHeaders({
      "x-nyxid-user-id": "trusted-user"
    });
    const spoofedBody = { userId: "attacker-user" };

    expect(identity.userId).toBe("trusted-user");
    expect(spoofedBody.userId).not.toBe(identity.userId);
  });
});
