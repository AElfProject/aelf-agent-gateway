import { describe, expect, it, vi } from "vitest";
import { buildApp } from "../../src/app.js";
import {
  EforestAdapter,
  type EforestReadSdk
} from "../../src/adapters/eforest-adapter.js";
import { loadDomainProviderConfig } from "../../src/config/domain-providers.js";
import {
  formatDomainProviderDoctorReport,
  hasBlockingDoctorCheck,
  runDomainProviderDoctor,
  type DomainProviderDoctorIo
} from "../../scripts/domain-provider-doctor.js";
import { nyxIdV030RequiredCatalogOperations } from "../../src/domain/nyxid-catalog-contract.js";

const providerPackageJson = JSON.stringify({
  dependencies: {
    "@awaken-finance/agent-kit": "1.2.4",
    "@tomorrowdao/agent-skills": "0.2.0",
    "@eforest-finance/agent-skills": "0.4.3"
  }
});

const bundleExports: Record<string, Record<string, unknown>> = {
  "awaken-agent-kit.mjs": functions([
    "getAwakenLiquidityPositions",
    "getAwakenPair",
    "getAwakenSwapQuote"
  ]),
  "tomorrowdao-agent-skills.mjs": functions([
    "getTomorrowDaoProposalContext",
    "getTomorrowDaoNetworkProposal",
    "listTomorrowDaoNetworkProposals",
    "listTomorrowDaoProposalDiscussions"
  ]),
  "eforest-agent-skills.mjs": functions([
    "getForestSchema",
    "getEforestTokenSeedQuote",
    "getReadonlyForestNetworkConfig",
    "validateForestSchema"
  ])
};

describe("domain provider doctor read-only boundary", () => {
  it("checks pins, bundle imports, GET-only runtime contracts, worker, catalog, and every domain phase", async () => {
    const requests: Array<{ url: URL; method: string; authorization?: string }> = [];
    const io = passingIo(async (url, init) => {
      requests.push({
        url,
        method: init.method,
        ...(init.authorization === undefined ? {} : { authorization: init.authorization })
      });
      if (url.pathname === "/health") {
        return { ok: true };
      }
      if (url.pathname === "/openapi.json") {
        return openApiFixture();
      }
      return readinessFixture();
    });
    const env = configuredEnvironment();

    const report = await runDomainProviderDoctor({
      env,
      io,
      now: () => new Date("2026-08-04T00:00:00.000Z")
    });

    expect(report.readOnly).toBe(true);
    expect(report.generatedAt).toBe("2026-08-04T00:00:00.000Z");
    expect(report.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "dependency-pins", status: "PASS" }),
        expect.objectContaining({ id: "bundle-imports", status: "PASS" }),
        expect.objectContaining({ id: "endpoint-config", status: "PASS" }),
        expect.objectContaining({ id: "catalog-contract", status: "PASS" }),
        expect.objectContaining({ id: "gateway-read-endpoints", status: "PASS" }),
        expect.objectContaining({ id: "worker-capabilities", status: "PASS" }),
        expect.objectContaining({ id: "worker-readiness", status: "PASS" }),
        expect.objectContaining({ id: "activation-boundary", status: "PASS" })
      ])
    );
    expect(report.domains.awaken).toMatchObject({
      read: { status: "PASS" },
      prepare: { status: "PASS" },
      send: { status: "PASS" }
    });
    expect(report.domains.tomorrowDao).toMatchObject({
      read: { status: "PASS" },
      prepare: { status: "NOT_RUN" },
      send: { status: "NOT_RUN" }
    });
    expect(report.domains.eforest).toMatchObject({
      read: { status: "PASS" },
      prepare: { status: "NOT_RUN" },
      send: { status: "NOT_RUN" }
    });
    expect(report.domains.token).toMatchObject({
      read: { status: "PASS", detail: expect.stringContaining("quote") },
      prepare: { status: "NOT_RUN" },
      send: { status: "NOT_RUN" }
    });
    expect(hasBlockingDoctorCheck(report)).toBe(false);
    expect(requests.map(({ url, method }) => `${method} ${url.pathname}`)).toEqual([
      "GET /health",
      "GET /openapi.json",
      "GET /admin/operator-readiness"
    ]);
    expect(requests.map(({ url }) => url.pathname)).not.toEqual(
      expect.arrayContaining([
        "/tokens/seeds/quote",
        "/tokens/seeds/purchase/prepare",
        "/tokens/seeds/purchase/send"
      ])
    );
    expect(requests.every(({ authorization }) => authorization === "Bearer local-doctor-token")).toBe(true);

    const output = formatDomainProviderDoctorReport(report);
    expect(output).toContain("read-only=true");
    expect(output).toContain("catalog-contract: PASS");
    expect(output).not.toContain("local-doctor-token");
    expect(output).not.toContain("/Users/");
    expect(JSON.stringify(report)).not.toContain("local-doctor-token");
  });

  it("reports disabled/unconfigured live checks as NOT_RUN without creating requests", async () => {
    const requestJson = vi.fn<DomainProviderDoctorIo["requestJson"]>();
    const report = await runDomainProviderDoctor({
      env: {
        NODE_ENV: "test",
        GATEWAY_WRITE_MODE: "disabled",
        PORTKEY_WORKER_MODE: "disabled"
      },
      io: passingIo(requestJson)
    });

    expect(requestJson).not.toHaveBeenCalled();
    expect(report.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "gateway-read-endpoints", status: "NOT_RUN" }),
        expect.objectContaining({ id: "worker-readiness", status: "NOT_RUN" })
      ])
    );
    for (const domain of Object.values(report.domains)) {
      expect(domain).toMatchObject({
        read: { status: "NOT_RUN" },
        prepare: { status: "NOT_RUN" },
        send: { status: "NOT_RUN" }
      });
    }
    expect(hasBlockingDoctorCheck(report)).toBe(false);
  });

  it("fails closed with sanitized prerequisites for dependency, bundle, URL, and runtime drift", async () => {
    const io = passingIo(async (url) => {
      if (url.pathname === "/openapi.json") {
        const drifted = openApiFixture();
        delete drifted.paths["/nfts/transfers/send"];
        return drifted;
      }
      if (url.pathname === "/admin/operator-readiness") {
        const readiness = readinessFixture();
        readiness.worker = { mode: "managed", status: "degraded", healthy: false };
        readiness.domainProviders.eforest.send = { configured: false, status: "degraded" };
        return readiness;
      }
      return { ok: true };
    }, {
      packageJson: providerPackageJson.replace('"1.2.4"', '"latest"'),
      missingBundle: "eforest-agent-skills.mjs"
    });

    const report = await runDomainProviderDoctor({ env: configuredEnvironment(), io });
    const output = formatDomainProviderDoctorReport(report);

    expect(hasBlockingDoctorCheck(report)).toBe(true);
    expect(report.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "dependency-pins", status: "BLOCKED_EXTERNAL" }),
        expect.objectContaining({ id: "bundle-imports", status: "BLOCKED_EXTERNAL" }),
        expect.objectContaining({ id: "catalog-contract", status: "BLOCKED_EXTERNAL" }),
        expect.objectContaining({ id: "worker-readiness", status: "BLOCKED_EXTERNAL" })
      ])
    );
    expect(report.domains.eforest.send).toMatchObject({
      status: "BLOCKED_EXTERNAL",
      prerequisite: expect.stringContaining("worker")
    });
    expect(Object.values(report.domains).map((domain) => domain.send.status)).toEqual([
      "BLOCKED_EXTERNAL",
      "BLOCKED_EXTERNAL",
      "BLOCKED_EXTERNAL",
      "BLOCKED_EXTERNAL"
    ]);
    expect(output).not.toContain("https://gateway.internal.example");
    expect(output).not.toContain("local-doctor-token");
    expect(output).not.toMatch(/private[_-]?key|mnemonic|raw signed/iu);
  });

  it.each([
    ["missing", undefined],
    ["degraded", { mode: "managed", status: "degraded", healthy: false }]
  ])("blocks every runtime send when worker readiness is %s", async (_case, worker) => {
    const io = passingIo(async (url) => {
      if (url.pathname === "/openapi.json") {
        return openApiFixture();
      }
      if (url.pathname === "/admin/operator-readiness") {
        return { ...readinessFixture(), worker };
      }
      return { ok: true };
    });

    const report = await runDomainProviderDoctor({ env: configuredEnvironment(), io });

    expect(report.checks).toContainEqual(expect.objectContaining({
      id: "worker-readiness",
      status: "BLOCKED_EXTERNAL"
    }));
    for (const domain of Object.values(report.domains)) {
      expect(domain.send).toMatchObject({
        status: "BLOCKED_EXTERNAL",
        prerequisite: expect.stringContaining("worker")
      });
    }
  });

  it.each([
    ["missing", undefined],
    ["non-object", "ready"],
    ["missing forbidden count", { status: "ready", requiredOperationIds: 65 }]
  ])("blocks a runtime catalog readiness payload that is %s", async (_case, catalog) => {
    const io = passingIo(async (url) => {
      if (url.pathname === "/openapi.json") {
        return openApiFixture();
      }
      if (url.pathname === "/admin/operator-readiness") {
        return { ...readinessFixture(), catalog };
      }
      return { ok: true };
    });

    const report = await runDomainProviderDoctor({ env: configuredEnvironment(), io });
    const catalogCheck = report.checks.find((check) => check.id === "catalog-contract");

    expect(catalogCheck).toMatchObject({
      status: "BLOCKED_EXTERNAL",
      prerequisite: expect.stringContaining("runtime/catalog")
    });
    expect(catalogCheck?.detail).not.toContain("readiness match");
  });

  it.each([
    [
      "multiple active write families",
      () => {
        const readiness = readinessFixture();
        readiness.domainProviders.tomorrowDao = structuredClone(readyDomainReadiness);
        return readiness;
      }
    ],
    [
      "durable UNKNOWN dispatch",
      () => ({
        ...readinessFixture(),
        status: "degraded",
        dispatch: { status: "degraded", unknownCount: 1 }
      })
    ],
    [
      "unreadable durable dispatch state",
      () => ({
        ...readinessFixture(),
        status: "degraded",
        dispatch: {
          status: "degraded",
          unknownCount: 0,
          errorCode: "DISPATCH_READINESS_UNAVAILABLE"
        }
      })
    ]
  ])("blocks every prepare and send for %s", async (_case, fixture) => {
    const io = passingIo(async (url) => {
      if (url.pathname === "/openapi.json") return openApiFixture();
      if (url.pathname === "/admin/operator-readiness") return fixture();
      return { ok: true };
    });

    const report = await runDomainProviderDoctor({ env: configuredEnvironment(), io });

    expect(report.checks).toContainEqual(expect.objectContaining({
      id: "activation-boundary",
      status: "BLOCKED_EXTERNAL"
    }));
    for (const domain of Object.values(report.domains)) {
      expect(domain.prepare.status).toBe("BLOCKED_EXTERNAL");
      expect(domain.send.status).toBe("BLOCKED_EXTERNAL");
    }
  });

  it.each([
    ["missing", "missing"],
    ["stale", "stale"],
    ["unknown", "unknown"],
    ["expired", "expired"]
  ])("blocks every prepare and send for a %s Token quote", async (_case, status) => {
    const rawQuoteSentinel = "private-token-quote-provider-response";
    const io = passingIo(async (url) => {
      if (url.pathname === "/openapi.json") return openApiFixture();
      if (url.pathname === "/admin/operator-readiness") {
        const readiness = readinessFixture();
        readiness.token.quote = {
          status,
          rawProviderResponse: rawQuoteSentinel
        } as unknown as typeof readiness.token.quote;
        return readiness;
      }
      return { ok: true };
    });

    const report = await runDomainProviderDoctor({
      env: configuredEnvironment(),
      io,
      now: () => new Date("2030-01-01T00:00:00.000Z")
    });

    expect(report.domains.token.read.status).toBe("BLOCKED_EXTERNAL");
    expect(report.checks).toContainEqual(expect.objectContaining({
      id: "token-runtime-readiness",
      status: "BLOCKED_EXTERNAL"
    }));
    for (const domain of Object.values(report.domains)) {
      expect(domain.prepare.status).toBe("BLOCKED_EXTERNAL");
      expect(domain.send.status).toBe("BLOCKED_EXTERNAL");
    }
    expect(hasBlockingDoctorCheck(report)).toBe(true);
    expect(formatDomainProviderDoctorReport(report)).not.toContain(rawQuoteSentinel);
    expect(JSON.stringify(report)).not.toContain(rawQuoteSentinel);
  });

  it.each([
    ["fresh", "fresh", "ready", "PASS"],
    ["no quote", "missing", "ready", "BLOCKED_EXTERNAL"],
    ["unknown", "unknown", "ready", "BLOCKED_EXTERNAL"],
    ["stale", "stale", "ready", "BLOCKED_EXTERNAL"],
    ["expired", "expired", "ready", "BLOCKED_EXTERNAL"],
    ["incomplete contracts", "fresh", "incomplete", "BLOCKED_EXTERNAL"],
    ["changed exact contracts", "fresh", "incomplete", "BLOCKED_EXTERNAL"]
  ] as const)(
    "uses the production-composed serialized readiness path for a %s Token attestation",
    async (scenario, expectedQuote, expectedContracts, expectedRead) => {
      const result = await productionTokenReadinessScenario(scenario);
      try {
        expect(result.readiness.token).toEqual({
          status: expectedRead === "PASS" ? "ready" : "degraded",
          quote: { status: expectedQuote },
          contracts: { status: expectedContracts }
        });
        expect(result.report.domains.token.read.status).toBe(expectedRead);
        expect(result.report.checks).toContainEqual(expect.objectContaining({
          id: "token-runtime-readiness",
          status: expectedRead
        }));
        if (expectedRead === "BLOCKED_EXTERNAL") {
          for (const domain of Object.values(result.report.domains)) {
            expect(domain.prepare.status).toBe("BLOCKED_EXTERNAL");
            expect(domain.send.status).toBe("BLOCKED_EXTERNAL");
          }
        }

        for (const forbidden of result.forbiddenSentinels) {
          expect(JSON.stringify(result.readiness)).not.toContain(forbidden);
          expect(JSON.stringify(result.report)).not.toContain(forbidden);
          expect(formatDomainProviderDoctorReport(result.report)).not.toContain(forbidden);
        }
      } finally {
        await result.app.close();
        result.adapter.dispose();
      }
    }
  );

  it("keeps adversarial dependency failures out of reports", async () => {
    const sentinels = [
      "doctor-provider-body-sentinel",
      ["/Users/doctor", "private/provider.json"].join("/"),
      ["Bearer", "doctor-runtime-credential-sentinel"].join(" "),
      "doctor-raw-response-sentinel",
      "doctor-signed-bytes-sentinel"
    ];
    const io = passingIo(async () => {
      throw new Error(sentinels.join("|"));
    }, { missingBundle: "eforest-agent-skills.mjs" });

    const report = await runDomainProviderDoctor({ env: configuredEnvironment(), io });
    const serialized = JSON.stringify(report);
    const formatted = formatDomainProviderDoctorReport(report);

    expect(hasBlockingDoctorCheck(report)).toBe(true);
    for (const sentinel of sentinels) {
      expect(serialized).not.toContain(sentinel);
      expect(formatted).not.toContain(sentinel);
    }
  });
});

function passingIo(
  requestJson: DomainProviderDoctorIo["requestJson"],
  options: { packageJson?: string; missingBundle?: string } = {}
): DomainProviderDoctorIo {
  return {
    readTextFile: vi.fn(async () => options.packageJson ?? providerPackageJson),
    importModule: vi.fn(async (path) => {
      const file = path.split("/").at(-1) ?? "";
      if (file === options.missingBundle) {
        throw new Error("bundle unavailable at a private build path");
      }
      return bundleExports[file] ?? {};
    }),
    requestJson: vi.fn(requestJson)
  };
}

function configuredEnvironment(): Record<string, string> {
  return {
    NODE_ENV: "test",
    GATEWAY_WRITE_MODE: "enabled",
    PORTKEY_WORKER_MODE: "managed",
    DOMAIN_PROVIDER_DOCTOR_BASE_URL: "https://gateway.internal.example",
    DOMAIN_PROVIDER_DOCTOR_ADMIN_TOKEN: "local-doctor-token",
    AWAKEN_PROVIDER_ENABLED: "true",
    AWAKEN_API_BASE_URL: "https://awaken.example",
    TOMORROWDAO_PROVIDER_ENABLED: "true",
    TOMORROWDAO_API_BASE_URL: "https://dao.example",
    EFOREST_PROVIDER_ENABLED: "true",
    EFOREST_API_BASE_URL: "https://eforest.example",
    EFOREST_TOKEN_QUOTE_ENABLED: "true",
    AELF_NODE_AELF_RPC_URL: "https://aelf-node.example/rpc",
    AELF_NODE_TDVV_RPC_URL: "https://tdvv-node.example/rpc",
    EFOREST_TOKEN_AELF_MULTITOKEN_CONTRACT: address("K", "AELF"),
    EFOREST_TOKEN_AELF_SYMBOL_REGISTER_CONTRACT: address("L", "AELF"),
    EFOREST_TOKEN_AELF_TOKEN_ADAPTER_CONTRACT: address("M", "AELF"),
    EFOREST_TOKEN_AELF_PROXY_CONTRACT: address("N", "AELF"),
    EFOREST_TOKEN_TDVV_MULTITOKEN_CONTRACT: address("O", "tDVV"),
    EFOREST_TOKEN_TDVV_PROXY_CONTRACT: address("P", "tDVV")
  };
}

const readyDomainReadiness = {
  enabled: true,
  read: { configured: true, status: "ready" },
  prepare: { configured: true, status: "ready" },
  send: { configured: true, status: "ready" }
};

function readinessFixture() {
  const readOnlyDomain = {
    enabled: true,
    read: { configured: true, status: "ready" },
    prepare: { configured: false, status: "disabled" },
    send: { configured: false, status: "disabled" }
  };
  return {
    ok: true,
    status: "ready",
    worker: { mode: "managed", status: "ready", healthy: true },
    catalog: {
      status: "ready",
      requiredOperationIds: 74,
      requiredOperationCount: 74,
      forbiddenOperationIdsPresent: 0
    },
    dispatch: { status: "ready", unknownCount: 0 },
    token: {
      status: "ready",
      quote: { status: "fresh" },
      contracts: { status: "ready" }
    },
    domainProviders: {
      awaken: structuredClone(readyDomainReadiness),
      tomorrowDao: structuredClone(readOnlyDomain),
      eforest: structuredClone(readOnlyDomain)
    }
  };
}

function openApiFixture(): { paths: Record<string, Record<string, unknown>> } {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const operation of nyxIdV030RequiredCatalogOperations) {
    paths[operation.path] ??= {};
    paths[operation.path]![operation.method] = {
      operationId: operation.operationId,
      ...(operation.operationId.startsWith("sendAelf")
        ? {
            requestBody: {
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    additionalProperties: false,
                    required: ["prepareId"],
                    properties: { prepareId: { type: "string" } }
                  }
                }
              }
            }
          }
        : {})
    };
  }
  return { paths };
}

function functions(names: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(names.map((name) => [name, () => undefined]));
}

const address = (marker: string, chainId: "AELF" | "tDVV") =>
  `ELF_${marker.repeat(48)}_${chainId}`;

type ProductionTokenScenario =
  | "fresh"
  | "no quote"
  | "unknown"
  | "stale"
  | "expired"
  | "incomplete contracts"
  | "changed exact contracts";

async function productionTokenReadinessScenario(scenario: ProductionTokenScenario) {
  let now = new Date("2030-01-01T00:00:00.000Z");
  const env = configuredEnvironment();
  const adminToken = env.DOMAIN_PROVIDER_DOCTOR_ADMIN_TOKEN;
  if (adminToken === undefined) throw new Error("production doctor test token is required");
  const domainProviderConfig = loadDomainProviderConfig(env);
  const tokenLifecycle = structuredClone(domainProviderConfig.eforest.token);
  const rawProviderSentinel = "private-token-provider-response-sentinel";
  const providerPathSentinel = "/private/provider/token-quote.json";
  const providerAddressSentinel = address("Z", "AELF");
  const sdk = tokenReadSdk(async (_apiBaseUrl, symbol) => ({
    symbol,
    tokenType: "FT",
    status: scenario === "unknown" ? 99 : 0,
    tokenPrice: { symbol: "ELF", amount: 2 },
    ...(scenario === "stale" ? { expiresAt: now.toISOString() } : {}),
    rawProviderResponse: rawProviderSentinel,
    providerPath: providerPathSentinel,
    providerAddress: providerAddressSentinel
  }));
  const adapter = new EforestAdapter({
    apiBaseUrl: domainProviderConfig.eforest.apiBaseUrl!,
    sdk,
    tokenLifecycle,
    now: () => now,
    timeoutMs: 1_000,
    circuitFailureThreshold: 2,
    circuitOpenMs: 1_000
  });
  const app = await buildApp({
    config: {
      host: "127.0.0.1",
      port: 8_787,
      logLevel: "silent",
      nodeEnv: "test",
      gatewayBearerToken: adminToken
    },
    identityConfig: {
      mode: "trusted_headers",
      adminSubjectIds: new Set(["production-doctor-admin"])
    },
    writeMode: "enabled",
    domainProviderConfig,
    eforestAdapter: adapter,
    tokenLifecycleNow: () => now
  });
  await app.ready();

  const forbiddenSentinels = [
    rawProviderSentinel,
    providerPathSentinel,
    providerAddressSentinel
  ];
  if (scenario !== "no quote") {
    const quote = await app.inject({
      method: "GET",
      url: "/tokens/seeds/quote?symbol=AGENT",
      headers: productionUserHeaders(adminToken)
    });
    if (scenario === "stale") {
      expect(quote.statusCode).toBeGreaterThanOrEqual(400);
    } else {
      expect(quote.statusCode).toBe(200);
      const quoteBody = quote.json<{
        symbol: string;
        quoteId: string;
        contractSetHash: string;
      }>();
      forbiddenSentinels.push(
        quoteBody.symbol,
        quoteBody.quoteId,
        quoteBody.contractSetHash
      );
    }
  }
  if (scenario === "expired") {
    now = new Date("2030-01-01T00:02:00.000Z");
  }
  if (scenario === "incomplete contracts") {
    delete tokenLifecycle.contractSet;
  }
  if (scenario === "changed exact contracts") {
    const contractSet = tokenLifecycle.contractSet;
    if (contractSet === undefined) throw new Error("contract drift fixture requires a contract set");
    const previousContract = contractSet.chains.AELF.contracts.multiToken;
    const changedContract = address("Y", "AELF");
    contractSet.chains.AELF.contracts.multiToken = changedContract;
    forbiddenSentinels.push(previousContract, changedContract);
  }

  const readinessResponse = await app.inject({
    method: "GET",
    url: "/admin/operator-readiness",
    headers: productionAdminHeaders(adminToken)
  });
  expect(readinessResponse.statusCode).toBe(200);
  const readiness = readinessResponse.json<Record<string, unknown>>() as ReturnType<typeof readinessFixture>;
  const report = await runDomainProviderDoctor({
    env,
    now: () => now,
    io: passingIo(async (url, request) => {
      const response = await app.inject({
        method: request.method,
        url: url.pathname,
        headers: {
          ...(request.authorization === undefined ? {} : { authorization: request.authorization }),
          "x-nyxid-user-id": "production-doctor-admin",
          "x-nyxid-scopes": "audit:read gateway:admin"
        }
      });
      if (response.statusCode >= 400) throw new Error("production route unavailable");
      return response.json();
    })
  });

  return {
    adapter,
    app,
    readiness,
    report,
    forbiddenSentinels
  };
}

function tokenReadSdk(
  getTokenSeedQuote: NonNullable<EforestReadSdk["getTokenSeedQuote"]>
): EforestReadSdk {
  return {
    async getCollection() { return {}; },
    async getItem() { return {}; },
    async getMarketDetail() { return {}; },
    async getPriceQuote() { return {}; },
    getTokenSeedQuote
  };
}

function productionUserHeaders(token: string) {
  return {
    authorization: `Bearer ${token}`,
    "x-nyxid-user-id": "production-doctor-user"
  };
}

function productionAdminHeaders(token: string) {
  return {
    ...productionUserHeaders(token),
    "x-nyxid-user-id": "production-doctor-admin",
    "x-nyxid-scopes": "audit:read gateway:admin"
  };
}
