import { describe, expect, it, vi } from "vitest";
import {
  HttpAelfNodeAdapter,
  createHttpAelfNodeAdapterFromEnv,
  type AelfNodeReadSdk
} from "../../src/adapters/aelf-node-adapter.js";
import { ProviderCircuitBreaker } from "../../src/adapters/provider-circuit-breaker.js";
import {
  AELF_TRANSACTION_RESULT_ALIAS_REGISTRY,
  projectAelfConfirmedTransactionEffect,
  projectDuplicateTransactionOutcome
} from "../../src/domain/transaction-effect.js";

const aelfTxId = "a".repeat(64);
const tdvvTxId = "b".repeat(64);
const core01TxId = "70b663f5f650adf103098e27761d4944" + "9202448e237065ecc8bc885b112fe6a1";
const expectedAelfTransactionResultAliasRegistry = {
  resultWrapper: ["Data", "data", "Result", "result"],
  transactionId: ["txId", "transactionId", "TransactionId"],
  status: ["status", "Status"],
  blockHeight: ["blockHeight", "BlockHeight", "blockNumber", "BlockNumber"],
  transaction: ["Transaction", "transaction"],
  method: ["MethodName", "methodName"],
  params: ["Params", "params"],
  logs: ["Logs", "logs"],
  eventName: ["Name", "name"],
  indexed: ["Indexed", "indexed"],
  nonIndexed: ["NonIndexed", "nonIndexed"]
} as const;

describe("HttpAelfNodeAdapter strict chain routing", () => {
  it("mirrors the closed AELF transaction-result alias registry byte for byte", () => {
    const actual = Buffer.from(JSON.stringify(AELF_TRANSACTION_RESULT_ALIAS_REGISTRY), "utf8");
    const expected = Buffer.from(JSON.stringify(expectedAelfTransactionResultAliasRegistry), "utf8");

    expect(actual).toEqual(expected);
  });

  it.each(singleAliasCompatibilityCases())(
    "supports one provider alias member: %s",
    async (_label, payload) => {
      await expect(readConfirmedResult(payload)).resolves.toMatchObject({
        txId: core01TxId,
        status: "CONFIRMED",
        blockHeight: 332246938,
        transactionEffect: {
          confirmationId: core01TxId,
          valueRaw: "100000",
          allowanceRaw: "0",
          feeRaw: "317500"
        }
      });
    }
  );

  it("reconciles the production-shaped CORE-01 response across JSON params and event fragments", async () => {
    const sdk: AelfNodeReadSdk = {
      getTransactionResult: vi.fn(async () => ({
        ok: true,
        data: {
          TransactionId: core01TxId,
          Status: "MINED",
          BlockNumber: "332246938",
          Transaction: {
            MethodName: "Transfer",
            Params: JSON.stringify({ symbol: "ELF", amount: 100000 })
          },
          Logs: [
            {
              Name: "Transferred",
              Indexed: [protobuf([protobufStringField(3, "ELF")])],
              NonIndexed: protobuf([protobufVarintField(4, 100000n)])
            },
            {
              Name: "TransactionFeeCharged",
              Indexed: [protobuf([protobufStringField(1, "ELF")])],
              NonIndexed: protobuf([protobufVarintField(2, 317500n)])
            }
          ]
        },
        traceId: "sdk-core-01"
      })),
      getChainStatus: vi.fn()
    };
    const adapter = new HttpAelfNodeAdapter({
      tdvvRpcUrl: "https://tdvv-node.example",
      sdk
    });

    await expect(adapter.getTransactionResult({ chainId: "tDVV", txId: core01TxId })).resolves.toMatchObject({
      txId: core01TxId,
      status: "CONFIRMED",
      blockHeight: 332246938,
      transactionEffect: {
        schemaVersion: 1,
        confirmationId: core01TxId,
        operation: "TRANSFER",
        valueRaw: "100000",
        allowanceRaw: "0",
        feeRaw: "317500",
        effectCount: 1,
        symbol: "ELF",
        decimals: 8
      }
    });
  });

  it.each(transactionResultAliasAmbiguityCases())(
    "rejects ambiguous provider aliases: %s",
    async (_label, payload) => {
      await expect(readConfirmedResult(payload)).rejects.toMatchObject({
        name: "AelfNodeProviderUnavailableError",
        message: "aelf node provider unavailable",
        details: { cause: "Error" }
      });
    }
  );

  it("rejects a canonical provider transaction id that differs from the query transaction id", async () => {
    await expect(readConfirmedResult({
      ...confirmedTransferResult(),
      TransactionId: "e".repeat(64)
    })).rejects.toMatchObject({
      name: "AelfNodeProviderUnavailableError",
      message: "aelf node provider unavailable",
      details: { cause: "Error" }
    });
  });

  it("rejects ambiguous Params aliases when the projector is called directly", () => {
    const payload = confirmedTransferResult({
      transactionAliases: {
        params: JSON.stringify({ symbol: "ELF", amount: 99999 })
      }
    });

    expect(() => projectAelfConfirmedTransactionEffect(core01TxId, payload)).toThrow(
      "AELF transaction result params is ambiguous"
    );
  });

  it("preserves a fully lowercase single-alias transaction result", async () => {
    const params = JSON.stringify({ symbol: "ELF", amount: 100000 });

    await expect(readConfirmedResult({
      data: {
        transactionId: core01TxId,
        status: "MINED",
        blockHeight: "332246938",
        transaction: { methodName: "Transfer", params },
        logs: [
          {
            name: "Transferred",
            indexed: [protobuf([protobufStringField(3, "ELF")])],
            nonIndexed: protobuf([protobufVarintField(4, 100000n)])
          },
          {
            name: "TransactionFeeCharged",
            indexed: [protobuf([protobufStringField(1, "ELF")])],
            nonIndexed: protobuf([protobufVarintField(2, 317500n)])
          }
        ]
      }
    })).resolves.toMatchObject({
      txId: core01TxId,
      status: "CONFIRMED",
      blockHeight: 332246938,
      transactionEffect: {
        confirmationId: core01TxId,
        valueRaw: "100000",
        allowanceRaw: "0",
        feeRaw: "317500"
      }
    });
  });

  it("projects confirmed transfer value, allowance, fees, and effects through a closed typed boundary", async () => {
    const transactionId = "f".repeat(64);
    const sdk: AelfNodeReadSdk = {
      getTransactionResult: vi.fn(async () => ({
        ok: true,
        data: {
          TransactionId: transactionId,
          Status: "MINED",
          Transaction: {
            MethodName: "Transfer",
            Params: protobuf([
              protobufStringField(2, "ELF"),
              protobufVarintField(3, 800000n)
            ])
          },
          Logs: [
            {
              Name: "Transferred",
              NonIndexed: protobuf([
                protobufStringField(3, "ELF"),
                protobufVarintField(4, 800000n)
              ])
            },
            {
              Name: "TransactionFeeCharged",
              NonIndexed: protobuf([
                protobufStringField(1, "ELF"),
                protobufVarintField(2, 50000n)
              ])
            }
          ]
        },
        traceId: "sdk-typed-effect"
      })),
      getChainStatus: vi.fn()
    };
    const adapter = new HttpAelfNodeAdapter({
      tdvvRpcUrl: "https://tdvv-node.example",
      sdk
    });

    const result = await adapter.getTransactionResult({ chainId: "tDVV", txId: transactionId });

    expect(result.transactionEffect).toEqual({
      schemaVersion: 1,
      confirmationId: transactionId,
      operation: "TRANSFER",
      valueRaw: "800000",
      allowanceRaw: "0",
      feeRaw: "50000",
      effectCount: 1,
      symbol: "ELF" as const,
      decimals: 8
    });
    expect(result.rawDetails).toBeDefined();
  });

  it("normalizes a canonical JSON string amount and merges reordered event fragments", async () => {
    const payload = confirmedTransferResult({
      params: '{ "amount": "100000", "symbol": "ELF" }',
      logs: [
        {
          Name: "Transferred",
          Indexed: [
            protobuf([protobufVarintField(4, 100000n)]),
            protobuf([protobufStringField(3, "ELF")])
          ]
        },
        {
          Name: "TransactionFeeCharged",
          Indexed: [protobuf([protobufVarintField(2, 7n)])],
          NonIndexed: protobuf([protobufStringField(1, "ELF")])
        },
        {
          Name: "TransactionFeeCharged",
          Indexed: [protobuf([protobufStringField(1, "ELF")])],
          NonIndexed: protobuf([protobufVarintField(2, 11n)])
        },
        {
          Name: "Approved",
          Indexed: [protobuf([protobufStringField(3, "ELF")])],
          NonIndexed: protobuf([protobufVarintField(4, 13n)])
        }
      ]
    });

    await expect(readConfirmedResult(payload)).resolves.toMatchObject({
      transactionEffect: {
        valueRaw: "100000",
        allowanceRaw: "13",
        feeRaw: "18",
        effectCount: 1,
        symbol: "ELF"
      }
    });
  });

  it.each([
    ["missing params", undefined],
    ["malformed JSON without protobuf fallback", '{"symbol":"ELF","amount":100000'],
    ["null JSON", "null"],
    ["array JSON", "[]"],
    ["floating amount", '{"symbol":"ELF","amount":1.5}'],
    ["exponent amount", '{"symbol":"ELF","amount":1e3}'],
    ["negative amount", '{"symbol":"ELF","amount":-1}'],
    ["signed string amount", '{"symbol":"ELF","amount":"+1"}'],
    ["non-canonical zero", '{"symbol":"ELF","amount":"00"}'],
    ["unsafe numeric amount", '{"symbol":"ELF","amount":9007199254740992}'],
    ["amount above signed int64", '{"symbol":"ELF","amount":"9223372036854775808"}'],
    ["wrong symbol", '{"symbol":"TEST","amount":100000}'],
    ["unknown execution field", '{"symbol":"ELF","amount":100000,"memo":""}'],
    ["duplicate semantic alias", '{"symbol":"ELF","Symbol":"ELF","amount":100000}'],
    ["duplicate amount key", '{"symbol":"ELF","amount":100000,"amount":100000}'],
    ["nested amount", '{"symbol":"ELF","amount":{"value":"100000"}}']
  ])("rejects confirmed JSON params with %s", async (_label, params) => {
    await expect(readConfirmedResult(confirmedTransferResult({ params }))).rejects.toMatchObject({
      name: "AelfNodeProviderUnavailableError",
      message: "aelf node provider unavailable",
      details: { cause: "Error" }
    });
  });

  it.each([
    [
      "missing symbol",
      protobuf([protobufVarintField(3, 100000n)])
    ],
    [
      "duplicate symbol",
      protobuf([
        protobufStringField(2, "ELF"),
        protobufStringField(2, "ELF"),
        protobufVarintField(3, 100000n)
      ])
    ],
    [
      "wrong symbol wire type",
      protobuf([protobufVarintField(2, 1n), protobufVarintField(3, 100000n)])
    ],
    [
      "amount above signed int64",
      protobuf([protobufStringField(2, "ELF"), protobufVarintField(3, 9223372036854775808n)])
    ],
    ["malformed base64", "not-base64"]
  ])("rejects confirmed protobuf params with %s", async (_label, params) => {
    await expect(readConfirmedResult(confirmedTransferResult({ params }))).rejects.toMatchObject({
      name: "AelfNodeProviderUnavailableError"
    });
  });

  it("preserves a confirmed non-transfer transaction without projecting a transfer effect", async () => {
    const payload = confirmedTransferResult({ methodName: "Approve" });

    await expect(readConfirmedResult(payload)).resolves.toMatchObject({
      chainId: "tDVV",
      txId: core01TxId,
      status: "CONFIRMED",
      rawDetails: payload
    });
    await expect(readConfirmedResult(payload)).resolves.not.toHaveProperty("transactionEffect");
  });

  it.each([
    [
      "missing transaction",
      {
        TransactionId: core01TxId,
        Status: "MINED",
        Logs: productionEventLogs()
      }
    ],
    ["missing transfer", confirmedTransferResult({ logs: [feeLog(317500n)] })],
    ["missing fee", confirmedTransferResult({ logs: [transferLog(100000n)] })],
    [
      "transfer amount mismatch",
      confirmedTransferResult({ logs: [transferLog(99999n), feeLog(317500n)] })
    ],
    [
      "inconsistent transfer events",
      confirmedTransferResult({ logs: [transferLog(100000n), transferLog(1n), feeLog(317500n)] })
    ],
    [
      "more than 16 transfer effects",
      confirmedTransferResult({
        logs: [...Array.from({ length: 17 }, () => transferLog(100000n)), feeLog(317500n)]
      })
    ],
    [
      "duplicate same required field",
      confirmedTransferResult({
        logs: [
          {
            Name: "Transferred",
            Indexed: [protobuf([protobufStringField(3, "ELF")])],
            NonIndexed: protobuf([
              protobufStringField(3, "ELF"),
              protobufVarintField(4, 100000n)
            ])
          },
          feeLog(317500n)
        ]
      })
    ],
    [
      "duplicate conflicting required field",
      confirmedTransferResult({
        logs: [
          {
            Name: "Transferred",
            Indexed: [protobuf([protobufStringField(3, "ELF")])],
            NonIndexed: protobuf([
              protobufStringField(3, "TEST"),
              protobufVarintField(4, 100000n)
            ])
          },
          feeLog(317500n)
        ]
      })
    ],
    [
      "missing required event field",
      confirmedTransferResult({
        logs: [
          { Name: "Transferred", NonIndexed: protobuf([protobufVarintField(4, 100000n)]) },
          feeLog(317500n)
        ]
      })
    ],
    [
      "required event field with wrong wire type",
      confirmedTransferResult({
        logs: [
          {
            Name: "Transferred",
            Indexed: [protobuf([protobufVarintField(3, 1n)])],
            NonIndexed: protobuf([protobufVarintField(4, 100000n)])
          },
          feeLog(317500n)
        ]
      })
    ],
    [
      "malformed event base64",
      confirmedTransferResult({
        logs: [
          { Name: "Transferred", Indexed: ["not-base64"], NonIndexed: protobuf([protobufVarintField(4, 100000n)]) },
          feeLog(317500n)
        ]
      })
    ],
    [
      "non-array indexed fragments",
      confirmedTransferResult({
        logs: [
          {
            Name: "Transferred",
            Indexed: protobuf([protobufStringField(3, "ELF")]),
            NonIndexed: protobuf([protobufVarintField(4, 100000n)])
          },
          feeLog(317500n)
        ]
      })
    ],
    [
      "truncated event field",
      confirmedTransferResult({
        logs: [
          {
            Name: "Transferred",
            Indexed: [Buffer.from([0x1a, 0x03, 0x45]).toString("base64")],
            NonIndexed: protobuf([protobufVarintField(4, 100000n)])
          },
          feeLog(317500n)
        ]
      })
    ],
    [
      "unsupported event wire type",
      confirmedTransferResult({
        logs: [
          {
            Name: "Transferred",
            Indexed: [Buffer.from([0x1d]).toString("base64")],
            NonIndexed: protobuf([protobufVarintField(4, 100000n)])
          },
          feeLog(317500n)
        ]
      })
    ],
    [
      "fee sum overflow",
      confirmedTransferResult({
        logs: [transferLog(100000n), feeLog(9223372036854775807n), feeLog(1n)]
      })
    ],
    [
      "invalid approved allowance",
      confirmedTransferResult({
        logs: [
          transferLog(100000n),
          feeLog(317500n),
          {
            Name: "Approved",
            Indexed: [protobuf([protobufStringField(3, "TEST")])],
            NonIndexed: protobuf([protobufVarintField(4, 1n)])
          }
        ]
      })
    ],
    [
      "more than 64 logs",
      confirmedTransferResult({
        logs: [transferLog(100000n), feeLog(317500n), ...Array.from({ length: 63 }, () => ({ Name: "Other" }))]
      })
    ],
    [
      "oversized event fragment",
      confirmedTransferResult({
        logs: [
          {
            Name: "Transferred",
            Indexed: [Buffer.alloc(65537, 0x18).toString("base64")],
            NonIndexed: protobuf([protobufVarintField(4, 100000n)])
          },
          feeLog(317500n)
        ]
      })
    ]
  ])("fails the entire confirmed projection for %s", async (_label, payload) => {
    await expect(readConfirmedResult(payload)).rejects.toMatchObject({
      name: "AelfNodeProviderUnavailableError",
      details: { cause: "Error" }
    });
  });

  it("rejects oversized params and keeps provider payloads out of bounded error details", async () => {
    const privateMarker = "private-provider-body-must-not-leak";
    const oversizedJson = JSON.stringify({
      symbol: "ELF",
      amount: "100000",
      unknown: privateMarker.repeat(3_000)
    });
    const error = await captureConfirmedError(confirmedTransferResult({ params: oversizedJson }));

    expect(error).toMatchObject({
      name: "AelfNodeProviderUnavailableError",
      message: "aelf node provider unavailable",
      details: { cause: "Error" }
    });
    expect(JSON.stringify(error)).not.toContain(privateMarker);

    await expect(readConfirmedResult(confirmedTransferResult({
      params: Buffer.alloc(65537, 0x08).toString("base64")
    }))).rejects.toMatchObject({ name: "AelfNodeProviderUnavailableError" });
  });

  it.each([
    ["PENDING", "PENDING"],
    ["NODEVALIDATIONFAILED", "FAILED"]
  ] as const)("does not decode missing confirmed evidence for %s results", async (providerStatus, expectedStatus) => {
    await expect(readConfirmedResult({
      TransactionId: core01TxId,
      Status: providerStatus
    })).resolves.toMatchObject({
      status: expectedStatus,
      txId: core01TxId
    });
  });

  it("derives zero additional transaction/effect evidence from two typed send observations", () => {
    const transactionEffect = {
      schemaVersion: 1 as const,
      confirmationId: "f".repeat(64),
      operation: "TRANSFER" as const,
      valueRaw: "800000",
      allowanceRaw: "0",
      feeRaw: "50000",
      effectCount: 1,
      symbol: "ELF" as const,
      decimals: 8 as const
    };

    expect(projectDuplicateTransactionOutcome(
      { sendOrdinal: 1, transactionReference: transactionEffect.confirmationId, transactionEffect },
      { sendOrdinal: 2, transactionReference: transactionEffect.confirmationId, transactionEffect }
    )).toEqual({
      outcome: "ZERO_ADDITIONAL_EFFECT",
      transactionReference: transactionEffect.confirmationId,
      observedSendCount: 2,
      additionalTransactionCount: 0,
      additionalEffectCount: 0
    });
  });
  it("routes AELF and tDVV to distinct configured RPC URLs without a chain query", async () => {
    const requestedUrls: string[] = [];
    const fetchFn = vi.fn(async (input: string | URL) => {
      const url = input.toString();
      requestedUrls.push(url);
      return Response.json({
        TransactionId: new URL(url).searchParams.get("transactionId"),
        Status: "PENDING"
      });
    });
    const adapter = new HttpAelfNodeAdapter({
      aelfRpcUrl: "https://aelf-node.example/rpc",
      tdvvRpcUrl: "https://tdvv-node.example/rpc",
      fetchFn
    });

    await adapter.getTransactionResult({ chainId: "AELF", txId: aelfTxId });
    await adapter.getTransactionResult({ chainId: "tDVV", txId: tdvvTxId });

    expect(requestedUrls).toEqual([
      `https://aelf-node.example/rpc/api/blockChain/transactionResult?transactionId=${aelfTxId}`,
      `https://tdvv-node.example/rpc/api/blockChain/transactionResult?transactionId=${tdvvTxId}`
    ]);
    expect(requestedUrls.every((url) => !new URL(url).searchParams.has("chainId"))).toBe(true);
  });

  it("does not reuse the deprecated AELF-only baseUrl for tDVV", async () => {
    const adapter = new HttpAelfNodeAdapter({
      baseUrl: "https://aelf-only.example",
      fetchFn: vi.fn(async () => Response.json({ Status: "PENDING" }))
    });

    await expect(adapter.getTransactionResult({ chainId: "tDVV", txId: tdvvTxId })).rejects.toMatchObject({
      name: "AelfNodeProviderUnavailableError"
    });
  });

  it("allows a single multi-chain proxy only in explicit legacy mode", async () => {
    const fetchFn = vi.fn(async (_input: string | URL) => Response.json({ Status: "PENDING" }));
    const adapter = new HttpAelfNodeAdapter({
      baseUrl: "https://legacy-proxy.example",
      legacyMultiChainProxyMode: true,
      fetchFn
    });

    await adapter.getTransactionResult({ chainId: "tDVV", txId: tdvvTxId });

    const requestedUrl = new URL(String(fetchFn.mock.calls[0]?.[0]));
    expect(requestedUrl.origin).toBe("https://legacy-proxy.example");
    expect(requestedUrl.searchParams.get("chainId")).toBe("tDVV");
  });

  it("mirrors the pinned legacy key and canonicalizes endpoint identity", () => {
    const legacy = createHttpAelfNodeAdapterFromEnv({
      AELF_NODE_BASE_URL: "https://Legacy.EXAMPLE:443/rpc/",
      AELF_NODE_LEGACY_MULTI_CHAIN_PROXY: "true"
    });
    expect(legacy.getReadiness()).toMatchObject({
      mode: "legacy-multi-chain-proxy",
      chains: {
        AELF: { configured: true },
        tDVV: { configured: true }
      }
    });

    for (const [aelfRpcUrl, tdvvRpcUrl] of [
      ["https://same.example", "https://same.example:443"],
      ["https://SAME.example/rpc", "https://same.example/rpc/"],
      ["http://same.example:80/path/", "http://same.example/path"]
    ] as const) {
      expect(() => new HttpAelfNodeAdapter({ aelfRpcUrl, tdvvRpcUrl })).toThrow(/must be distinct/iu);
    }

    expect(
      () =>
        new HttpAelfNodeAdapter({
          aelfRpcUrl: "https://node.example/rpc?chain=AELF",
          tdvvRpcUrl: "https://tdvv.example"
        })
    ).toThrow(/query parameters/iu);
    expect(
      () =>
        new HttpAelfNodeAdapter({
          aelfRpcUrl: "https://user:password@node.example",
          tdvvRpcUrl: "https://tdvv.example"
        })
    ).toThrow(/credentials/iu);
    expect(
      () =>
        new HttpAelfNodeAdapter({
          aelfRpcUrl: "https://node.example/#fragment",
          tdvvRpcUrl: "https://tdvv.example"
        })
    ).toThrow(/fragment/iu);
  });

  it("rejects identical ordinary node URLs and exposes sanitized chain readiness", () => {
    expect(
      () =>
        new HttpAelfNodeAdapter({
          aelfRpcUrl: "https://same-node.example",
          tdvvRpcUrl: "https://same-node.example"
        })
    ).toThrow(/must be distinct/iu);

    const adapter = createHttpAelfNodeAdapterFromEnv({
      AELF_NODE_AELF_RPC_URL: "https://aelf-secret-host.example/rpc",
      AELF_NODE_TDVV_RPC_URL: "https://tdvv-secret-host.example/rpc"
    });
    const readiness = adapter.getReadiness();

    expect(readiness).toMatchObject({
      mode: "strict",
      chains: {
        AELF: { configured: true },
        tDVV: { configured: true }
      },
      runtime: { mode: "official-sdk" }
    });
    const expectedStatus = readiness.runtime.status === "ready" ? "ready" : "degraded";
    expect(readiness.chains.AELF.status).toBe(expectedStatus);
    expect(readiness.chains.tDVV.status).toBe(expectedStatus);
    expect(JSON.stringify(readiness)).not.toContain("secret-host");
  });

  it("checks chain status independently and degrades only a mismatched node", async () => {
    const requestedUrls: string[] = [];
    const adapter = new HttpAelfNodeAdapter({
      aelfRpcUrl: "https://aelf-node.example",
      tdvvRpcUrl: "https://tdvv-node.example",
      fetchFn: vi.fn(async (input: string | URL) => {
        const url = new URL(input.toString());
        requestedUrls.push(url.toString());
        return Response.json({ ChainId: url.hostname.startsWith("aelf-") ? "AELF" : "WRONG" });
      })
    });

    await expect(adapter.checkReadiness()).resolves.toEqual({
      mode: "strict",
      chains: {
        AELF: { configured: true, status: "ready" },
        tDVV: { configured: true, status: "degraded" }
      },
      runtime: { mode: "compatibility-http", status: "ready" }
    });
    expect(requestedUrls).toEqual([
      "https://aelf-node.example/api/blockChain/chainStatus",
      "https://tdvv-node.example/api/blockChain/chainStatus"
    ]);
  });

  it("maps the pinned node-skill NODEVALIDATIONFAILED spelling to FAILED", async () => {
    const adapter = new HttpAelfNodeAdapter({
      aelfRpcUrl: "https://aelf-node.example",
      tdvvRpcUrl: "https://tdvv-node.example",
      fetchFn: vi.fn(async () => Response.json({ TransactionId: aelfTxId, Status: "NODEVALIDATIONFAILED" }))
    });

    await expect(adapter.getTransactionResult({ chainId: "AELF", txId: aelfTxId })).resolves.toMatchObject({
      status: "FAILED"
    });
  });

  it("maps official SDK transaction envelopes and chain readiness without HTTP compatibility calls", async () => {
    const sdk: AelfNodeReadSdk = {
      getTransactionResult: vi.fn(async ({ chainId, transactionId }) => ({
        ok: true,
        data: {
          Data: {
            TransactionId: transactionId,
            Status: chainId === "AELF" ? "SUCCESSFUL" : "queued",
            BlockNumber: "12",
            BlockHash: "c".repeat(64),
            Transaction: {
              From: "ELF_FROM",
              To: "ELF_TO",
              MethodName: "Transfer",
              Params: protobuf([
                protobufStringField(2, "ELF"),
                protobufVarintField(3, 800000n)
              ])
            },
            Logs: [transferLog(800000n), feeLog(50000n)],
            ErrorMessage: "public failure detail",
            providerSecret: "must-not-leak"
          }
        },
        traceId: "sdk-trace"
      })),
      getChainStatus: vi.fn(async ({ chainId }) => ({
        ok: true,
        data: { ChainId: chainId },
        traceId: "sdk-trace"
      }))
    };
    const adapter = new HttpAelfNodeAdapter({
      aelfRpcUrl: "https://aelf-node.example",
      tdvvRpcUrl: "https://tdvv-node.example",
      sdk
    });

    await expect(adapter.getTransactionResult({ chainId: "AELF", txId: aelfTxId })).resolves.toMatchObject({
      txId: aelfTxId,
      status: "CONFIRMED",
      blockHeight: 12,
      blockHash: "c".repeat(64),
      from: "ELF_FROM",
      to: "ELF_TO",
      errorMessage: "public failure detail",
      rawDetails: { Data: expect.objectContaining({ providerSecret: "[REDACTED]" }) }
    });
    await expect(adapter.getTransactionResult({ chainId: "tDVV", txId: tdvvTxId })).resolves.toMatchObject({
      status: "PENDING"
    });
    await expect(adapter.checkReadiness()).resolves.toMatchObject({
      chains: { AELF: { status: "ready" }, tDVV: { status: "ready" } }
    });
    expect(sdk.getTransactionResult).toHaveBeenCalledTimes(2);
    expect(sdk.getChainStatus).toHaveBeenCalledTimes(2);
  });

  it("maps official SDK failures and chain mismatches to degraded public state", async () => {
    const sdk: AelfNodeReadSdk = {
      getTransactionResult: vi.fn(async () => ({
        ok: false,
        error: { code: "TX_LOOKUP_FAILED" },
        traceId: "sdk-trace"
      })),
      getChainStatus: vi.fn(async ({ chainId }) => ({
        ok: chainId === "AELF",
        data: chainId === "AELF" ? { ChainId: "WRONG" } : undefined,
        error: { code: "CHAIN_STATUS_FAILED" },
        traceId: "sdk-trace"
      }))
    };
    const adapter = new HttpAelfNodeAdapter({
      aelfRpcUrl: "https://aelf-node.example",
      tdvvRpcUrl: "https://tdvv-node.example",
      sdk
    });

    await expect(adapter.getTransactionResult({ chainId: "AELF", txId: aelfTxId })).rejects.toMatchObject({
      details: { providerCode: "TX_LOOKUP_FAILED" }
    });
    await expect(adapter.checkReadiness()).resolves.toMatchObject({
      chains: { AELF: { status: "degraded" }, tDVV: { status: "degraded" } }
    });
  });

  it("maps compatibility transport, HTTP, and JSON failures to safe diagnostics", async () => {
    const cases = [
      vi.fn(async () => Promise.reject(new TypeError("private connection detail"))),
      vi.fn(async () => new Response("offline", { status: 503 })),
      vi.fn(async () => new Response("not-json", { status: 200, headers: { "content-type": "application/json" } }))
    ];
    for (const fetchFn of cases) {
      const adapter = new HttpAelfNodeAdapter({ aelfRpcUrl: "https://aelf-node.example", fetchFn });
      await expect(adapter.getTransactionResult({ chainId: "AELF", txId: aelfTxId })).rejects.toMatchObject({
        name: "AelfNodeProviderUnavailableError"
      });
    }
    await expect(new HttpAelfNodeAdapter({ fetchFn: vi.fn() }).getTransactionResult({
      chainId: "AELF",
      txId: aelfTxId
    })).rejects.toMatchObject({ name: "AelfNodeProviderUnavailableError" });
  });

  it("keeps an external circuit breaker alive and skips unconfigured readiness chains", async () => {
    const breaker = new ProviderCircuitBreaker({ timeoutMs: 100, failureThreshold: 1, openDurationMs: 100 });
    const adapter = new HttpAelfNodeAdapter({
      aelfRpcUrl: "https://aelf-node.example",
      fetchFn: vi.fn(async () => Response.json({ ChainId: "AELF" })),
      circuitBreaker: breaker
    });
    await expect(adapter.checkReadiness()).resolves.toMatchObject({
      chains: { AELF: { status: "ready" }, tDVV: { configured: false, status: "degraded" } }
    });
    adapter.dispose();
    expect(breaker.size).toBe(1);
    breaker.dispose();
  });
});

function protobuf(fields: readonly Buffer[]): string {
  return Buffer.concat(fields).toString("base64");
}

function confirmedTransferResult(options: {
  readonly methodName?: unknown;
  readonly params?: unknown;
  readonly logs?: unknown;
  readonly transactionAliases?: Readonly<Record<string, unknown>>;
} = {}): Record<string, unknown> {
  return {
    TransactionId: core01TxId,
    Status: "MINED",
    BlockNumber: "332246938",
    Transaction: {
      MethodName: options.methodName ?? "Transfer",
      Params: Object.prototype.hasOwnProperty.call(options, "params")
        ? options.params
        : JSON.stringify({ symbol: "ELF", amount: 100000 }),
      ...options.transactionAliases
    },
    Logs: options.logs ?? productionEventLogs()
  };
}

function transactionResultAliasAmbiguityCases(): readonly (readonly [string, unknown])[] {
  const sameParams = JSON.stringify({ symbol: "ELF", amount: 100000 });
  const differentParams = JSON.stringify({ symbol: "ELF", amount: 99999 });
  const sameLogs = productionEventLogs();
  const differentLogs = [transferLog(99999n), feeLog(317500n)];

  return [
    [
      "result wrapper Data/data with same value",
      { Data: confirmedTransferResult(), data: confirmedTransferResult() }
    ],
    [
      "result wrapper Result/result with conflicting values",
      {
        Result: confirmedTransferResult(),
        result: { TransactionId: core01TxId, Status: "PENDING" }
      }
    ],
    [
      "result wrapper Data/Result with same value",
      { Data: confirmedTransferResult(), Result: confirmedTransferResult() }
    ],
    [
      "nested result wrapper Data/result with conflicting values",
      {
        data: {
          Data: confirmedTransferResult(),
          result: { TransactionId: core01TxId, Status: "PENDING" }
        }
      }
    ],
    [
      "transaction id TransactionId/transactionId with same value",
      { ...confirmedTransferResult(), transactionId: core01TxId }
    ],
    [
      "transaction id TransactionId/txId with conflicting values",
      { ...confirmedTransferResult(), txId: "e".repeat(64) }
    ],
    [
      "status Status/status with same value",
      { ...confirmedTransferResult(), status: "MINED" }
    ],
    [
      "status Status/status with conflicting values",
      { ...confirmedTransferResult(), status: "PENDING" }
    ],
    [
      "block height BlockNumber/blockHeight with same value",
      { ...confirmedTransferResult(), blockHeight: "332246938" }
    ],
    [
      "block height BlockNumber/BlockHeight with conflicting values",
      { ...confirmedTransferResult(), BlockHeight: "1" }
    ],
    [
      "block height BlockNumber/blockNumber with same value",
      { ...confirmedTransferResult(), blockNumber: "332246938" }
    ],
    [
      "transaction Transaction/transaction with same value",
      {
        ...confirmedTransferResult(),
        transaction: { MethodName: "Transfer", Params: sameParams }
      }
    ],
    [
      "transaction Transaction/transaction with conflicting values",
      {
        ...confirmedTransferResult(),
        transaction: { MethodName: "Approve", Params: differentParams }
      }
    ],
    [
      "method MethodName/methodName with same value",
      confirmedTransferResult({ methodName: "Transfer", transactionAliases: { methodName: "Transfer" } })
    ],
    [
      "method MethodName/methodName with conflicting values",
      confirmedTransferResult({ methodName: "Transfer", transactionAliases: { methodName: "Approve" } })
    ],
    [
      "params Params/params with same value",
      confirmedTransferResult({ params: sameParams, transactionAliases: { params: sameParams } })
    ],
    [
      "params Params/params with conflicting values",
      confirmedTransferResult({ params: sameParams, transactionAliases: { params: differentParams } })
    ],
    [
      "logs Logs/logs with same value",
      { ...confirmedTransferResult({ logs: sameLogs }), logs: sameLogs }
    ],
    [
      "logs Logs/logs with conflicting values",
      { ...confirmedTransferResult({ logs: sameLogs }), logs: differentLogs }
    ],
    [
      "event name Name/name with same value",
      confirmedTransferResult({ logs: withTransferAliases({ name: "Transferred" }) })
    ],
    [
      "event name Name/name with conflicting values",
      confirmedTransferResult({ logs: withTransferAliases({ name: "Approved" }) })
    ],
    [
      "indexed fragments Indexed/indexed with same value",
      confirmedTransferResult({
        logs: withTransferAliases({
          indexed: [protobuf([protobufStringField(3, "ELF")])]
        })
      })
    ],
    [
      "indexed fragments Indexed/indexed with conflicting values",
      confirmedTransferResult({ logs: withTransferAliases({ indexed: [] }) })
    ],
    [
      "non-indexed fragment NonIndexed/nonIndexed with same value",
      confirmedTransferResult({
        logs: withTransferAliases({
          nonIndexed: protobuf([protobufVarintField(4, 100000n)])
        })
      })
    ],
    [
      "non-indexed fragment NonIndexed/nonIndexed with conflicting values",
      confirmedTransferResult({
        logs: withTransferAliases({
          nonIndexed: protobuf([protobufVarintField(4, 99999n)])
        })
      })
    ]
  ];
}

function withTransferAliases(aliases: Record<string, unknown>): readonly Record<string, unknown>[] {
  return [{ ...transferLog(100000n), ...aliases }, feeLog(317500n)];
}

type SingleAliasCompatibilityCase = readonly [string, Record<string, unknown>];

function singleAliasCompatibilityCases(): readonly SingleAliasCompatibilityCase[] {
  const cases: SingleAliasCompatibilityCase[] = [];
  for (const alias of expectedAelfTransactionResultAliasRegistry.resultWrapper) {
    cases.push([`result wrapper ${alias}`, { [alias]: confirmedTransferResult() }]);
  }
  addRootAliasCases(cases, "transaction id", "TransactionId", "transactionId");
  addRootAliasCases(cases, "status", "Status", "status");
  addRootAliasCases(cases, "block height", "BlockNumber", "blockHeight");
  addRootAliasCases(cases, "transaction", "Transaction", "transaction");
  addTransactionAliasCases(cases, "method", "MethodName", "method");
  addTransactionAliasCases(cases, "params", "Params", "params");
  addRootAliasCases(cases, "logs", "Logs", "logs");
  addLogAliasCases(cases, "event name", "Name", "eventName");
  addLogAliasCases(cases, "indexed fragments", "Indexed", "indexed");
  addLogAliasCases(cases, "non-indexed fragment", "NonIndexed", "nonIndexed");
  return cases;
}

function addRootAliasCases(
  cases: SingleAliasCompatibilityCase[],
  label: string,
  canonicalAlias: string,
  registryGroup: keyof typeof expectedAelfTransactionResultAliasRegistry
): void {
  for (const alias of expectedAelfTransactionResultAliasRegistry[registryGroup]) {
    cases.push([
      `${label} ${alias}`,
      replaceRecordAlias(confirmedTransferResult(), canonicalAlias, alias)
    ]);
  }
}

function addTransactionAliasCases(
  cases: SingleAliasCompatibilityCase[],
  label: string,
  canonicalAlias: string,
  registryGroup: "method" | "params"
): void {
  for (const alias of expectedAelfTransactionResultAliasRegistry[registryGroup]) {
    const payload = confirmedTransferResult();
    payload.Transaction = replaceRecordAlias(
      payload.Transaction as Record<string, unknown>,
      canonicalAlias,
      alias
    );
    cases.push([`${label} ${alias}`, payload]);
  }
}

function addLogAliasCases(
  cases: SingleAliasCompatibilityCase[],
  label: string,
  canonicalAlias: string,
  registryGroup: "eventName" | "indexed" | "nonIndexed"
): void {
  for (const alias of expectedAelfTransactionResultAliasRegistry[registryGroup]) {
    const payload = confirmedTransferResult();
    const logs = payload.Logs as readonly Record<string, unknown>[];
    payload.Logs = [replaceRecordAlias(logs[0] ?? {}, canonicalAlias, alias), ...logs.slice(1)];
    cases.push([`${label} ${alias}`, payload]);
  }
}

function replaceRecordAlias(
  record: Record<string, unknown>,
  canonicalAlias: string,
  selectedAlias: string
): Record<string, unknown> {
  const { [canonicalAlias]: value, ...remaining } = record;
  return { ...remaining, [selectedAlias]: value };
}

function productionEventLogs(): readonly Record<string, unknown>[] {
  return [transferLog(100000n), feeLog(317500n)];
}

function transferLog(amount: bigint): Record<string, unknown> {
  return {
    Name: "Transferred",
    Indexed: [protobuf([protobufStringField(3, "ELF")])],
    NonIndexed: protobuf([protobufVarintField(4, amount)])
  };
}

function feeLog(amount: bigint): Record<string, unknown> {
  return {
    Name: "TransactionFeeCharged",
    Indexed: [protobuf([protobufStringField(1, "ELF")])],
    NonIndexed: protobuf([protobufVarintField(2, amount)])
  };
}

async function readConfirmedResult(payload: unknown) {
  const sdk: AelfNodeReadSdk = {
    getTransactionResult: vi.fn(async () => ({
      ok: true,
      data: payload,
      traceId: "sdk-confirmed-fixture"
    })),
    getChainStatus: vi.fn()
  };
  const adapter = new HttpAelfNodeAdapter({
    tdvvRpcUrl: "https://tdvv-node.example",
    sdk
  });
  return await adapter.getTransactionResult({ chainId: "tDVV", txId: core01TxId });
}

async function captureConfirmedError(payload: unknown): Promise<unknown> {
  try {
    await readConfirmedResult(payload);
  } catch (error) {
    return error;
  }
  throw new Error("Expected confirmed projection to fail");
}

function protobufStringField(field: number, value: string): Buffer {
  const bytes = Buffer.from(value, "utf8");
  return Buffer.concat([protobufVarint(BigInt((field << 3) | 2)), protobufVarint(BigInt(bytes.length)), bytes]);
}

function protobufVarintField(field: number, value: bigint): Buffer {
  return Buffer.concat([protobufVarint(BigInt(field << 3)), protobufVarint(value)]);
}

function protobufVarint(value: bigint): Buffer {
  const bytes: number[] = [];
  let remaining = value;
  do {
    let byte = Number(remaining & 0x7fn);
    remaining >>= 7n;
    if (remaining > 0n) byte |= 0x80;
    bytes.push(byte);
  } while (remaining > 0n);
  return Buffer.from(bytes);
}
