import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  DISPATCH_OBSERVATIONS,
  LIVE_CASE_CATALOG,
  LIVE_RUN_MODES,
  PUBLIC_EVIDENCE_STATUSES,
  approveTokenBudget,
  assertPublicArtifactText,
  assertPublicEvidenceBoundary,
  confirmNormalReservation,
  confirmTokenReservation,
  createInitialLiveLedger,
  createUnapprovedTokenBudget,
  parsePrivateLiveLedger,
  recordTokenQuoteObservation,
  reserveNormalBudget,
  reserveTokenBudget,
  sanitizeLiveEvidence,
  type ExternalPrerequisiteCode,
  type LiveCaseId,
  type PrivateLiveCase,
  type PrivateLiveLedger
} from "../../src/domain/live-acceptance.js";
import {
  renderEvidenceJson,
  renderEvidenceMarkdown
} from "../../scripts/publish-live-evidence.js";

const timestamp = "2030-01-01T00:00:00.000Z";
const transactionReference = "c".repeat(64);

describe("strict allowlist live evidence sanitizer", () => {
  it.each([
    [
      "AWAKEN-01",
      "ENDPOINT",
      "Provide one fresh exact tDVV swap route with the reviewed contracts, bounded liquidity, balance, and exact allowance before retrying."
    ],
    [
      "DAO-02",
      "ENDPOINT",
      "Provide one exact active reviewed DAO proposal and current voter authority before retrying."
    ],
    [
      "NFT-01",
      "ENDPOINT",
      "Provide one unused uppercase disposable NFT symbol and current creator authority before retrying."
    ],
    [
      "NFT-02",
      "ENDPOINT",
      "Provide one currently owned reviewed NFT collection and item with current creator authority before retrying."
    ],
    [
      "NFT-03",
      "ENDPOINT",
      "Provide one currently owned reviewed NFT item, the exact reviewed market, and bounded listing terms before retrying."
    ],
    [
      "NFT-04",
      "ENDPOINT",
      "Provide one exact active reviewed NFT listing with current buyer funding and the bounded payment allowance before retrying."
    ],
    [
      "NFT-05",
      "ENDPOINT",
      "Provide one currently owned reviewed NFT item and one reviewed disposable recipient before retrying."
    ],
    [
      "TOKEN-02",
      "MAINCHAIN_FUNDING",
      "Provide current AELF MainChain funding and a separate current run-bound Token cap approval; do not prepare before both are confirmed."
    ],
    [
      "TOKEN-03",
      "TOKEN_CREATE_SYNC",
      "Confirm the exact purchased SEED, current creator authority, reviewed Token configuration, and exact contracts; do not prepare before all are confirmed."
    ],
    [
      "TOKEN-04",
      "TOKEN_CREATE_SYNC",
      "Confirm the exact Token create/sync state on tDVV, current issue authority, reviewed recipient, and bounded issue amount before retrying."
    ]
  ] as const)(
    "projects the contract-aligned next action for %s blocked by %s",
    (caseId, prerequisiteCode, expectedAction) => {
      const evidence = sanitizeLiveEvidence(replaceCase(
        initialLedger(),
        caseId,
        blockedCase(caseId, prerequisiteCode)
      ));
      const row = evidence.cases.find((entry) => entry.caseId === caseId);

      expect(row).toMatchObject({
        caseId,
        status: "BLOCKED_EXTERNAL",
        prerequisite: expectedAction
      });
      expect(row?.prerequisite?.length).toBeLessThanOrEqual(500);
      expect(row?.prerequisite).not.toMatch(
        /(?:https?:\/\/|\/Users\/|\/home\/|file:\/\/|0x[0-9a-f]{40}|provider[ _-]?payload|raw[ _-]?response)/iu
      );
    }
  );

  it("projects distinct NFT prerequisites through the stable public evidence entry point", () => {
    const nftListing = initialLedger().cases.find(({ caseId }) => caseId === "NFT-03")!;
    const blocked = {
      ...nftListing,
      status: "BLOCKED_EXTERNAL",
      dispatchState: "NOT_STARTED",
      observationCode: "BLOCKED_BY_PREREQUISITE",
      prerequisiteCode: "OWNED_ITEM"
    } as unknown as PrivateLiveCase;

    const ownedItemRow = sanitizeLiveEvidence(replaceCase(initialLedger(), "NFT-03", blocked)).cases.find(
      ({ caseId }) => caseId === "NFT-03"
    );
    expect(ownedItemRow).toMatchObject({
      status: "BLOCKED_EXTERNAL",
      prerequisite: "Provide one currently owned reviewed NFT item before retrying."
    });

    const nftTransfer = initialLedger().cases.find(({ caseId }) => caseId === "NFT-05")!;
    const recipientRow = sanitizeLiveEvidence(replaceCase(initialLedger(), "NFT-05", {
      ...nftTransfer,
      status: "BLOCKED_EXTERNAL",
      dispatchState: "NOT_STARTED",
      observationCode: "BLOCKED_BY_PREREQUISITE",
      prerequisiteCode: "RECIPIENT"
    })).cases.find(({ caseId }) => caseId === "NFT-05");
    expect(recipientRow).toMatchObject({
      status: "BLOCKED_EXTERNAL",
      prerequisite: "Provide one reviewed disposable recipient before retrying."
    });
    expect(recipientRow?.prerequisite).not.toBe(ownedItemRow?.prerequisite);
  });

  it("mirrors the shipped closed JSON schema root, row, status, and chain sets exactly", async () => {
    const schema = JSON.parse(
      await readFile(join(process.cwd(), "contracts/live-evidence.schema.json"), "utf8")
    ) as {
      additionalProperties: boolean;
      required: string[];
      properties: {
        cases: {
          items: {
            additionalProperties: boolean;
            required: string[];
            properties: Record<string, {
              enum?: string[];
              additionalProperties?: boolean;
              required?: string[];
              properties?: Record<string, { const?: string; pattern?: string }>;
            }>;
          };
        };
      };
    };
    const row = schema.properties.cases.items;

    expect(schema.additionalProperties).toBe(false);
    expect(schema.required).toEqual(["revision", "generatedAt", "cases"]);
    expect(Object.keys(schema.properties)).toEqual(["revision", "generatedAt", "cases"]);
    expect(row.additionalProperties).toBe(false);
    expect(row.required).toEqual(["caseId", "executedAt", "chainId", "status", "observation"]);
    expect(Object.keys(row.properties)).toEqual([
      "caseId", "executedAt", "chainId", "status", "boundedValue", "effectCount",
      "transactionReference", "observation", "prerequisite", "verifiedRead"
    ]);
    expect(row.properties.status?.enum).toEqual([...PUBLIC_EVIDENCE_STATUSES]);
    expect(row.properties.chainId?.enum).toEqual(["AELF", "tDVV", "n/a"]);
    expect(row.properties.verifiedRead).toMatchObject({
      additionalProperties: false,
      required: ["kind", "symbol", "status", "priceSymbol", "priceAmount"],
      properties: {
        kind: { const: "TOKEN_SEED_QUOTE" },
        symbol: { pattern: "^[A-Z]{1,10}$" },
        status: { const: "AVAILABLE" },
        priceSymbol: { const: "ELF" }
      }
    });
    expect(LIVE_RUN_MODES).toEqual(["PREFLIGHT", "EXECUTING", "STOPPED", "COMPLETE"]);
    expect(DISPATCH_OBSERVATIONS).toEqual([
      "NOT_STARTED", "PREPARED", "APPROVED", "PENDING", "CONFIRMED", "FAILED", "UNKNOWN"
    ]);
  });

  it("projects only schema fields in deterministic catalog order", () => {
    const evidence = sanitizeLiveEvidence(initialLedger());

    expect(Object.keys(evidence)).toEqual(["revision", "generatedAt", "cases"]);
    expect(evidence.cases.map(({ caseId }) => caseId)).toEqual(
      LIVE_CASE_CATALOG.map(({ caseId }) => caseId)
    );
    expect(evidence.cases.every(({ status }) => status === "NOT_RUN")).toBe(true);
    for (const row of evidence.cases) {
      expect(Object.keys(row)).toEqual(["caseId", "executedAt", "chainId", "status", "observation"]);
      expect(row.observation).toMatch(/Not run.*未执行/iu);
    }
  });

  it("publishes a write PASS only from confirmed reconciliation with a canonical public reference", () => {
    const ledger = settledLedger(confirmedCase("CORE-01"));
    const evidence = sanitizeLiveEvidence(ledger);
    const row = evidence.cases.find(({ caseId }) => caseId === "CORE-01");

    expect(row).toEqual({
      caseId: "CORE-01",
      executedAt: timestamp,
      chainId: "tDVV",
      status: "PASS",
      boundedValue: "0.007 ELF",
      effectCount: 1,
      transactionReference,
      observation: "Confirmed on public chain. / 已在公链确认。 Budget class: NORMAL. / 预算类别：NORMAL。"
    });
  });

  it("accepts only a closed zero-additional duplicate outcome bound to the confirmed transaction", () => {
    const base = confirmedCase("CORE-01");
    const duplicateCase: PrivateLiveCase = {
      ...base,
      confirmedEffects: {
        ...base.confirmedEffects!,
        confirmationId: transactionReference,
        duplicateOutcome: {
          outcome: "ZERO_ADDITIONAL_EFFECT",
          transactionReference,
          observedSendCount: 2,
          additionalTransactionCount: 0,
          additionalEffectCount: 0
        }
      }
    };
    expect(parsePrivateLiveLedger(settledLedger(duplicateCase)).cases.find(({ caseId }) => caseId === "CORE-01"))
      .toMatchObject({ confirmedEffects: { duplicateOutcome: { outcome: "ZERO_ADDITIONAL_EFFECT" } } });

    const mismatched = {
      ...duplicateCase,
      confirmedEffects: {
        ...duplicateCase.confirmedEffects!,
        duplicateOutcome: {
          ...duplicateCase.confirmedEffects!.duplicateOutcome!,
          transactionReference: "d".repeat(64)
        }
      }
    };
    expect(() => parsePrivateLiveLedger(settledLedger(mismatched))).toThrow(/bind.*confirmed transaction/iu);
  });

  it("rejects PASS claims based on prepare, pending, submitted, mock, or missing confirmation", () => {
    const base = confirmedCase("CORE-01");
    for (const patch of [
      { dispatchState: "PREPARED" as const },
      { dispatchState: "PENDING" as const },
      { dispatchState: "UNKNOWN" as const },
      { transactionReference: undefined },
      { confirmedEffects: undefined },
      { observationCode: "NOT_EXECUTED" as const }
    ]) {
      expect(() =>
        sanitizeLiveEvidence(replaceCase(settledLedger(base), "CORE-01", { ...base, ...patch }))
      ).toThrow(/PASS|confirmed|transaction/iu);
    }
  });

  it("rejects a synthetic write PASS without exactly one matching settled budget confirmation", () => {
    expect(() => sanitizeLiveEvidence(
      replaceCase(initialLedger(), "CORE-01", confirmedCase("CORE-01"))
    )).toThrow(/settled|confirmation|coherence/iu);
  });

  it("requires a private verified observation for every read PASS", () => {
    const tokenRead = {
      ...initialLedger().cases.find(({ caseId }) => caseId === "TOKEN-01")!,
      status: "PASS" as const,
      dispatchState: "CONFIRMED" as const,
      observationCode: "READ_ONLY_CONFIRMED" as const
    };

    expect(() => sanitizeLiveEvidence(replaceCase(initialLedger(), "TOKEN-01", tokenRead))).toThrow(
      /verified observation/iu
    );
  });

  it("keeps unresolved UNKNOWN truthful and requires a bounded prerequisite for external gaps", () => {
    const unknown = {
      ...initialLedger().cases[0]!,
      status: "NOT_RUN" as const,
      dispatchState: "UNKNOWN" as const,
      observationCode: "STOPPED_PENDING_RECONCILIATION" as const,
      prepareId: "prepare-core-01"
    };
    const blocked = {
      ...initialLedger().cases[1]!,
      status: "BLOCKED_EXTERNAL" as const,
      dispatchState: "NOT_STARTED" as const,
      observationCode: "BLOCKED_BY_PREREQUISITE" as const,
      prerequisiteCode: "FIXTURE" as const
    };
    const evidence = sanitizeLiveEvidence(
      replaceCase(replaceCase(initialLedger(), "CORE-01", unknown), "CORE-02", blocked)
    );

    expect(evidence.cases[0]).toMatchObject({
      status: "NOT_RUN",
      observation: "Stopped pending reconciliation. / 已停止并等待对账。 Budget class: NORMAL. / 预算类别：NORMAL。"
    });
    expect(evidence.cases[1]).toMatchObject({
      status: "BLOCKED_EXTERNAL",
      prerequisite: "Required live fixture is unavailable. / 缺少所需 live fixture。"
    });

    const missingPrerequisite = { ...blocked } as Record<string, unknown>;
    delete missingPrerequisite.prerequisiteCode;
    expect(() =>
      sanitizeLiveEvidence(replaceCase(initialLedger(), "CORE-02", missingPrerequisite as unknown as PrivateLiveCase))
    ).toThrow(/prerequisite/iu);
  });

  it("rejects duplicate, missing, unknown, malformed, and out-of-bound public source fields", () => {
    const initial = initialLedger();
    expect(() => sanitizeLiveEvidence({ ...initial, cases: initial.cases.slice(1) })).toThrow(/every|inventory/iu);
    expect(() => sanitizeLiveEvidence({ ...initial, cases: [...initial.cases, initial.cases[0]] })).toThrow(/every|unique/iu);
    expect(() => sanitizeLiveEvidence({ ...initial, unknownSchemaField: true })).toThrow(/unknown/iu);
    expect(() => sanitizeLiveEvidence({ ...initial, revision: "main" })).toThrow(/revision/iu);
    expect(() => sanitizeLiveEvidence({ ...initial, updatedAt: "not-utc" })).toThrow(/timestamp|UTC/iu);
    const invalidEffects = {
      ...confirmedCase("CORE-01"),
      confirmedEffects: { ...confirmedCase("CORE-01").confirmedEffects!, effectCount: 17 }
    };
    expect(() => sanitizeLiveEvidence(replaceCase(
      settledLedger(confirmedCase("CORE-01")), "CORE-01", invalidEffects
    ))).toThrow(/effect|PASS/iu);
  });

  it("rejects forbidden key and value classes instead of redacting them", () => {
    const addressSentinel = "2ZHaPV7WShN5Kk4icR1W3Hu4mWJx8XzYvQp7GaTnDsEeFkLmNo";
    const valueSentinels = [
      addressSentinel,
      "wallet-id-operator-sentinel",
      "/Users/operator/private-ledger.json",
      String.raw`C:\Users\operator\private-ledger.json`,
      "file:///home/operator/private-ledger.json",
      "Bearer operator-secret-sentinel",
      "api_key=operator-secret-sentinel",
      "provider payload sentinel",
      "raw response sentinel",
      "signed bytes sentinel"
    ];

    for (const sentinel of valueSentinels) {
      const candidate = {
        ...initialLedger(),
        runId: /^[A-Za-z0-9._:-]+$/u.test(sentinel) ? sentinel : initialLedger().runId,
        cases: initialLedger().cases.map((entry, index) => index === 0
          ? { ...entry, traceId: sentinel }
          : entry)
      };
      expect(() => sanitizeLiveEvidence(candidate), sentinel).toThrow();
    }

    for (const key of [
      "address",
      "wallet_id",
      "Authorization",
      "providerPayload",
      "raw_response",
      "signedBytes"
    ]) {
      expect(() => sanitizeLiveEvidence({ ...initialLedger(), [key]: "sentinel" }), key).toThrow(/unknown/iu);
    }
  });

  it("allows only a canonical transaction reference as the public chain identifier", () => {
    for (const reference of [
      "https://localhost/tx/" + transactionReference,
      "https://aelfscan.io/address/operator",
      "https://aelfscan.io/tx/" + transactionReference + "?token=secret",
      "operator:password@aelfscan.io/tx/" + transactionReference,
      "../private-ledger.json"
    ]) {
      expect(() => sanitizeLiveEvidence(replaceCase(settledLedger(confirmedCase("CORE-01")), "CORE-01", {
        ...confirmedCase("CORE-01"),
        transactionReference: reference
      })), reference).toThrow(/transaction|forbidden|reference/iu);
    }
    expect(() => sanitizeLiveEvidence(settledLedger(confirmedCase("CORE-01")))).not.toThrow();
  });

  it("renders byte-stable schema JSON and bilingual Markdown from the same projection", () => {
    const evidence = sanitizeLiveEvidence(settledLedger(confirmedCase("CORE-01")));
    const firstJson = renderEvidenceJson(evidence);
    const secondJson = renderEvidenceJson(evidence);
    const firstMarkdown = renderEvidenceMarkdown(evidence);
    const secondMarkdown = renderEvidenceMarkdown(evidence);

    expect(firstJson).toBe(secondJson);
    expect(firstMarkdown).toBe(secondMarkdown);
    expect(firstJson.endsWith("\n")).toBe(true);
    expect(firstMarkdown.endsWith("\n")).toBe(true);
    expect(Object.keys(JSON.parse(firstJson) as object)).toEqual(["revision", "generatedAt", "cases"]);
    expect(firstMarkdown).toContain("PASS / 通过");
    expect(firstMarkdown).toContain("BLOCKED_EXTERNAL / 外部阻塞");
    expect(firstMarkdown).toContain("NOT_RUN / 未执行");
    expect(firstMarkdown.match(/^\| (?:CORE|AWAKEN|DAO|NFT|TOKEN)-[0-9]{2} \|/gmu)).toHaveLength(
      LIVE_CASE_CATALOG.length
    );
    for (const row of evidence.cases) {
      expect(firstMarkdown).toContain(`| ${row.caseId} |`);
      expect(firstMarkdown).toContain(`| ${row.status} |`);
    }
  });

  it("validates reservation, confirmation, approved Token, active-domain, and stopped ledger variants", () => {
    const initial = initialLedger();
    const reserved = reserveNormalBudget(initial.normalBudget, {
      reservationId: "reservation-core-01",
      caseId: "CORE-01",
      operatorCaseCapRaw: "1000000",
      valueRaw: "800000",
      allowanceRaw: "100000",
      feeRaw: "100000",
      symbol: "ELF",
      decimals: 8
    });
    expect(parsePrivateLiveLedger({ ...initial, mode: "EXECUTING", activeDomain: "CORE", normalBudget: reserved })).toMatchObject({
      mode: "EXECUTING",
      activeDomain: "CORE",
      normalBudget: { reservations: [{ caseId: "CORE-01" }] }
    });
    const settled = settledLedger(confirmedCase("CORE-01"));
    expect(parsePrivateLiveLedger({
      ...settled,
      mode: "STOPPED",
      stopReason: "OPERATOR_STOP",
    })).toMatchObject({ mode: "STOPPED", stopReason: "OPERATOR_STOP" });

    const quote = {
      runId: initial.runId,
      quoteDigest: "a".repeat(64),
      contractSetHash: "b".repeat(64),
      chainId: "AELF",
      quoteStatus: "AVAILABLE",
      quoteSymbol: "ABCDE",
      quoteObservedAt: timestamp,
      quoteExpiresAt: "2030-01-01T00:05:00.000Z",
      priceRaw: "200000000",
      feeEstimateRaw: "300000",
      reserveRaw: "700000",
      prerequisiteCount: 2,
      symbol: "ELF",
      decimals: 8
    } as const;
    const observed = recordTokenQuoteObservation(createUnapprovedTokenBudget(initial.runId), quote);
    expect(parsePrivateLiveLedger({ ...initial, tokenBudget: observed }).tokenBudget).toEqual(observed);

    const tokenBudget = approveTokenBudget(observed, {
      ...quote,
      approvedCapRaw: "201000000",
      approvedAt: timestamp
    });
    expect(parsePrivateLiveLedger({ ...initial, tokenBudget }).tokenBudget).toEqual(tokenBudget);
  });

  it("publishes only Token budget class while quote symbol, price, and observation stay private", () => {
    const initial = initialLedger();
    const tokenBudget = recordTokenQuoteObservation(createUnapprovedTokenBudget(initial.runId), {
      runId: initial.runId,
      quoteDigest: "a".repeat(64),
      contractSetHash: "b".repeat(64),
      chainId: "AELF",
      quoteStatus: "AVAILABLE",
      quoteSymbol: "ABCD",
      quoteObservedAt: timestamp,
      quoteExpiresAt: "2030-01-01T00:05:00.000Z",
      priceRaw: "400000000",
      feeEstimateRaw: "300000",
      reserveRaw: "700000",
      prerequisiteCount: 2,
      symbol: "ELF",
      decimals: 8
    });
    const evidence = sanitizeLiveEvidence({ ...initial, tokenBudget });
    const artifact = `${renderEvidenceJson(evidence)}\n${renderEvidenceMarkdown(evidence)}`;

    expect(evidence.cases.find(({ caseId }) => caseId === "TOKEN-01")?.observation).toContain("Budget class: TOKEN");
    expect(artifact).not.toContain("ABCD");
    expect(artifact).not.toContain("400000000");
    expect(artifact).not.toContain("quoteObservedAt");
    expect(artifact).not.toContain("providerPayload");
    expect(artifact).not.toContain("raw response");
  });

  it("fails closed across malformed private ledger schema and transition variants", () => {
    const initial = initialLedger();
    const candidates: unknown[] = [
      null,
      { ...initial, schemaVersion: 2 },
      { ...initial, startedAt: "2030-01-01T00:01:00.000Z", updatedAt: timestamp },
      { ...initial, mode: "STOPPED" },
      { ...initial, mode: "COMPLETE", rollbackVerified: false },
      { ...initial, activeDomain: "MISSING" },
      { ...initial, degraded: "false" },
      { ...initial, rollbackVerified: 1 },
      { ...initial, tokenBudget: { status: "UNAPPROVED", runId: "run-other" } },
      { ...initial, rollbackSnapshot: { ...initial.rollbackSnapshot, domainWriteFlags: [] } },
      { ...initial, openingConfiguration: { ...initial.openingConfiguration, gatewayWriteMode: "enabled" } },
      { ...initial, rollbackBindingDigest: "e".repeat(64) },
      { ...initial, rollbackVerified: true },
      { ...initial, rollbackSnapshot: {
        ...initial.rollbackSnapshot,
        domainWriteFlags: initial.rollbackSnapshot.domainWriteFlags.map((entry) => ({ ...entry, domain: "CORE" }))
      } },
      { ...initial, cases: "not-an-array" },
      { ...initial, cases: initial.cases.map((entry, index) => index === 0 ? { ...entry, chainId: "AELF" } : entry) },
      { ...initial, cases: initial.cases.map((entry, index) => index === 0 ? { ...entry, status: "FAILED" } : entry) },
      { ...initial, cases: initial.cases.map((entry, index) => index === 0 ? { ...entry, executedAt: false } : entry) },
      { ...initial, normalBudget: { ...initial.normalBudget, reservations: "not-an-array" } },
      { ...initial, normalBudget: { ...initial.normalBudget, decimals: 8.5 } }
    ];
    for (const candidate of candidates) {
      expect(() => parsePrivateLiveLedger(candidate)).toThrow();
    }

    const reserved = reserveNormalBudget(initial.normalBudget, {
      reservationId: "reservation-core-01",
      caseId: "CORE-01",
      operatorCaseCapRaw: "1000000",
      valueRaw: "800000",
      allowanceRaw: "100000",
      feeRaw: "100000",
      symbol: "ELF",
      decimals: 8
    });
    expect(() => parsePrivateLiveLedger({
      ...initial,
      normalBudget: { ...reserved, reservations: [...reserved.reservations, reserved.reservations[0]] }
    })).toThrow(/unique/iu);
    const confirmed = confirmNormalReservation(reserved, {
      reservationId: "reservation-core-01",
      confirmationId: "confirmation-core-01",
      valueRaw: "700000",
      allowanceRaw: "50000",
      feeRaw: "50000",
      symbol: "ELF",
      decimals: 8
    });
    expect(() => parsePrivateLiveLedger({
      ...initial,
      normalBudget: { ...confirmed, reservations: reserved.reservations }
    })).toThrow(/cannot remain active/iu);
  });

  it("covers truthful read PASS, failed NOT_RUN, quantity bounds, and rejects inconsistent projections", () => {
    const initial = initialLedger();
    const tokenBudget = recordTokenQuoteObservation(createUnapprovedTokenBudget(initial.runId), {
      runId: initial.runId,
      quoteDigest: "d".repeat(64),
      contractSetHash: "b".repeat(64),
      chainId: "AELF",
      quoteStatus: "AVAILABLE",
      quoteSymbol: "NYXQA",
      quoteObservedAt: timestamp,
      quoteExpiresAt: "2030-01-01T00:05:00.000Z",
      priceRaw: "200000000",
      feeEstimateRaw: "0",
      reserveRaw: "0",
      prerequisiteCount: 0,
      symbol: "ELF",
      decimals: 8
    });
    const tokenRead = {
      ...initial.cases.find(({ caseId }) => caseId === "TOKEN-01")!,
      status: "PASS" as const,
      dispatchState: "CONFIRMED" as const,
      observationCode: "READ_ONLY_CONFIRMED" as const,
      verifiedRead: verifiedRead()
    };
    const tokenLedger = replaceCase({ ...initial, tokenBudget }, "TOKEN-01", tokenRead);
    expect(sanitizeLiveEvidence(tokenLedger).cases.find(({ caseId }) => caseId === "TOKEN-01")).toMatchObject({
      status: "PASS",
      effectCount: 0,
      verifiedRead: {
        kind: "TOKEN_SEED_QUOTE",
        symbol: "NYXQA",
        status: "AVAILABLE",
        priceSymbol: "ELF",
        priceAmount: "2"
      },
      observation: expect.stringContaining("Verified TOKEN_SEED_QUOTE: NYXQA AVAILABLE at 2 ELF; effect count: 0.")
    });
    expect(JSON.stringify(sanitizeLiveEvidence(tokenLedger))).not.toMatch(/authorization|quoteId|contractSetHash|provider/iu);
    expect(() => sanitizeLiveEvidence(replaceCase({ ...initial, tokenBudget }, "TOKEN-01", {
      ...tokenRead,
      dispatchState: "NOT_STARTED"
    }))).toThrow(/verified read/iu);

    const failed = {
      ...initialLedger().cases[0]!,
      dispatchState: "FAILED" as const,
      observationCode: "FAILED_ON_CHAIN" as const
    };
    expect(sanitizeLiveEvidence(replaceCase(initialLedger(), "CORE-01", failed)).cases[0]?.observation).toMatch(/did not confirm/iu);
    expect(() => sanitizeLiveEvidence(replaceCase(initialLedger(), "CORE-01", {
      ...initialLedger().cases[0]!,
      dispatchState: "CONFIRMED",
      transactionReference
    }))).toThrow(/NOT_RUN/iu);

    const nft = {
      ...confirmedCase("NFT-01"),
      confirmedEffects: {
        ...confirmedCase("NFT-01").confirmedEffects!,
        publicValueRaw: "1",
        publicSymbol: "PRIVATECANDIDATE",
        publicDecimals: 0
      }
    };
    const nftEvidence = sanitizeLiveEvidence(settledLedger(nft));
    expect(nftEvidence.cases.find(({ caseId }) => caseId === "NFT-01")?.boundedValue).toBe(
      "0.007 ELF; quantity <= 1"
    );
    expect(JSON.stringify(nftEvidence)).not.toContain("PRIVATECANDIDATE");
    const tokenIssue = {
      ...confirmedCase("TOKEN-04"),
      confirmedEffects: {
        ...confirmedCase("TOKEN-04").confirmedEffects!,
        valueRaw: "0",
        publicValueRaw: "100000000000",
        publicSymbol: "WP05",
        publicDecimals: 8
      }
    };
    const tokenEvidence = sanitizeLiveEvidence(settledLedger(tokenIssue));
    expect(tokenEvidence.cases.find(({ caseId }) => caseId === "TOKEN-04")?.boundedValue).toBe(
      "Confirmed 0.001 ELF <= separately approved 2.02 ELF"
    );
    const tokenArtifact = `${renderEvidenceJson(tokenEvidence)}\n${renderEvidenceMarkdown(tokenEvidence)}`;
    expect(tokenArtifact).not.toContain("WP05");
    expect(tokenArtifact).not.toContain("ABCDE");
    expect(() => sanitizeLiveEvidence(replaceCase(settledLedger(confirmedCase("CORE-01")), "CORE-01", {
      ...confirmedCase("CORE-01"),
      confirmedEffects: { ...confirmedCase("CORE-01").confirmedEffects!, symbol: "bad-symbol" }
    }))).toThrow(/unit|match/iu);
  });

  it("validates the public schema and rendered text boundary independently", () => {
    const evidence = sanitizeLiveEvidence(initialLedger());
    expect(() => assertPublicEvidenceBoundary({ ...evidence, cases: evidence.cases.slice(1) })).toThrow(/inventory/iu);
    expect(() => assertPublicEvidenceBoundary({
      ...evidence,
      cases: evidence.cases.map((entry, index) => index === 0 ? { ...entry, caseId: "bad" } : entry)
    })).toThrow(/case ID/iu);
    expect(() => assertPublicEvidenceBoundary({
      ...evidence,
      cases: evidence.cases.map((entry, index) => index === 0 ? { ...entry, effectCount: 17 } : entry)
    })).toThrow(/effect count/iu);
    expect(() => assertPublicEvidenceBoundary({
      ...evidence,
      cases: evidence.cases.map((entry, index) => index === 0 ? { ...entry, observation: "" } : entry)
    })).toThrow(/content boundary/iu);
    expect(() => assertPublicEvidenceBoundary({
      ...evidence,
      cases: evidence.cases.map((entry, index) => index === 0 ? { ...entry, transactionReference: "not-a-reference" } : entry)
    })).toThrow(/transaction reference/iu);
    expect(() => assertPublicArtifactText("Bearer private-sentinel")).toThrow(/forbidden/iu);
    expect(() => assertPublicArtifactText("public\u0000artifact")).toThrow(/bounded/iu);
    expect(() => assertPublicArtifactText("x".repeat(1_048_577))).toThrow(/bounded/iu);
  });
});

function initialLedger(): PrivateLiveLedger {
  return createInitialLiveLedger({
    runId: "run-2030-sanitizer",
    revision: "abcdef1234567890",
    timestamp,
    normalCapRaw: "200000000",
    rollbackSnapshot: {
      gatewayWriteMode: "disabled",
      approvalProvider: "NYXID",
      domainWriteFlags: [
        { domain: "CORE", enabled: false },
        { domain: "AWAKEN", enabled: false },
        { domain: "DAO", enabled: false },
        { domain: "NFT", enabled: false },
        { domain: "TOKEN", enabled: false }
      ]
    }
  });
}

function blockedCase(
  caseId: LiveCaseId,
  prerequisiteCode: ExternalPrerequisiteCode
): PrivateLiveCase {
  const original = initialLedger().cases.find((entry) => entry.caseId === caseId)!;
  return {
    ...original,
    status: "BLOCKED_EXTERNAL",
    dispatchState: "NOT_STARTED",
    observationCode: "BLOCKED_BY_PREREQUISITE",
    prerequisiteCode
  };
}

function confirmedCase(caseId: string): PrivateLiveCase {
  const original = initialLedger().cases.find((entry) => entry.caseId === caseId)!;
  return {
    ...original,
    status: "PASS",
    dispatchState: "CONFIRMED",
    observationCode: "CONFIRMED_ON_CHAIN",
    prepareId: `prepare-${caseId.toLowerCase()}`,
    transactionReference,
    confirmedEffects: {
      confirmationId: `confirmation-${caseId.toLowerCase()}`,
      valueRaw: "700000",
      allowanceRaw: "50000",
      feeRaw: "50000",
      effectCount: 1,
      symbol: "ELF",
      decimals: 8
    }
  };
}

function verifiedRead() {
  return {
    verificationId: "verification-token-01",
    observedAt: timestamp,
    observationDigest: "d".repeat(64)
  } as const;
}

function settledLedger(privateCase: PrivateLiveCase): PrivateLiveLedger {
  const initial = initialLedger();
  const effects = privateCase.confirmedEffects!;
  const reservation = {
    reservationId: `reservation-${privateCase.caseId.toLowerCase()}`,
    caseId: privateCase.caseId,
    operatorCaseCapRaw: "202000000",
    valueRaw: "800000",
    allowanceRaw: "100000",
    feeRaw: "100000",
    symbol: "ELF",
    decimals: 8
  } as const;
  const confirmation = {
    reservationId: reservation.reservationId,
    confirmationId: effects.confirmationId,
    valueRaw: effects.valueRaw,
    allowanceRaw: effects.allowanceRaw,
    feeRaw: effects.feeRaw,
    symbol: effects.symbol,
    decimals: effects.decimals
  } as const;

  if (privateCase.caseId.startsWith("TOKEN-")) {
    const quote = {
      runId: initial.runId,
      quoteDigest: "a".repeat(64),
      contractSetHash: "b".repeat(64),
      chainId: "AELF",
      quoteStatus: "AVAILABLE",
      quoteSymbol: "ABCDE",
      quoteObservedAt: timestamp,
      quoteExpiresAt: "2030-01-01T00:05:00.000Z",
      priceRaw: "200000000",
      feeEstimateRaw: "300000",
      reserveRaw: "700000",
      prerequisiteCount: 2,
      symbol: "ELF",
      decimals: 8
    } as const;
    const observed = recordTokenQuoteObservation(createUnapprovedTokenBudget(initial.runId), quote);
    const approved = approveTokenBudget(observed, {
      ...quote,
      approvedCapRaw: "202000000",
      approvedAt: timestamp
    });
    const tokenBudget = confirmTokenReservation(reserveTokenBudget(approved, reservation), confirmation);
    return replaceCase({ ...initial, tokenBudget }, privateCase.caseId, privateCase);
  }

  const normalBudget = confirmNormalReservation(
    reserveNormalBudget(initial.normalBudget, { ...reservation, operatorCaseCapRaw: "1000000" }),
    confirmation
  );
  return replaceCase({ ...initial, normalBudget }, privateCase.caseId, privateCase);
}

function replaceCase(
  ledger: PrivateLiveLedger,
  caseId: string,
  replacement: PrivateLiveCase
): PrivateLiveLedger {
  return {
    ...ledger,
    cases: ledger.cases.map((entry) => entry.caseId === caseId ? replacement : entry)
  };
}
