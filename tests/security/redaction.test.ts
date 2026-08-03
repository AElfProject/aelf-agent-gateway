import { describe, expect, it } from "vitest";
import { containsSecretMaterial, findSecretMaterial, redactSecrets } from "../../src/domain/secret-redaction.js";

describe("secret redaction boundary", () => {
  it("redacts nested wallet, authorization, delegation, and provider secrets", () => {
    const fixture = {
      Authorization: "Bearer local-secret",
      wallet: {
        privateKey: "priv-key-value",
        mnemonic: "seed words should never escape",
        rawKeystore: "{\"crypto\":\"ciphertext\"}",
        managerKey: "manager-private-material",
        nested: {
          walletPassword: "wallet-password",
          providerApiKey: "provider-key"
        }
      },
      response: [
        {
          X_NyxID_Delegation_Token: "nyx-delegation",
          harmless: "public-value"
        }
      ]
    };

    const redacted = redactSecrets(fixture);
    const serialized = JSON.stringify(redacted);

    expect(serialized).toContain("public-value");
    expect(serialized).not.toContain("local-secret");
    expect(serialized).not.toContain("priv-key-value");
    expect(serialized).not.toContain("seed words");
    expect(serialized).not.toContain("ciphertext");
    expect(serialized).not.toContain("manager-private-material");
    expect(serialized).not.toContain("wallet-password");
    expect(serialized).not.toContain("provider-key");
    expect(serialized).not.toContain("nyx-delegation");
    expect(containsForbiddenSecret(redacted)).toBe(false);
  });

  it("detects nested provider secrets and secret-looking hex values before persistence", () => {
    const providerPayload = {
      result: {
        wallet: {
          publicAddress: "ELF_PUBLIC_AELF",
          metadata: [
            {
              label: "innocent field",
              value: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
            }
          ],
          nested: {
            Authorization: "Bearer local-secret"
          }
        }
      }
    };

    const findings = findSecretMaterial(providerPayload);

    expect(containsSecretMaterial(providerPayload)).toBe(true);
    expect(findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "result.wallet.metadata[0].value", reason: "secret-looking value" }),
        expect.objectContaining({ path: "result.wallet.nested.Authorization", reason: "forbidden key" })
      ])
    );
  });

  it("detects manager-key shaped CA provider material as secret material", () => {
    expect(containsSecretMaterial({ managerKey: "manager-private-material" })).toBe(true);
    expect(containsSecretMaterial({ manager_key: "manager-private-material" })).toBe(true);
    expect(containsSecretMaterial({ managerPrivate: "manager-private-material" })).toBe(true);
    expect(containsSecretMaterial({ managerAddress: "ELF_MANAGER_PUBLIC_AELF" })).toBe(false);
  });
});

function containsForbiddenSecret(value: unknown): boolean {
  const serialized = JSON.stringify(value);
  return /local-secret|priv-key-value|seed words|ciphertext|manager-private-material|wallet-password|provider-key|nyx-delegation/u.test(serialized);
}
