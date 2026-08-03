import { describe, expect, it } from "vitest";
import { PortkeyCaAdapter, type PortkeyCaRecoverWalletInput } from "../../src/adapters/portkey-ca-adapter.js";
import type { GatewayPolicyConfig } from "../../src/config/policy.js";
import type { ApprovalSummary } from "../../src/services/approval-service.js";
import { renderApprovalPage } from "../../src/ui/approval-page.js";

const caHash = "a".repeat(64);
const caAddress = "ELF_CAREDACTIONBASE_AELF";

describe("CA operation redaction boundary", () => {
  it("rejects secret-bearing CA provider operation responses without leaking raw material", async () => {
    const adapter = new PortkeyCaAdapter(enabledPolicy, {
      async createWallet() {
        return {};
      },
      async recoverWallet() {
        return {
          txId: "e".repeat(64),
          status: "SENT",
          rawSignedTransaction: "raw-ca-signed-transaction-secret"
        };
      }
    });

    await expect(adapter.recoverWallet(recoverInput)).rejects.toMatchObject({
      code: "CA_PROVIDER_SECRET_EXPOSURE",
      message: "CA provider response contains secret material"
    });
    await expect(adapter.recoverWallet(recoverInput)).rejects.not.toThrow(/raw-ca-signed-transaction-secret/u);
  });

  it("redacts secret-looking CA approval text before rendering local HTML", () => {
    const page = renderApprovalPage({
      approvalId: "appr_ca_redaction",
      prepareId: "prep_ca_redaction",
      status: "PENDING",
      expiresAt: "2030-01-01T00:05:00.000Z",
      riskLevel: "CRITICAL",
      chainId: "AELF",
      walletId: "wlt_ca_redaction",
      summary: {
        prepareId: "prep_ca_redaction",
        approvalId: "appr_ca_redaction",
        operation: "CA_RECOVER",
        status: "PENDING_APPROVAL",
        walletId: "wlt_ca_redaction",
        from: "ELF_CAREDACTIONBASE_AELF",
        caHash,
        caAddress,
        chainId: "AELF",
        riskLevel: "CRITICAL",
        payloadHash: "b".repeat(64),
        approvalRequired: true,
        approvalUrl: "http://127.0.0.1:8787/approvals/appr_ca_redaction",
        expiresAt: "2030-01-01T00:05:00.000Z",
        recoverTarget: {
          type: "manager",
          identifier: "<script>Bearer ca-ui-secret-123456789</script>"
        },
        preview: {
          operation: "CA_RECOVER",
          chainId: "AELF",
          payloadHash: "b".repeat(64),
          riskLevel: "CRITICAL",
          expiresAt: "2030-01-01T00:05:00.000Z",
          summary: {
            caHash,
            caAddress,
            recoverTarget: {
              type: "manager",
              identifier: "<script>Bearer ca-ui-secret-123456789</script>"
            }
          }
        }
      }
    } satisfies ApprovalSummary);

    expect(page).toContain("CA Recover Approval");
    expect(page).toContain("[REDACTED]");
    expect(page).toContain(caHash);
    expect(page).not.toContain("<script>");
    expect(page).not.toContain("ca-ui-secret");
  });
});

const enabledPolicy: GatewayPolicyConfig = {
  requireGatewayBearerToken: false,
  portkeyCaEnabled: true,
  portkeyCaRecoveryEnabled: true,
  portkeyCaGuardianMutationEnabled: true,
  contractWriteEnabled: false,
  contractWriteAllowlist: [],
  storageBackend: "sqlite"
};

const recoverInput: PortkeyCaRecoverWalletInput = {
  prepareId: "prep_ca_redaction",
  storageRef: "portkey-ca://wallets/redaction",
  operation: "CA_RECOVER",
  ownerNyxUserId: "nyx_ca_redaction",
  walletId: "wlt_ca_redaction",
  chainId: "AELF",
  fromAddress: "ELF_CAREDACTIONBASE_AELF",
  caHash,
  caAddress,
  recoverTarget: {
    type: "manager",
    identifier: "ELF_CAREDACTIONMANAGER_AELF"
  }
};
