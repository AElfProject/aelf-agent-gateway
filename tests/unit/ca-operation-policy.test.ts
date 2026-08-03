import { describe, expect, it } from "vitest";
import { loadGatewayPolicyConfig } from "../../src/config/policy.js";
import {
  CaOperationPolicyError,
  assertCaOperationEnabled,
  assertCaOperationPublicPayload,
  caGuardianMutationActions,
  computeCaOperationPayloadHash,
  resolveCaWalletOperationMetadata,
  type CaRecoverPublicPayload
} from "../../src/domain/ca-operation.js";

const recoverPayload: CaRecoverPublicPayload = {
  operation: "CA_RECOVER",
  ownerNyxUserId: "nyx_alice",
  walletId: "wlt_ca_alice",
  chainId: "AELF",
  fromAddress: "ELF_ALICEBASE_AELF",
  caHash: "ca_hash_public_alice",
  caAddress: "ELF_ALICECA_AELF",
  recoverTarget: {
    type: "manager",
    identifier: "ELF_PUBLIC_MANAGER_AELF"
  },
  reason: "Owner-approved recovery"
};
const publicHash = "a".repeat(64);

describe("CA operation policy", () => {
  it("keeps recover and guardian mutation disabled by default and parses explicit gates", () => {
    const disabled = loadGatewayPolicyConfig({});

    expect(disabled.portkeyCaRecoveryEnabled).toBe(false);
    expect(disabled.portkeyCaGuardianMutationEnabled).toBe(false);
    expect(() => assertCaOperationEnabled(disabled, "CA_RECOVER")).toThrow(/CA_RECOVERY_DISABLED/u);
    expect(() => assertCaOperationEnabled(disabled, "CA_GUARDIAN_MUTATION")).toThrow(
      /CA_GUARDIAN_MUTATION_DISABLED/u
    );

    const enabled = loadGatewayPolicyConfig({
      PORTKEY_CA_RECOVERY_ENABLED: "true",
      PORTKEY_CA_GUARDIAN_MUTATION_ENABLED: "1"
    });

    expect(enabled.portkeyCaRecoveryEnabled).toBe(true);
    expect(enabled.portkeyCaGuardianMutationEnabled).toBe(true);
    expect(() => assertCaOperationEnabled(enabled, "CA_RECOVER")).not.toThrow();
    expect(() => assertCaOperationEnabled(enabled, "CA_GUARDIAN_MUTATION")).not.toThrow();
    expect(() => loadGatewayPolicyConfig({ PORTKEY_CA_RECOVERY_ENABLED: "sometimes" })).toThrow(
      /PORTKEY_CA_RECOVERY_ENABLED must be true, false, 1, or 0/u
    );
  });

  it("defines a narrow CA operation vocabulary and stable public payload hashes", () => {
    expect(caGuardianMutationActions).toEqual(["add", "update", "remove"]);
    expect(computeCaOperationPayloadHash(recoverPayload)).toMatch(/^[a-f0-9]{64}$/u);
    expect(
      computeCaOperationPayloadHash({
        ...recoverPayload,
        recoverTarget: {
          identifier: "ELF_PUBLIC_MANAGER_AELF",
          type: "manager"
        }
      })
    ).toBe(computeCaOperationPayloadHash(recoverPayload));
    expect(computeCaOperationPayloadHash({ ...recoverPayload, reason: "Different safe reason" })).not.toBe(
      computeCaOperationPayloadHash(recoverPayload)
    );
  });

  it("rejects secret-bearing CA operation payloads before persistence", () => {
    expect(() => assertCaOperationPublicPayload(recoverPayload)).not.toThrow();
    expect(() =>
      assertCaOperationPublicPayload({
        ...recoverPayload,
        ownerNyxUserId: "nyx_public_identity_123",
        caHash: publicHash,
        recoverTarget: {
          ...recoverPayload.recoverTarget,
          identifier: publicHash
        }
      })
    ).not.toThrow();
    expect(() =>
      assertCaOperationPublicPayload({
        operation: "CA_GUARDIAN_MUTATION",
        ownerNyxUserId: "nyx_alice",
        walletId: "wlt_ca_alice",
        chainId: "AELF",
        fromAddress: "ELF_ALICEBASE_AELF",
        caHash: publicHash,
        caAddress: "ELF_ALICECA_AELF",
        action: "add",
        guardian: {
          type: "email",
          identifier: publicHash,
          label: "Alice recovery guardian"
        }
      })
    ).not.toThrow();
    expect(() =>
      assertCaOperationPublicPayload({
        ...recoverPayload,
        recoverTarget: {
          ...recoverPayload.recoverTarget,
          verificationCode: "123456"
        }
      })
    ).toThrow(CaOperationPolicyError);
    expect(() =>
      assertCaOperationPublicPayload({
        ...recoverPayload,
        providerToken: "Bearer local-provider-token"
      })
    ).toThrow(/CA_OPERATION_SECRET_MATERIAL/u);
    expect(() =>
      assertCaOperationPublicPayload({
        ...recoverPayload,
        displayName: "public but not part of the canonical payload"
      })
    ).toThrow(/unsupported field/u);
  });

  it("requires CA wallet metadata before a CA operation can be prepared", () => {
    expect(
      resolveCaWalletOperationMetadata(
        {
          id: "wlt_ca_alice",
          walletType: "CA",
          baseAddress: "ALICEBASE",
          aelfAddress: "ELF_ALICEBASE_AELF",
          tdvvAddress: "ELF_ALICEBASE_tDVV",
          caHash: "ca_hash_public_alice",
          caAddress: "ELF_ALICECA_AELF"
        },
        "AELF"
      )
    ).toEqual({
      caAddress: "ELF_ALICECA_AELF",
      caHash: "ca_hash_public_alice",
      fromAddress: "ELF_ALICEBASE_AELF"
    });

    expect(() =>
      resolveCaWalletOperationMetadata(
        {
          id: "wlt_eoa_alice",
          walletType: "EOA",
          baseAddress: "ALICEBASE",
          aelfAddress: "ELF_ALICEBASE_AELF",
          tdvvAddress: "ELF_ALICEBASE_tDVV",
          caHash: null,
          caAddress: null
        },
        "AELF"
      )
    ).toThrow(/CA_WALLET_REQUIRED/u);
    expect(() =>
      resolveCaWalletOperationMetadata(
        {
          id: "wlt_ca_incomplete",
          walletType: "CA",
          baseAddress: "ALICEBASE",
          aelfAddress: "ELF_ALICEBASE_AELF",
          tdvvAddress: "ELF_ALICEBASE_tDVV",
          caHash: null,
          caAddress: "ELF_ALICECA_AELF"
        },
        "AELF"
      )
    ).toThrow(/CA_WALLET_METADATA_INCOMPLETE/u);
  });
});
