import { describe, expect, it } from "vitest";
import {
  assertPersistedDomainIntentMetadata,
  buildDomainIntentMetadata,
  createProviderSnapshot,
  domainIntentKinds,
  type PublicJsonObject
} from "../../src/domain/domain-intent.js";

const observedAt = "2030-01-01T00:00:00.000Z";
const expiresAt = "2030-01-01T00:05:00.000Z";

describe("domain intent canonical model", () => {
  it("defines the exact governed operation kinds", () => {
    expect(domainIntentKinds).toEqual([
      "AWAKEN_SWAP_APPROVE",
      "AWAKEN_SWAP",
      "DAO_CREATE",
      "DAO_PROPOSAL_CREATE",
      "DAO_VOTE",
      "NFT_COLLECTION_CREATE_APPROVE",
      "NFT_COLLECTION_CREATE",
      "NFT_ITEM_CREATE",
      "NFT_LIST_APPROVE",
      "NFT_LIST",
      "NFT_BUY_APPROVE",
      "NFT_BUY",
      "NFT_TRANSFER",
      "TOKEN_SEED_PAYMENT_APPROVE",
      "TOKEN_SEED_PURCHASE",
      "TOKEN_SEED_APPROVE",
      "TOKEN_CREATE",
      "TOKEN_ISSUE"
    ]);
  });

  it("produces the same SHA-256 binding regardless of object key order", () => {
    const snapshot = awakenSnapshot();
    const first = buildDomainIntentMetadata({
      kind: "AWAKEN_SWAP",
      chainId: "tDVV",
      workflowId: "swap-workflow-1",
      workflowStage: "TARGET",
      payload: {
        symbolIn: "ELF",
        symbolOut: "USDT",
        amountIn: "9007199254740993.00000001",
        slippageBps: 50,
        minAmountOut: "123.45000000",
        deadline: expiresAt,
        route: [
          {
            pairAddress: "ELF_PAIR_tDVV",
            symbolIn: "ELF",
            symbolOut: "USDT",
            feeRateBps: 30
          }
        ],
        swapContract: "ELF_SWAP_tDVV"
      },
      summary: {
        deadline: expiresAt,
        minimumOutput: "123.45000000",
        route: "ELF -> USDT",
        spend: "9007199254740993.00000001 ELF"
      },
      providerSnapshot: snapshot
    });
    const second = buildDomainIntentMetadata({
      providerSnapshot: snapshot,
      summary: {
        spend: "9007199254740993.00000001 ELF",
        route: "ELF -> USDT",
        minimumOutput: "123.45000000",
        deadline: expiresAt
      },
      payload: {
        swapContract: "ELF_SWAP_tDVV",
        route: [
          {
            feeRateBps: 30,
            symbolOut: "USDT",
            symbolIn: "ELF",
            pairAddress: "ELF_PAIR_tDVV"
          }
        ],
        deadline: expiresAt,
        minAmountOut: "123.45000000",
        slippageBps: 50,
        amountIn: "9007199254740993.00000001",
        symbolOut: "USDT",
        symbolIn: "ELF"
      },
      workflowStage: "TARGET",
      workflowId: "swap-workflow-1",
      chainId: "tDVV",
      kind: "AWAKEN_SWAP"
    });

    expect(second).toEqual(first);
    expect(first.domainPayloadJson).toContain("9007199254740993.00000001");
    expect(first.payloadHash).toMatch(/^[a-f0-9]{64}$/u);
  });

  it("keeps approval prerequisites separate from their target workflow stage", () => {
    const metadata = buildDomainIntentMetadata({
      kind: "AWAKEN_SWAP_APPROVE",
      chainId: "tDVV",
      workflowId: "swap-workflow-allowance",
      workflowStage: "PREREQUISITE",
      payload: {
        symbol: "ELF",
        amount: "10.00000000",
        spender: "ELF_SWAP_tDVV",
        tokenContract: "ELF_TOKEN_tDVV"
      },
      summary: {
        allowance: "10.00000000 ELF",
        spender: "ELF_SWAP_tDVV"
      },
      providerSnapshot: awakenSnapshot()
    });

    expect(metadata).toMatchObject({
      domainKind: "AWAKEN_SWAP_APPROVE",
      workflowId: "swap-workflow-allowance",
      workflowStage: "PREREQUISITE"
    });
  });

  it("models the exact main-chain SEED approval prerequisite", () => {
    const metadata = buildDomainIntentMetadata({
      kind: "NFT_COLLECTION_CREATE_APPROVE",
      chainId: "AELF",
      workflowId: "nft-collection-workflow-1",
      workflowStage: "PREREQUISITE",
      payload: {
        symbol: "SEED-321",
        amount: "1",
        spender: "ELF_TOKEN_ADAPTER_AELF",
        tokenContract: "ELF_MULTI_TOKEN_AELF",
        issueChainId: "tDVV"
      },
      summary: {
        action: "Approve collection SEED",
        collectionSymbol: "ART-0",
        issueChainId: "tDVV"
      },
      providerSnapshot: nftMainChainSnapshot()
    });

    expect(metadata).toMatchObject({
      domainKind: "NFT_COLLECTION_CREATE_APPROVE",
      chainId: "AELF",
      workflowId: "nft-collection-workflow-1",
      workflowStage: "PREREQUISITE"
    });
  });

  it("rejects missing or unknown TokenAdapter CreateToken fields before persistence", () => {
    const payload = collectionCreatePayload();
    expect(() => buildDomainIntentMetadata({
      kind: "NFT_COLLECTION_CREATE",
      chainId: "AELF",
      workflowStage: "TARGET",
      payload,
      summary: { action: "Create collection" },
      providerSnapshot: nftMainChainSnapshot()
    })).not.toThrow();

    const metadata = payload.metadata as PublicJsonObject;
    const createInput = metadata.createInput as PublicJsonObject;
    const { seedSymbol: _seedSymbol, ...missingSeed } = createInput;
    expect(() => buildDomainIntentMetadata({
      kind: "NFT_COLLECTION_CREATE",
      chainId: "AELF",
      workflowStage: "TARGET",
      payload: { ...payload, metadata: { ...metadata, createInput: missingSeed } },
      summary: { action: "Create collection" },
      providerSnapshot: nftMainChainSnapshot()
    })).toThrow(/seedSymbol/iu);

    expect(() => buildDomainIntentMetadata({
      kind: "NFT_COLLECTION_CREATE",
      chainId: "AELF",
      workflowStage: "TARGET",
      payload: {
        ...payload,
        metadata: { ...metadata, createInput: { ...createInput, unknownField: "discarded by codec" } }
      },
      summary: { action: "Create collection" },
      providerSnapshot: nftMainChainSnapshot()
    })).toThrow(/Unexpected.*unknownField/iu);
  });

  it("rejects JS-number monetary values, secret-shaped JSON and oversized input", () => {
    expect(() =>
      buildDomainIntentMetadata({
        kind: "DAO_VOTE",
        chainId: "tDVV",
        workflowStage: "TARGET",
        payload: {
          daoId: "dao-1",
          proposalId: "proposal-1",
          votingItemId: "vote-item-1",
          option: "APPROVE",
          voteAmount: 10,
          voteContract: "ELF_VOTE_tDVV",
          votingToken: "ELF",
          expiry: expiresAt
        },
        summary: { action: "Vote" },
        providerSnapshot: daoSnapshot()
      })
    ).toThrow(/voteAmount.*integer string/iu);

    expect(() =>
      buildDomainIntentMetadata({
        kind: "NFT_TRANSFER",
        chainId: "tDVV",
        workflowStage: "TARGET",
        payload: {
          symbol: "SEED-1",
          quantity: "1",
          recipient: "ELF_RECIPIENT_tDVV",
          nftContract: "ELF_NFT_tDVV",
          privateKey: "must-never-persist"
        },
        summary: { action: "Transfer NFT" },
        providerSnapshot: nftSnapshot()
      })
    ).toThrow(/privateKey.*forbidden/iu);

    expect(() =>
      buildDomainIntentMetadata({
        kind: "NFT_TRANSFER",
        chainId: "tDVV",
        workflowStage: "TARGET",
        payload: {
          contract: "ELF_NFT_tDVV",
          method: "Transfer",
          contractInput: {
            to: "ELF_RECIPIENT_tDVV",
            symbol: "SEED-1",
            amount: "1",
            memo: ""
          }
        },
        summary: { memo: "x".repeat(70_000) },
        providerSnapshot: nftSnapshot()
      })
    ).toThrow(/exceeds.*65536/iu);

    const prototypePayload = JSON.parse(`{
      "contract":"ELF_NFT_tDVV",
      "method":"Transfer",
      "contractInput":{"to":"ELF_RECIPIENT_tDVV","symbol":"SEED-1","amount":"1","memo":""},
      "__proto__":{"polluted":true}
    }`) as PublicJsonObject;
    expect(() =>
      buildDomainIntentMetadata({
        kind: "NFT_TRANSFER",
        chainId: "tDVV",
        workflowStage: "TARGET",
        payload: prototypePayload,
        summary: { action: "Transfer NFT" },
        providerSnapshot: nftSnapshot()
      })
    ).toThrow(/__proto__.*forbidden/iu);
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
  });

  it("detects provider snapshot and persisted JSON tampering", () => {
    const snapshotWithUnboundField = {
      ...daoSnapshot(),
      unboundProviderField: "not-covered-by-digest"
    };
    expect(() =>
      buildDomainIntentMetadata({
        kind: "DAO_VOTE",
        chainId: "tDVV",
        workflowStage: "TARGET",
        payload: {
          daoId: "dao-1",
          proposalId: "proposal-1",
          votingItemId: "vote-item-1",
          option: "APPROVE",
          voteAmount: "1",
          voteContract: "ELF_VOTE_tDVV",
          votingToken: "ELF",
          expiry: expiresAt
        },
        summary: { action: "Vote" },
        providerSnapshot: snapshotWithUnboundField
      })
    ).toThrow(/Unexpected provider snapshot field/iu);

    const metadata = buildDomainIntentMetadata({
      kind: "DAO_PROPOSAL_CREATE",
      chainId: "tDVV",
      workflowStage: "TARGET",
      payload: {
        daoId: "dao-1",
        proposalType: "GOVERNANCE",
        targetContract: "ELF_ALLOWED_TARGET_tDVV",
        methodName: "SetConfiguration",
        paramsDigest: "a".repeat(64),
        titleDigest: "b".repeat(64),
        descriptionDigest: "c".repeat(64),
        expiry: expiresAt,
        proposalContract: "ELF_PROPOSAL_tDVV"
      },
      summary: { action: "Create governance proposal" },
      providerSnapshot: daoSnapshot()
    });

    expect(() =>
      assertPersistedDomainIntentMetadata({
        ...metadata,
        providerSnapshotJson: metadata.providerSnapshotJson.replace("ELF_DAO_tDVV", "ELF_EVIL_tDVV")
      })
    ).toThrow(/snapshot digest/iu);

    expect(() =>
      assertPersistedDomainIntentMetadata({
        ...metadata,
        summaryJson: JSON.stringify({ action: "Different chain effect" })
      })
    ).toThrow(/payload hash/iu);

    expect(() =>
      assertPersistedDomainIntentMetadata({
        ...metadata,
        payloadHash: metadata.payloadHash.toUpperCase()
      })
    ).toThrow(/payloadHash.*lowercase/iu);

    expect(() =>
      buildDomainIntentMetadata({
        kind: "DAO_VOTE",
        chainId: "tDVV",
        workflowStage: "TARGET",
        payload: {
          daoId: "dao-1",
          proposalId: "proposal-1",
          votingItemId: "vote-item-1",
          option: "APPROVE",
          voteAmount: "1",
          voteContract: "ELF_VOTE_tDVV",
          votingToken: "ELF",
          expiry: expiresAt
        },
        summary: { action: "Vote" },
        providerSnapshot: {
          ...daoSnapshot(),
          digest: daoSnapshot().digest.toUpperCase()
        }
      })
    ).toThrow(/snapshot digest.*lowercase/iu);
  });

  it("round-trips a valid persisted metadata record", () => {
    const metadata = buildDomainIntentMetadata({
      kind: "NFT_ITEM_CREATE",
      chainId: "tDVV",
      workflowStage: "TARGET",
      payload: {
        parentSymbol: "COLLECTION-0",
        symbol: "COLLECTION-1",
        name: "Genesis item",
        owner: "ELF_OWNER_tDVV",
        issuer: "ELF_OWNER_tDVV",
        issueChainId: "tDVV",
        totalSupply: "1",
        burnable: false,
        metadata: {
          metadataDigest: "d".repeat(64),
          workflowPayload: {
            parentSymbol: "COLLECTION-0",
            symbol: "COLLECTION-1",
            name: "Genesis item",
            owner: "ELF_OWNER_tDVV",
            issuer: "ELF_OWNER_tDVV",
            issueChainId: "tDVV",
            totalSupply: "1",
            burnable: false,
            metadata: { rarity: "unique" }
          },
          executionPolicy: {
            fee: { symbol: "ELF", maxAmount: "0.1" },
            deadline: expiresAt
          },
          createInput: {
            symbol: "COLLECTION-1",
            tokenName: "Genesis item",
            totalSupply: "1",
            decimals: 0,
            owner: "ELF_OWNER_tDVV",
            issuer: "ELF_OWNER_tDVV",
            isBurnable: false,
            issueChainId: 1_866_392,
            externalInfo: { value: { rarity: "unique" } }
          }
        },
        nftContract: "ELF_NFT_tDVV"
      },
      summary: { action: "Create NFT item", supply: "1" },
      providerSnapshot: nftSnapshot()
    });

    expect(assertPersistedDomainIntentMetadata(metadata)).toEqual(metadata);
  });

  it("binds each Token stage to one exact chain, workflow stage, and eforest snapshot", () => {
    const cases = [
      ["TOKEN_SEED_PAYMENT_APPROVE", "AELF", "PREREQUISITE", tokenPaymentApprovePayload(), tokenAelfQuoteSnapshot()],
      ["TOKEN_SEED_PURCHASE", "AELF", "TARGET", tokenSeedPurchasePayload(), tokenAelfQuoteSnapshot()],
      ["TOKEN_SEED_APPROVE", "AELF", "PREREQUISITE", tokenSeedApprovePayload(), tokenAelfCreateSnapshot()],
      ["TOKEN_CREATE", "AELF", "TARGET", tokenCreatePayload(), tokenAelfCreateSnapshot()],
      ["TOKEN_ISSUE", "tDVV", "TARGET", tokenIssuePayload(), tokenTdvvIssueSnapshot()]
    ] as const;

    for (const [kind, chainId, workflowStage, payload, providerSnapshot] of cases) {
      const metadata = buildDomainIntentMetadata({
        kind,
        chainId,
        workflowId: `workflow-${kind.toLowerCase()}`,
        workflowStage,
        payload,
        summary: { action: kind, chainId },
        providerSnapshot
      });
      expect(metadata).toMatchObject({ domainKind: kind, chainId, workflowStage });
      expect(assertPersistedDomainIntentMetadata(metadata)).toEqual(metadata);
    }

    expect(() =>
      buildDomainIntentMetadata({
        kind: "TOKEN_CREATE",
        chainId: "tDVV",
        workflowId: "workflow-token-create",
        workflowStage: "TARGET",
        payload: tokenCreatePayload(),
        summary: { action: "TOKEN_CREATE" },
        providerSnapshot: tokenTdvvIssueSnapshot()
      })
    ).toThrow(/AELF/iu);
    expect(() =>
      buildDomainIntentMetadata({
        kind: "TOKEN_SEED_APPROVE",
        chainId: "AELF",
        workflowId: "workflow-token-create",
        workflowStage: "TARGET",
        payload: tokenSeedApprovePayload(),
        summary: { action: "TOKEN_SEED_APPROVE" },
        providerSnapshot: tokenAelfCreateSnapshot()
      })
    ).toThrow(/PREREQUISITE/iu);
  });

  it("canonically binds Token quote, cap, contracts, chains, and prerequisite evidence", () => {
    const payload = tokenSeedPurchasePayload();
    const snapshot = tokenAelfQuoteSnapshot();
    const first = buildDomainIntentMetadata({
      kind: "TOKEN_SEED_PURCHASE",
      chainId: "AELF",
      workflowId: "workflow-token-purchase",
      workflowStage: "TARGET",
      payload,
      summary: { maxPayment: "2 ELF", symbol: "AGENT" },
      providerSnapshot: snapshot
    });
    const second = buildDomainIntentMetadata({
      providerSnapshot: snapshot,
      summary: { symbol: "AGENT", maxPayment: "2 ELF" },
      payload: {
        paymentApprovalPrepareId: "prep_token_seed_payment_approve",
        contractSetHash: tokenContractSetHash,
        quoteExpiresAt: expiresAt,
        quotedAt: observedAt,
        quoteId: tokenQuoteId,
        issueTo: "ELF_ISSUE_TO_AELF",
        maxPayment: "2",
        paymentDecimals: 8,
        paymentAmount: "2",
        priceSymbol: "ELF",
        symbol: "AGENT",
        contractInput: { issueTo: "ELF_ISSUE_TO_AELF", symbol: "AGENT" },
        method: "Buy",
        contract: "ELF_SYMBOL_REGISTER_AELF"
      },
      workflowStage: "TARGET",
      workflowId: "workflow-token-purchase",
      chainId: "AELF",
      kind: "TOKEN_SEED_PURCHASE"
    });
    expect(second).toEqual(first);

    const widerCapSnapshot = tokenAelfQuoteSnapshot({ maxPayment: "3" });
    const widerCap = buildDomainIntentMetadata({
      kind: "TOKEN_SEED_PURCHASE",
      chainId: "AELF",
      workflowId: "workflow-token-purchase",
      workflowStage: "TARGET",
      payload: { ...payload, maxPayment: "3" },
      summary: { maxPayment: "3 ELF", symbol: "AGENT" },
      providerSnapshot: widerCapSnapshot
    });
    expect(widerCap.payloadHash).not.toBe(first.payloadHash);

    expect(() =>
      buildDomainIntentMetadata({
        kind: "TOKEN_SEED_PURCHASE",
        chainId: "AELF",
        workflowId: "workflow-token-purchase",
        workflowStage: "TARGET",
        payload: { ...payload, contract: "ELF_UNREVIEWED_SYMBOL_REGISTER" },
        summary: { symbol: "AGENT" },
        providerSnapshot: snapshot
      })
    ).toThrow(/reviewed.*contract|snapshot/iu);

    const create = buildDomainIntentMetadata({
      kind: "TOKEN_CREATE",
      chainId: "AELF",
      workflowId: "workflow-token-create",
      workflowStage: "TARGET",
      payload: tokenCreatePayload(),
      summary: { action: "Create Token" },
      providerSnapshot: tokenAelfCreateSnapshot()
    });
    const changedEvidence = tokenCreatePayload();
    changedEvidence.confirmedSeed = {
      ...(changedEvidence.confirmedSeed as PublicJsonObject),
      purchaseTxId: "tx_token_seed_purchase_changed"
    };
    const changed = buildDomainIntentMetadata({
      kind: "TOKEN_CREATE",
      chainId: "AELF",
      workflowId: "workflow-token-create",
      workflowStage: "TARGET",
      payload: changedEvidence,
      summary: { action: "Create Token" },
      providerSnapshot: tokenAelfCreateSnapshot()
    });
    expect(changed.payloadHash).not.toBe(create.payloadHash);

    expect(() =>
      assertPersistedDomainIntentMetadata({
        ...create,
        domainPayloadJson: create.domainPayloadJson.replace("SEED-321", "SEED-322")
      })
    ).toThrow(/confirmed SEED|payload hash/iu);
    expect(() =>
      assertPersistedDomainIntentMetadata({
        ...create,
        providerSnapshotJson: create.providerSnapshotJson.replace("ELF_TOKEN_ADAPTER_AELF", "ELF_EVIL_AELF")
      })
    ).toThrow(/snapshot digest/iu);
  });

  it("rejects nested Token credential keys before canonical metadata can be persisted", () => {
    const create = tokenCreatePayload();
    const contractInput = create.contractInput as PublicJsonObject;
    const externalInfo = contractInput.externalInfo as PublicJsonObject;
    const sensitiveValue = "sensitive-test-fixture-token-value";
    let thrown: unknown;

    try {
      buildDomainIntentMetadata({
        kind: "TOKEN_CREATE",
        chainId: "AELF",
        workflowId: "workflow-token-secret-negative",
        workflowStage: "TARGET",
        payload: {
          ...create,
          contractInput: {
            ...contractInput,
            externalInfo: {
              ...externalInfo,
              value: { website: "https://example.invalid/token", token: sensitiveValue }
            }
          }
        },
        summary: { action: "Create Token" },
        providerSnapshot: tokenAelfCreateSnapshot()
      });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(Error);
    expect(String(thrown)).not.toContain(sensitiveValue);
  });
});

const tokenContractSetHash = "a".repeat(64);
const tokenQuoteId = "b".repeat(64);

function tokenPaymentApprovePayload(): PublicJsonObject {
  return {
    contract: "ELF_MULTI_TOKEN_AELF",
    method: "Approve",
    contractInput: { symbol: "ELF", spender: "ELF_SYMBOL_REGISTER_AELF", amount: "200000000" },
    symbol: "ELF",
    spender: "ELF_SYMBOL_REGISTER_AELF",
    amount: "2",
    decimals: 8,
    rawAmount: "200000000",
    maxPayment: "2",
    quoteId: tokenQuoteId,
    quoteExpiresAt: expiresAt,
    contractSetHash: tokenContractSetHash
  };
}

function tokenSeedPurchasePayload(): PublicJsonObject {
  return {
    contract: "ELF_SYMBOL_REGISTER_AELF",
    method: "Buy",
    contractInput: { symbol: "AGENT", issueTo: "ELF_ISSUE_TO_AELF" },
    symbol: "AGENT",
    priceSymbol: "ELF",
    paymentAmount: "2",
    paymentDecimals: 8,
    maxPayment: "2",
    issueTo: "ELF_ISSUE_TO_AELF",
    quoteId: tokenQuoteId,
    quotedAt: observedAt,
    quoteExpiresAt: expiresAt,
    contractSetHash: tokenContractSetHash,
    paymentApprovalPrepareId: "prep_token_seed_payment_approve"
  };
}

function tokenSeedApprovePayload(): PublicJsonObject {
  return {
    contract: "ELF_MULTI_TOKEN_AELF",
    method: "Approve",
    contractInput: { symbol: "SEED-321", spender: "ELF_TOKEN_ADAPTER_AELF", amount: "1" },
    confirmedSeed: tokenConfirmedSeed(),
    spender: "ELF_TOKEN_ADAPTER_AELF",
    maxSeedAmount: "1",
    contractSetHash: tokenContractSetHash
  };
}

function tokenCreatePayload(): PublicJsonObject {
  return {
    contract: "ELF_TOKEN_ADAPTER_AELF",
    method: "CreateToken",
    contractInput: {
      symbol: "AGENT",
      tokenName: "Agent Token",
      seedSymbol: "SEED-321",
      totalSupply: "1000000000000000000",
      decimals: 8,
      owner: "ELF_OWNER_AELF",
      issuer: "ELF_PROXY_ISSUER_AELF",
      isBurnable: true,
      issueChainId: 1_866_392,
      externalInfo: { value: { website: "https://example.invalid/token" } }
    },
    confirmedSeed: tokenConfirmedSeed(),
    issueChain: "tDVV",
    contractSetHash: tokenContractSetHash
  };
}

function tokenIssuePayload(): PublicJsonObject {
  return {
    contract: "ELF_PROXY_ACCOUNT_tDVV",
    method: "ForwardCall",
    contractInput: {
      proxyAccountHash: "c".repeat(64),
      contractAddress: "ELF_MULTI_TOKEN_tDVV",
      methodName: "Issue",
      issueInput: {
        symbol: "AGENT",
        amount: "500000000000000000",
        memo: "Initial bounded issue",
        to: "ELF_RECIPIENT_tDVV"
      }
    },
    confirmedCreate: {
      chainId: "tDVV",
      createPrepareId: "prep_token_create",
      createTxId: "tx_token_create",
      symbol: "AGENT",
      proxyIssuer: "ELF_PROXY_ISSUER_tDVV",
      proxyAccountHash: "c".repeat(64),
      totalSupply: "1000000000000000000"
    },
    maxIssueAmount: "500000000000000000",
    contractSetHash: tokenContractSetHash
  };
}

function tokenConfirmedSeed(): PublicJsonObject {
  return {
    chainId: "AELF",
    purchasePrepareId: "prep_token_seed_purchase",
    purchaseTxId: "tx_token_seed_purchase",
    seedSymbol: "SEED-321",
    tokenSymbol: "AGENT"
  };
}

function tokenAelfQuoteSnapshot(overrides: { maxPayment?: string } = {}) {
  return createProviderSnapshot({
    provider: "eforest",
    packageVersion: "0.4.3",
    chainId: "AELF",
    contracts: {
      multiToken: "ELF_MULTI_TOKEN_AELF",
      symbolRegister: "ELF_SYMBOL_REGISTER_AELF",
      tokenAdapter: "ELF_TOKEN_ADAPTER_AELF"
    },
    observedAt,
    expiresAt,
    quote: {
      quoteId: tokenQuoteId,
      contractSetHash: tokenContractSetHash,
      maxPayment: overrides.maxPayment ?? "2",
      symbol: "AGENT",
      tokenType: "FT",
      status: "AVAILABLE",
      priceSymbol: "ELF",
      priceAmount: "2",
      quotedAt: observedAt,
      expiresAt
    }
  });
}

function tokenAelfCreateSnapshot() {
  return createProviderSnapshot({
    provider: "eforest",
    packageVersion: "0.4.3",
    chainId: "AELF",
    contracts: {
      multiToken: "ELF_MULTI_TOKEN_AELF",
      symbolRegister: "ELF_SYMBOL_REGISTER_AELF",
      tokenAdapter: "ELF_TOKEN_ADAPTER_AELF"
    },
    observedAt,
    expiresAt,
    simulation: { contractSetHash: tokenContractSetHash, succeeded: true }
  });
}

function tokenTdvvIssueSnapshot() {
  return createProviderSnapshot({
    provider: "eforest",
    packageVersion: "0.4.3",
    chainId: "tDVV",
    contracts: {
      multiToken: "ELF_MULTI_TOKEN_tDVV",
      proxyAccount: "ELF_PROXY_ACCOUNT_tDVV"
    },
    observedAt,
    expiresAt,
    simulation: { contractSetHash: tokenContractSetHash, succeeded: true }
  });
}

function awakenSnapshot() {
  return createProviderSnapshot({
    provider: "awaken",
    packageVersion: "1.2.4",
    chainId: "tDVV",
    contracts: {
      router: "ELF_SWAP_tDVV",
      token: "ELF_TOKEN_tDVV"
    },
    observedAt,
    expiresAt,
    quote: {
      amountOut: "124.00000000",
      priceImpactBps: 12
    }
  });
}

function daoSnapshot() {
  return createProviderSnapshot({
    provider: "tomorrowdao",
    packageVersion: "0.2.0",
    chainId: "tDVV",
    contracts: {
      dao: "ELF_DAO_tDVV",
      proposal: "ELF_PROPOSAL_tDVV",
      vote: "ELF_VOTE_tDVV"
    },
    observedAt,
    expiresAt,
    simulation: { succeeded: true }
  });
}

function nftSnapshot() {
  return createProviderSnapshot({
    provider: "eforest",
    packageVersion: "0.4.3",
    chainId: "tDVV",
    contracts: {
      market: "ELF_MARKET_tDVV",
      nft: "ELF_NFT_tDVV"
    },
    observedAt,
    expiresAt
  });
}

function nftMainChainSnapshot() {
  return createProviderSnapshot({
    provider: "eforest",
    packageVersion: "0.4.3",
    chainId: "AELF",
    contracts: {
      collection: "ELF_TOKEN_ADAPTER_AELF",
      multiToken: "ELF_MULTI_TOKEN_AELF",
      market: "ELF_MARKET_AELF"
    },
    observedAt,
    expiresAt
  });
}

function collectionCreatePayload(): PublicJsonObject {
  const metadata = { artist: "Nyx" };
  return {
    symbol: "ART-0",
    name: "Agent Art",
    owner: "ELF_OWNER_AELF",
    issuer: "ELF_OWNER_AELF",
    issueChainId: "tDVV",
    totalSupply: "1",
    burnable: true,
    tokenAdapterContract: "ELF_TOKEN_ADAPTER_AELF",
    metadata: {
      metadataDigest: "a".repeat(64),
      workflowPayload: {
        symbol: "ART-0",
        name: "Agent Art",
        seedSymbol: "SEED-321",
        owner: "ELF_OWNER_AELF",
        issuer: "ELF_OWNER_AELF",
        issueChainId: "tDVV",
        totalSupply: "1",
        burnable: true,
        metadata
      },
      executionPolicy: {
        fee: { symbol: "ELF", maxAmount: "0.1" },
        deadline: expiresAt
      },
      createInput: {
        symbol: "ART-0",
        tokenName: "Agent Art",
        seedSymbol: "SEED-321",
        totalSupply: "1",
        decimals: 0,
        issuer: "ELF_OWNER_AELF",
        isBurnable: true,
        issueChainId: 1_866_392,
        owner: "ELF_OWNER_AELF",
        externalInfo: { value: { __ft_image_uri: "" } }
      }
    }
  };
}
