import { describe, expect, it } from "vitest";
import { loadDomainProviderConfig } from "../../src/config/domain-providers.js";
import { loadRuntimeConfig } from "../../src/config/env.js";

const address = (marker: string, chainId: "AELF" | "tDVV") =>
  `ELF_${marker.repeat(48)}_${chainId}`;

describe("domain provider configuration", () => {
  it("keeps every domain and per-chain write path disabled by default", () => {
    expect(loadDomainProviderConfig({})).toEqual({
      awaken: {
        enabled: false,
        allowanceMode: "exact",
        quoteTtlMs: 60_000,
        timeoutMs: 5_000,
        circuitFailureThreshold: 3,
        circuitOpenMs: 30_000,
        maxSlippageBps: 100,
        maxAmountBySymbol: {},
        chains: {
          AELF: { writeEnabled: false },
          tDVV: { writeEnabled: false }
        }
      },
      tomorrowDao: {
        enabled: false,
        proposalTtlMs: 300_000,
        timeoutMs: 5_000,
        circuitFailureThreshold: 3,
        circuitOpenMs: 30_000,
        proposalTargetAllowlist: [],
        maxVoteAmount: "0",
        chains: {
          AELF: { writeEnabled: false },
          tDVV: { writeEnabled: false }
        }
      },
      eforest: {
        enabled: false,
        quoteTtlMs: 60_000,
        timeoutMs: 5_000,
        circuitFailureThreshold: 3,
        circuitOpenMs: 30_000,
        maxMetadataBytes: 16_384,
        maxRoyaltyBps: 1_000,
        maxSupply: "0",
        maxPaymentBySymbol: {},
        allowedSymbolPrefixes: [],
        chains: {
          AELF: { writeEnabled: false },
          tDVV: { writeEnabled: false }
        },
        token: {
          quoteEnabled: false,
          tokenType: "FT",
          paymentSymbol: "ELF",
          quoteTtlMs: 60_000,
          providerPackageVersion: "0.4.3",
          chains: {
            AELF: { writeEnabled: false },
            tDVV: { writeEnabled: false }
          }
        }
      }
    });
  });

  it("loads explicit URLs, limits and tDVV contracts without enabling AELF writes", () => {
    const config = loadDomainProviderConfig({
      AWAKEN_PROVIDER_ENABLED: "true",
      AWAKEN_API_BASE_URL: "https://awaken.example/api",
      AWAKEN_WRITE_ENABLED_TDVV: "true",
      AWAKEN_TDVV_TOKEN_CONTRACT: address("A", "tDVV"),
      AWAKEN_TDVV_SWAP_HOOK_CONTRACT: address("B", "tDVV"),
      AWAKEN_QUOTE_TTL_MS: "45000",
      AWAKEN_MAX_SLIPPAGE_BPS: "75",
      AWAKEN_MAX_AMOUNT_BY_SYMBOL_JSON: '{"ELF":"5.25","USDT":"10"}',
      TOMORROWDAO_PROVIDER_ENABLED: "true",
      TOMORROWDAO_API_BASE_URL: "https://dao.example/api",
      TOMORROWDAO_AUTH_BASE_URL: "https://dao.example/auth",
      TOMORROWDAO_WRITE_ENABLED_TDVV: "true",
      TOMORROWDAO_TDVV_DAO_CONTRACT: address("C", "tDVV"),
      TOMORROWDAO_TDVV_PROPOSAL_CONTRACT: address("D", "tDVV"),
      TOMORROWDAO_TDVV_VOTE_CONTRACT: address("E", "tDVV"),
      TOMORROWDAO_PROPOSAL_TARGET_ALLOWLIST: `${address("F", "tDVV")}, ${address("G", "tDVV")}`,
      TOMORROWDAO_MAX_VOTE_AMOUNT: "100",
      EFOREST_PROVIDER_ENABLED: "true",
      EFOREST_API_BASE_URL: "https://forest.example/api",
      EFOREST_CMS_BASE_URL: "https://forest.example/cms",
      EFOREST_WRITE_ENABLED_TDVV: "true",
      EFOREST_TDVV_COLLECTION_CONTRACT: address("H", "tDVV"),
      EFOREST_TDVV_MULTITOKEN_CONTRACT: address("I", "tDVV"),
      EFOREST_TDVV_MARKET_CONTRACT: address("J", "tDVV"),
      EFOREST_MAX_SUPPLY: "10000",
      EFOREST_MAX_PAYMENT_BY_SYMBOL_JSON: '{"ELF":"25"}',
      EFOREST_ALLOWED_SYMBOL_PREFIXES: "ART,GAME"
    });

    expect(config.awaken).toMatchObject({
      enabled: true,
      apiBaseUrl: "https://awaken.example/api/",
      quoteTtlMs: 45_000,
      maxSlippageBps: 75,
      maxAmountBySymbol: { ELF: "5.25", USDT: "10" },
      chains: {
        AELF: { writeEnabled: false },
        tDVV: {
          writeEnabled: true,
          contracts: {
            token: address("A", "tDVV"),
            swapHook: address("B", "tDVV")
          }
        }
      }
    });
    expect(config.tomorrowDao).toMatchObject({
      enabled: true,
      apiBaseUrl: "https://dao.example/api/",
      authBaseUrl: "https://dao.example/auth/",
      maxVoteAmount: "100",
      proposalTargetAllowlist: [address("F", "tDVV"), address("G", "tDVV")]
    });
    expect(config.eforest).toMatchObject({
      enabled: true,
      apiBaseUrl: "https://forest.example/api/",
      cmsBaseUrl: "https://forest.example/cms/",
      maxSupply: "10000",
      maxPaymentBySymbol: { ELF: "25" },
      allowedSymbolPrefixes: ["ART", "GAME"]
    });
  });

  it.each([
    [{ AWAKEN_PROVIDER_ENABLED: "true" }, /AWAKEN_API_BASE_URL is required/u],
    [
      {
        AWAKEN_PROVIDER_ENABLED: "true",
        AWAKEN_API_BASE_URL: "https://awaken.example",
        AWAKEN_WRITE_ENABLED_TDVV: "true"
      },
      /AWAKEN_TDVV_TOKEN_CONTRACT is required.*AWAKEN_TDVV_SWAP_HOOK_CONTRACT is required/su
    ],
    [
      {
        TOMORROWDAO_PROVIDER_ENABLED: "true",
        TOMORROWDAO_API_BASE_URL: "https://dao.example",
        TOMORROWDAO_WRITE_ENABLED_TDVV: "true"
      },
      /TOMORROWDAO_AUTH_BASE_URL is required.*TOMORROWDAO_TDVV_DAO_CONTRACT is required.*TOMORROWDAO_TDVV_PROPOSAL_CONTRACT is required.*TOMORROWDAO_TDVV_VOTE_CONTRACT is required/su
    ],
    [
      {
        EFOREST_PROVIDER_ENABLED: "true",
        EFOREST_API_BASE_URL: "https://forest.example",
        EFOREST_CMS_BASE_URL: "https://forest.example/cms",
        EFOREST_WRITE_ENABLED_TDVV: "true"
      },
      /EFOREST_TDVV_COLLECTION_CONTRACT is required.*EFOREST_TDVV_MULTITOKEN_CONTRACT is required.*EFOREST_TDVV_MARKET_CONTRACT is required/su
    ],
    [
      {
        AWAKEN_WRITE_ENABLED_TDVV: "true",
        AWAKEN_TDVV_TOKEN_CONTRACT: address("A", "tDVV"),
        AWAKEN_TDVV_SWAP_HOOK_CONTRACT: address("B", "tDVV")
      },
      /AWAKEN_PROVIDER_ENABLED must be true/u
    ]
  ] as const)("fails closed for incomplete provider or write configuration %#", (env, error) => {
    expect(() => loadDomainProviderConfig(env)).toThrow(error);
  });

  it.each([
    [{ AWAKEN_PROVIDER_ENABLED: "sometimes" }, /AWAKEN_PROVIDER_ENABLED must be true or false/u],
    [{ AWAKEN_QUOTE_TTL_MS: "0" }, /AWAKEN_QUOTE_TTL_MS must be a positive integer/u],
    [{ AWAKEN_MAX_SLIPPAGE_BPS: "10001" }, /AWAKEN_MAX_SLIPPAGE_BPS must be between 0 and 10000/u],
    [{ AWAKEN_MAX_AMOUNT_BY_SYMBOL_JSON: '{"ELF":"-1"}' }, /positive decimal string/u],
    [{ TOMORROWDAO_MAX_VOTE_AMOUNT: "1.5" }, /non-negative integer string/u],
    [{ EFOREST_MAX_ROYALTY_BPS: "10001" }, /EFOREST_MAX_ROYALTY_BPS must be between 0 and 10000/u],
    [{ EFOREST_ALLOWED_SYMBOL_PREFIXES: "ART,art" }, /must not contain duplicates/u],
    [{ EFOREST_API_BASE_URL: "https://user:password@forest.example" }, /must not contain URL credentials/u]
  ] as const)("rejects unsafe domain limits or endpoints %#", (env, error) => {
    expect(() => loadDomainProviderConfig(env)).toThrow(error);
  });

  it("rejects a contract whose explicit suffix targets another chain", () => {
    expect(() =>
      loadDomainProviderConfig({
        AWAKEN_PROVIDER_ENABLED: "true",
        AWAKEN_API_BASE_URL: "https://awaken.example",
        AWAKEN_WRITE_ENABLED_TDVV: "true",
        AWAKEN_TDVV_TOKEN_CONTRACT: address("A", "AELF"),
        AWAKEN_TDVV_SWAP_HOOK_CONTRACT: address("B", "tDVV")
      })
    ).toThrow(/AWAKEN_TDVV_TOKEN_CONTRACT.*does not match requested chain tDVV/u);
  });

  it("preserves positive decimal caps without converting them through floating point", () => {
    const tinyAmount = `0.${"0".repeat(400)}1`;

    expect(
      loadDomainProviderConfig({
        AWAKEN_MAX_AMOUNT_BY_SYMBOL_JSON: JSON.stringify({ ELF: tinyAmount })
      }).awaken.maxAmountBySymbol
    ).toEqual({ ELF: tinyAmount });
  });

  it("loads quote-only Token lifecycle configuration without approving a write or budget", () => {
    const config = loadDomainProviderConfig(tokenLifecycleEnv());

    expect(config.eforest.token).toEqual({
      quoteEnabled: true,
      tokenType: "FT",
      paymentSymbol: "ELF",
      quoteTtlMs: 45_000,
      providerPackageVersion: "0.4.3",
      chains: {
        AELF: {
          writeEnabled: false,
          contracts: {
            multiToken: address("K", "AELF"),
            symbolRegister: address("L", "AELF"),
            tokenAdapter: address("M", "AELF"),
            proxy: address("N", "AELF")
          }
        },
        tDVV: {
          writeEnabled: false,
          contracts: {
            multiToken: address("O", "tDVV"),
            proxy: address("P", "tDVV")
          }
        }
      },
      contractSet: {
        schemaVersion: 1,
        provider: "eforest",
        providerPackageVersion: "0.4.3",
        apiBaseUrl: "https://forest.example/api/",
        tokenType: "FT",
        paymentSymbol: "ELF",
        quoteTtlMs: 45_000,
        chains: {
          AELF: {
            rpcUrl: "https://aelf-node.example/rpc/",
            contracts: {
              multiToken: address("K", "AELF"),
              symbolRegister: address("L", "AELF"),
              tokenAdapter: address("M", "AELF"),
              proxy: address("N", "AELF")
            }
          },
          tDVV: {
            rpcUrl: "https://tdvv-node.example/rpc/",
            contracts: {
              multiToken: address("O", "tDVV"),
              proxy: address("P", "tDVV")
            }
          }
        }
      }
    });
    expect(config.eforest.chains).toEqual({
      AELF: { writeEnabled: false },
      tDVV: { writeEnabled: false }
    });
    expect(JSON.stringify(config.eforest.token)).not.toMatch(/budget|cap|maxPayment/iu);
  });

  it("canonicalizes Token provider endpoint identity before contract-set binding", () => {
    const canonical = loadDomainProviderConfig(tokenLifecycleEnv()).eforest.token.contractSet;
    const withTrailingSlashes = loadDomainProviderConfig(tokenLifecycleEnv({
      EFOREST_API_BASE_URL: "https://forest.example/api///",
      AELF_NODE_AELF_RPC_URL: "https://aelf-node.example/rpc///",
      AELF_NODE_TDVV_RPC_URL: "https://tdvv-node.example/rpc///"
    })).eforest.token.contractSet;

    expect(withTrailingSlashes).toEqual(canonical);
  });

  it("enables Token writes only through explicit per-chain flags with the exact contract set", () => {
    const token = loadDomainProviderConfig(tokenLifecycleEnv({
      EFOREST_TOKEN_WRITE_ENABLED_AELF: "true",
      EFOREST_TOKEN_WRITE_ENABLED_TDVV: "true"
    })).eforest.token;

    expect(token.chains.AELF.writeEnabled).toBe(true);
    expect(token.chains.tDVV.writeEnabled).toBe(true);
    expect(token.chains.AELF.contracts).toEqual(token.contractSet?.chains.AELF.contracts);
    expect(token.chains.tDVV.contracts).toEqual(token.contractSet?.chains.tDVV.contracts);
  });

  it.each([
    [
      "missing endpoints and contracts",
      {
        EFOREST_PROVIDER_ENABLED: "true",
        EFOREST_API_BASE_URL: "https://forest.example/api",
        EFOREST_TOKEN_QUOTE_ENABLED: "true"
      },
      /AELF_NODE_AELF_RPC_URL is required.*AELF_NODE_TDVV_RPC_URL is required.*EFOREST_TOKEN_AELF_MULTITOKEN_CONTRACT is required.*EFOREST_TOKEN_TDVV_PROXY_CONTRACT is required/su
    ],
    [
      "write enablement without quote enablement",
      tokenLifecycleEnv({ EFOREST_TOKEN_QUOTE_ENABLED: "false", EFOREST_TOKEN_WRITE_ENABLED_AELF: "true" }),
      /EFOREST_TOKEN_QUOTE_ENABLED must be true when Token writes are enabled/u
    ],
    [
      "a partial AELF contract set",
      tokenLifecycleEnv({
        EFOREST_TOKEN_AELF_TOKEN_ADAPTER_CONTRACT: undefined,
        EFOREST_TOKEN_WRITE_ENABLED_AELF: "true"
      }),
      /EFOREST_TOKEN_AELF_TOKEN_ADAPTER_CONTRACT is required/u
    ],
    [
      "a partial tDVV contract set",
      tokenLifecycleEnv({
        EFOREST_TOKEN_TDVV_PROXY_CONTRACT: undefined,
        EFOREST_TOKEN_WRITE_ENABLED_TDVV: "true"
      }),
      /EFOREST_TOKEN_TDVV_PROXY_CONTRACT is required/u
    ],
    [
      "a chain-suffixed address for the wrong chain",
      tokenLifecycleEnv({ EFOREST_TOKEN_AELF_SYMBOL_REGISTER_CONTRACT: address("Q", "tDVV") }),
      /EFOREST_TOKEN_AELF_SYMBOL_REGISTER_CONTRACT.*does not match requested chain AELF/u
    ],
    [
      "a shared ordinary RPC endpoint",
      tokenLifecycleEnv({ AELF_NODE_TDVV_RPC_URL: "https://aelf-node.example/rpc" }),
      /AELF and tDVV ordinary RPC URLs must be distinct/u
    ],
    [
      "a credential-bearing chain endpoint",
      tokenLifecycleEnv({ AELF_NODE_AELF_RPC_URL: "https://user:password@aelf-node.example/rpc" }),
      /AELF_NODE_AELF_RPC_URL must not contain URL credentials/u
    ],
    [
      "an unreviewed token type",
      tokenLifecycleEnv({ EFOREST_TOKEN_TYPE: "NFT" }),
      /EFOREST_TOKEN_TYPE must be FT/u
    ],
    [
      "an unreviewed payment symbol",
      tokenLifecycleEnv({ EFOREST_TOKEN_PAYMENT_SYMBOL: "USDT" }),
      /EFOREST_TOKEN_PAYMENT_SYMBOL must be ELF/u
    ],
    [
      "an oversized quote TTL",
      tokenLifecycleEnv({ EFOREST_TOKEN_QUOTE_TTL_MS: "300001" }),
      /EFOREST_TOKEN_QUOTE_TTL_MS must be between 1000 and 300000/u
    ]
  ] as const)("fails closed for unsafe Token lifecycle configuration: %s", (_label, env, error) => {
    expect(() => loadDomainProviderConfig(env)).toThrow(error);
  });

  it("enforces domain configuration through the production runtime composition", () => {
    expect(() =>
      loadRuntimeConfig({
        NODE_ENV: "production",
        GATEWAY_HOST: "0.0.0.0",
        GATEWAY_BEARER_TOKEN: "test-only-gateway-token",
        NYXID_IDENTITY_MODE: "jwt",
        NYXID_JWKS_URL: "https://identity.example/.well-known/jwks.json",
        NYXID_ISSUER: "https://identity.example",
        NYXID_AUDIENCE: "aelf-agent-gateway",
        NYXID_REQUIRED_DELEGATION_SCOPE: "wallet:operate",
        AWAKEN_WRITE_ENABLED_TDVV: "true"
      })
    ).toThrow(/AWAKEN_PROVIDER_ENABLED must be true/u);

    expect(
      loadRuntimeConfig({
        NODE_ENV: "test"
      }).domainProviders
    ).toEqual(loadDomainProviderConfig({}));
  });

  it.each([
    [
      "Awaken",
      {
        AWAKEN_PROVIDER_ENABLED: "true",
        AWAKEN_API_BASE_URL: "https://awaken.example",
        AWAKEN_WRITE_ENABLED_TDVV: "true",
        AWAKEN_TDVV_TOKEN_CONTRACT: address("A", "tDVV"),
        AWAKEN_TDVV_SWAP_HOOK_CONTRACT: address("B", "tDVV")
      },
      /AWAKEN_MAX_AMOUNT_BY_SYMBOL_JSON must define at least one positive cap/u
    ],
    [
      "TomorrowDAO",
      {
        TOMORROWDAO_PROVIDER_ENABLED: "true",
        TOMORROWDAO_API_BASE_URL: "https://dao.example",
        TOMORROWDAO_AUTH_BASE_URL: "https://dao.example/auth",
        TOMORROWDAO_WRITE_ENABLED_TDVV: "true",
        TOMORROWDAO_TDVV_DAO_CONTRACT: address("C", "tDVV"),
        TOMORROWDAO_TDVV_PROPOSAL_CONTRACT: address("D", "tDVV"),
        TOMORROWDAO_TDVV_VOTE_CONTRACT: address("E", "tDVV")
      },
      /TOMORROWDAO_PROPOSAL_TARGET_ALLOWLIST must contain at least one address.*TOMORROWDAO_MAX_VOTE_AMOUNT must be greater than zero/su
    ],
    [
      "eForest",
      {
        EFOREST_PROVIDER_ENABLED: "true",
        EFOREST_API_BASE_URL: "https://forest.example",
        EFOREST_CMS_BASE_URL: "https://forest.example/cms",
        EFOREST_WRITE_ENABLED_TDVV: "true",
        EFOREST_TDVV_COLLECTION_CONTRACT: address("F", "tDVV"),
        EFOREST_TDVV_MULTITOKEN_CONTRACT: address("G", "tDVV"),
        EFOREST_TDVV_MARKET_CONTRACT: address("H", "tDVV")
      },
      /EFOREST_MAX_SUPPLY must be greater than zero.*EFOREST_MAX_PAYMENT_BY_SYMBOL_JSON must define at least one positive cap.*EFOREST_ALLOWED_SYMBOL_PREFIXES must contain at least one prefix/su
    ]
  ] as const)("rejects write-enabled %s without explicit bounded policy", (_domain, env, error) => {
    expect(() => loadDomainProviderConfig(env)).toThrow(error);
  });
});

function tokenLifecycleEnv(
  overrides: Record<string, string | undefined> = {}
): Record<string, string | undefined> {
  return {
    EFOREST_PROVIDER_ENABLED: "true",
    EFOREST_API_BASE_URL: "https://forest.example/api",
    EFOREST_TOKEN_QUOTE_ENABLED: "true",
    EFOREST_TOKEN_QUOTE_TTL_MS: "45000",
    AELF_NODE_AELF_RPC_URL: "https://aelf-node.example/rpc",
    AELF_NODE_TDVV_RPC_URL: "https://tdvv-node.example/rpc",
    EFOREST_TOKEN_AELF_MULTITOKEN_CONTRACT: address("K", "AELF"),
    EFOREST_TOKEN_AELF_SYMBOL_REGISTER_CONTRACT: address("L", "AELF"),
    EFOREST_TOKEN_AELF_TOKEN_ADAPTER_CONTRACT: address("M", "AELF"),
    EFOREST_TOKEN_AELF_PROXY_CONTRACT: address("N", "AELF"),
    EFOREST_TOKEN_TDVV_MULTITOKEN_CONTRACT: address("O", "tDVV"),
    EFOREST_TOKEN_TDVV_PROXY_CONTRACT: address("P", "tDVV"),
    ...overrides
  };
}
