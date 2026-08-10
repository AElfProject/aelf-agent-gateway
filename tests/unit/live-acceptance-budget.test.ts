import { describe, expect, it } from "vitest";
import {
  EXTERNAL_PREREQUISITE_CODES,
  LIVE_CASE_CATALOG,
  LiveAcceptanceError,
  approveTokenBudget,
  confirmNormalReservation,
  createNormalBudget,
  createUnapprovedTokenBudget,
  livePrerequisiteNextAction,
  normalBudgetSnapshot,
  confirmTokenReservation,
  recordTokenQuoteObservation,
  reserveNormalBudget,
  reserveTokenBudget,
  tokenBudgetSnapshot,
  revalidateTokenBudget
} from "../../src/domain/live-acceptance.js";

const elfUnit = { symbol: "ELF", decimals: 8 } as const;

describe("live acceptance case catalog", () => {
  it("defines one stable closed descriptor for every supported live family", () => {
    expect(LIVE_CASE_CATALOG.map(({ caseId }) => caseId)).toEqual([
      "CORE-01",
      "CORE-02",
      "AWAKEN-01",
      "DAO-01",
      "DAO-02",
      "NFT-01",
      "NFT-02",
      "NFT-03",
      "NFT-04",
      "NFT-05",
      "TOKEN-01",
      "TOKEN-02",
      "TOKEN-03",
      "TOKEN-04"
    ]);
    expect(new Set(LIVE_CASE_CATALOG.map(({ caseId }) => caseId)).size).toBe(LIVE_CASE_CATALOG.length);
    expect(LIVE_CASE_CATALOG.every(({ budgetClass }) => budgetClass === "NORMAL" || budgetClass === "TOKEN")).toBe(true);
    expect(LIVE_CASE_CATALOG.every(({ initialStatus }) => initialStatus === "NOT_RUN")).toBe(true);
    expect(LIVE_CASE_CATALOG.filter(({ classification }) => classification === "WRITE")).toSatisfy(
      (descriptors: typeof LIVE_CASE_CATALOG) => descriptors.every(({ scenarioCapRaw }) => scenarioCapRaw !== undefined)
    );
  });

  it("keeps every external prerequisite closed and mapped to bounded public action text", () => {
    expect(EXTERNAL_PREREQUISITE_CODES).toContain("OWNED_COLLECTION");
    expect(EXTERNAL_PREREQUISITE_CODES).toContain("MAINCHAIN_FUNDING");
    expect(EXTERNAL_PREREQUISITE_CODES).toContain("TOKEN_CREATE_SYNC");
    for (const code of EXTERNAL_PREREQUISITE_CODES) {
      const nextAction = livePrerequisiteNextAction(code);
      expect(nextAction.length).toBeGreaterThan(10);
      expect(nextAction.length).toBeLessThanOrEqual(500);
      expect(nextAction).not.toMatch(/(?:\/Users\/|\/home\/|file:\/\/|https?:\/\/|0x[0-9a-f]{40})/iu);
    }
  });
});

describe("normal live budget", () => {
  it("accepts only a positive explicit cap no greater than two ELF", () => {
    expect(normalBudgetSnapshot(createNormalBudget({ ...elfUnit, capRaw: "200000000" }))).toEqual({
      capRaw: "200000000",
      confirmedRaw: "0",
      remainingRaw: "200000000",
      reservedRaw: "0"
    });

    for (const capRaw of ["0", "-1", "200000001", "2.0", "01", "9223372036854775808"]) {
      expect(() => createNormalBudget({ ...elfUnit, capRaw }), capRaw).toThrow(LiveAcceptanceError);
    }
  });

  it("reserves worst-case value, allowance exposure, and fee before prepare", () => {
    const budget = createNormalBudget({ ...elfUnit, capRaw: "200000000" });
    const reserved = reserveNormalBudget(budget, {
      reservationId: "reservation-core-01",
      caseId: "CORE-01",
      operatorCaseCapRaw: "1000000",
      valueRaw: "800000",
      allowanceRaw: "100000",
      feeRaw: "100000",
      ...elfUnit
    });

    expect(normalBudgetSnapshot(reserved)).toEqual({
      capRaw: "200000000",
      confirmedRaw: "0",
      remainingRaw: "199000000",
      reservedRaw: "1000000"
    });
  });

  it("fails closed when a reservation exceeds the descriptor, operator, or aggregate cap", () => {
    const budget = createNormalBudget({ ...elfUnit, capRaw: "1000000" });
    const base = {
      reservationId: "reservation-core-01",
      caseId: "CORE-01" as const,
      operatorCaseCapRaw: "1000000",
      valueRaw: "900000",
      allowanceRaw: "0",
      feeRaw: "100000",
      ...elfUnit
    };

    expect(() => reserveNormalBudget(budget, { ...base, valueRaw: "900001" })).toThrow(/scenario cap/iu);
    expect(() => reserveNormalBudget(budget, { ...base, operatorCaseCapRaw: "999999" })).toThrow(/operator cap/iu);

    const first = reserveNormalBudget(budget, base);
    expect(() => reserveNormalBudget(first, { ...base, reservationId: "reservation-core-02", caseId: "CORE-02" })).toThrow(
      /remaining/iu
    );
  });

  it("settles confirmed effects idempotently and re-opens only the unused reservation", () => {
    const budget = reserveNormalBudget(createNormalBudget({ ...elfUnit, capRaw: "200000000" }), {
      reservationId: "reservation-core-01",
      caseId: "CORE-01",
      operatorCaseCapRaw: "1000000",
      valueRaw: "800000",
      allowanceRaw: "100000",
      feeRaw: "100000",
      ...elfUnit
    });
    const confirmation = {
      reservationId: "reservation-core-01",
      confirmationId: "confirmation-core-01",
      valueRaw: "700000",
      allowanceRaw: "50000",
      feeRaw: "50000",
      ...elfUnit
    } as const;

    const settled = confirmNormalReservation(budget, confirmation);
    expect(normalBudgetSnapshot(settled)).toEqual({
      capRaw: "200000000",
      confirmedRaw: "800000",
      remainingRaw: "199200000",
      reservedRaw: "0"
    });
    expect(confirmNormalReservation(settled, confirmation)).toEqual(settled);
    expect(() =>
      confirmNormalReservation(settled, { ...confirmation, feeRaw: "50001" })
    ).toThrow(/confirmation/iu);
  });

  it("rejects missing fees, unknown effects, unit drift, negatives, and overflow", () => {
    const budget = reserveNormalBudget(createNormalBudget({ ...elfUnit, capRaw: "200000000" }), {
      reservationId: "reservation-core-01",
      caseId: "CORE-01",
      operatorCaseCapRaw: "1000000",
      valueRaw: "800000",
      allowanceRaw: "100000",
      feeRaw: "100000",
      ...elfUnit
    });
    const valid = {
      reservationId: "reservation-core-01",
      confirmationId: "confirmation-core-01",
      valueRaw: "700000",
      allowanceRaw: "50000",
      feeRaw: "50000",
      ...elfUnit
    };

    expect(() => confirmNormalReservation(budget, { ...valid, feeRaw: undefined })).toThrow(/fee/iu);
    expect(() => confirmNormalReservation(budget, { ...valid, effectKind: "MYSTERY" })).toThrow(/effect/iu);
    expect(() => confirmNormalReservation(budget, { ...valid, symbol: "USDT" })).toThrow(/unit/iu);
    expect(() => confirmNormalReservation(budget, { ...valid, valueRaw: "-1" })).toThrow(/negative|canonical/iu);
    expect(() => confirmNormalReservation(budget, { ...valid, valueRaw: "9223372036854775808" })).toThrow(/overflow/iu);
  });

  it("rejects duplicate/unknown reservations, over-confirmation, and corrupted accounting", () => {
    const input = {
      reservationId: "reservation-core-01",
      caseId: "CORE-01" as const,
      operatorCaseCapRaw: "1000000",
      valueRaw: "800000",
      allowanceRaw: "100000",
      feeRaw: "100000",
      ...elfUnit
    };
    const reserved = reserveNormalBudget(createNormalBudget({ ...elfUnit, capRaw: "200000000" }), input);
    expect(() => reserveNormalBudget(reserved, input)).toThrow(/unique/iu);
    expect(() => reserveNormalBudget(createNormalBudget({ ...elfUnit, capRaw: "200000000" }), {
      ...input,
      caseId: "TOKEN-01"
    })).toThrow(/normal write budget/iu);
    expect(() => reserveNormalBudget(createNormalBudget({ ...elfUnit, capRaw: "200000000" }), {
      ...input,
      caseId: "MISSING-99"
    })).toThrow(/closed catalog/iu);
    expect(() => confirmNormalReservation(reserved, {
      reservationId: "missing-reservation",
      confirmationId: "confirmation-missing",
      valueRaw: "1",
      allowanceRaw: "0",
      feeRaw: "0",
      ...elfUnit
    })).toThrow(/matching reservation/iu);
    expect(() => confirmNormalReservation(reserved, {
      reservationId: input.reservationId,
      confirmationId: "confirmation-over-cap",
      valueRaw: "900000",
      allowanceRaw: "100000",
      feeRaw: "100000",
      ...elfUnit
    })).toThrow(/worst-case reservation/iu);

    expect(() => normalBudgetSnapshot({
      ...createNormalBudget({ ...elfUnit, capRaw: "1000000" }),
      reservations: [{
        ...input,
        exposureRaw: "2000000",
        valueRaw: "2000000",
        allowanceRaw: "0",
        feeRaw: "0"
      }]
    })).toThrow(/exceeds its cap/iu);
    expect(() => normalBudgetSnapshot({
      ...reserved,
      reservations: reserved.reservations.map((entry) => ({ ...entry, exposureRaw: "999999" }))
    })).toThrow(/inconsistent/iu);
    expect(() => normalBudgetSnapshot({ ...reserved, capRaw: "200000001" })).toThrow(/exceeds 2 ELF/iu);
  });

  it("rejects invalid identifiers, non-string raw values, and raw-sum overflow", () => {
    const budget = createNormalBudget({ ...elfUnit, capRaw: "200000000" });
    const base = {
      reservationId: "reservation-core-01",
      caseId: "CORE-01" as const,
      operatorCaseCapRaw: "1000000",
      valueRaw: "1",
      allowanceRaw: "0",
      feeRaw: "0",
      ...elfUnit
    };
    expect(() => reserveNormalBudget(budget, { ...base, reservationId: "x" })).toThrow(/ID is invalid/iu);
    expect(() => reserveNormalBudget(budget, { ...base, valueRaw: 1 })).toThrow(/integer string/iu);
    expect(() => reserveNormalBudget(budget, {
      ...base,
      operatorCaseCapRaw: "9223372036854775807",
      valueRaw: "9223372036854775807",
      allowanceRaw: "1"
    })).toThrow(/sum overflow/iu);
  });
});

describe("independent Token live budget", () => {
  const quote = {
    runId: "run-20260806-a",
    quoteDigest: "a".repeat(64),
    contractSetHash: "b".repeat(64),
    chainId: "AELF" as const,
    quoteStatus: "AVAILABLE" as const,
    quoteSymbol: "ABCDE",
    quoteObservedAt: "2030-01-01T00:00:00.000Z",
    quoteExpiresAt: "2030-01-01T00:05:00.000Z",
    priceRaw: "200000000",
    feeEstimateRaw: "300000",
    reserveRaw: "700000",
    prerequisiteCount: 2,
    ...elfUnit
  };

  const observedTokenBudget = () =>
    recordTokenQuoteObservation(createUnapprovedTokenBudget(quote.runId), quote);

  it("always starts UNAPPROVED and cannot inherit the normal two-ELF cap", () => {
    expect(createUnapprovedTokenBudget("run-20260806-a")).toEqual({
      status: "UNAPPROVED",
      runId: "run-20260806-a"
    });
    expect(createNormalBudget({ ...elfUnit, capRaw: "200000000" })).not.toHaveProperty("status", "APPROVED");
  });

  it("records configured-provider quote facts privately without turning them into approval", () => {
    for (const observed of [
      { quoteSymbol: "A", priceRaw: "400000000" },
      { quoteSymbol: "ABCD", priceRaw: "400000000" },
      { quoteSymbol: "ABCDE", priceRaw: "200000000" },
      { quoteSymbol: "ABCDEFGHIJ", priceRaw: "200000000" }
    ]) {
      const budget = recordTokenQuoteObservation(createUnapprovedTokenBudget(quote.runId), {
        ...quote,
        ...observed
      });
      expect(budget).toMatchObject({
        status: "UNAPPROVED",
        quoteObservation: {
          quoteSymbol: observed.quoteSymbol,
          priceRaw: observed.priceRaw,
          quoteObservedAt: quote.quoteObservedAt,
          quoteExpiresAt: quote.quoteExpiresAt
        }
      });
    }

    expect(() => recordTokenQuoteObservation(createUnapprovedTokenBudget(quote.runId), {
      ...quote,
      quoteSymbol: "ABCDEFGHIJK"
    })).toThrow(/quote symbol/iu);
    expect(() => recordTokenQuoteObservation(createUnapprovedTokenBudget(quote.runId), {
      ...quote,
      quoteSymbol: "AB1"
    })).toThrow(/quote symbol/iu);
  });

  it("keeps a four-ELF observed quote independent from the normal two-ELF budget", () => {
    const observed = recordTokenQuoteObservation(createUnapprovedTokenBudget(quote.runId), {
      ...quote,
      quoteSymbol: "ABCD",
      priceRaw: "400000000"
    });

    expect(observed.status).toBe("UNAPPROVED");
    expect(observed.quoteObservation?.priceRaw).toBe("400000000");
    expect(() => createNormalBudget({ ...elfUnit, capRaw: "400000000" })).toThrow(/2 ELF/iu);
  });

  it("binds explicit approval to this run, available quote, contract set, expiry, and complete cap", () => {
    const approved = approveTokenBudget(observedTokenBudget(), {
      ...quote,
      approvedCapRaw: "201000000",
      approvedAt: "2030-01-01T00:00:00.000Z"
    });

    expect(approved).toMatchObject({
      status: "APPROVED",
      runId: quote.runId,
      quoteDigest: quote.quoteDigest,
      contractSetHash: quote.contractSetHash,
      approvedCapRaw: "201000000"
    });
    expect(tokenBudgetSnapshot(approved)).toEqual({
      capRaw: "201000000",
      confirmedRaw: "0",
      remainingRaw: "201000000",
      reservedRaw: "0"
    });
    expect(revalidateTokenBudget(approved, quote, "2030-01-01T00:01:00.000Z")).toEqual(approved);
  });

  it("reserves and settles Token stages against one independent aggregate cap", () => {
    const approved = approveTokenBudget(observedTokenBudget(), {
      ...quote,
      approvedCapRaw: "202000000",
      approvedAt: "2030-01-01T00:00:00.000Z"
    });
    const purchase = reserveTokenBudget(approved, {
      reservationId: "reservation-token-02",
      caseId: "TOKEN-02",
      operatorCaseCapRaw: "201000000",
      valueRaw: "200000000",
      allowanceRaw: "0",
      feeRaw: "1000000",
      ...elfUnit
    });
    expect(tokenBudgetSnapshot(purchase)).toEqual({
      capRaw: "202000000",
      confirmedRaw: "0",
      remainingRaw: "1000000",
      reservedRaw: "201000000"
    });
    expect(() => reserveTokenBudget(purchase, {
      reservationId: "reservation-token-02",
      caseId: "TOKEN-02",
      operatorCaseCapRaw: "201000000",
      valueRaw: "200000000",
      allowanceRaw: "0",
      feeRaw: "1000000",
      ...elfUnit
    })).toThrow(/unique/iu);
    expect(() => reserveTokenBudget(approved, {
      reservationId: "reservation-core-01",
      caseId: "CORE-01",
      operatorCaseCapRaw: "1000000",
      valueRaw: "800000",
      allowanceRaw: "0",
      feeRaw: "100000",
      ...elfUnit
    })).toThrow(/Token write budget/iu);
    expect(() => reserveTokenBudget(approved, {
      reservationId: "reservation-token-02",
      caseId: "TOKEN-02",
      operatorCaseCapRaw: "200999999",
      valueRaw: "200000000",
      allowanceRaw: "0",
      feeRaw: "1000000",
      ...elfUnit
    })).toThrow(/operator Token cap/iu);
    expect(() => reserveTokenBudget(purchase, {
      reservationId: "reservation-token-03",
      caseId: "TOKEN-03",
      operatorCaseCapRaw: "1000001",
      valueRaw: "0",
      allowanceRaw: "0",
      feeRaw: "1000001",
      ...elfUnit
    })).toThrow(/remaining Token budget/iu);
    expect(() => confirmTokenReservation(purchase, {
      reservationId: "reservation-token-02",
      confirmationId: "confirmation-token-02",
      valueRaw: "200000000",
      allowanceRaw: "0",
      feeRaw: undefined,
      ...elfUnit
    })).toThrow(/fee/iu);

    const confirmed = confirmTokenReservation(purchase, {
      reservationId: "reservation-token-02",
      confirmationId: "confirmation-token-02",
      valueRaw: "200000000",
      allowanceRaw: "0",
      feeRaw: "500000",
      ...elfUnit
    });
    expect(tokenBudgetSnapshot(confirmed)).toEqual({
      capRaw: "202000000",
      confirmedRaw: "200500000",
      remainingRaw: "1500000",
      reservedRaw: "0"
    });
    expect(confirmTokenReservation(confirmed, {
      reservationId: "reservation-token-02",
      confirmationId: "confirmation-token-02",
      valueRaw: "200000000",
      allowanceRaw: "0",
      feeRaw: "500000",
      ...elfUnit
    })).toEqual(confirmed);
    expect(() => confirmTokenReservation(confirmed, {
      reservationId: "reservation-token-02",
      confirmationId: "confirmation-token-02",
      valueRaw: "200000000",
      allowanceRaw: "0",
      feeRaw: "500001",
      ...elfUnit
    })).toThrow(/does not match/iu);
  });

  it("invalidates approval rather than migrating it across quote or run drift", () => {
    const approved = approveTokenBudget(observedTokenBudget(), {
      ...quote,
      approvedCapRaw: "201000000",
      approvedAt: "2030-01-01T00:00:00.000Z"
    });

    for (const drift of [
      { quoteDigest: "c".repeat(64) },
      { contractSetHash: "d".repeat(64) },
      { runId: "run-20260806-b" },
      { chainId: "tDVV" as const },
      { priceRaw: "200000001" },
      { quoteStatus: "UNKNOWN" as const },
      { checkedAt: "2030-01-01T00:05:00.000Z" }
    ]) {
      const checkedAt = "checkedAt" in drift ? drift.checkedAt : "2030-01-01T00:01:00.000Z";
      const bindingDrift = { ...drift } as Record<string, unknown>;
      delete bindingDrift.checkedAt;
      expect(
        revalidateTokenBudget(approved, {
          ...quote,
          ...bindingDrift
        }, checkedAt),
        JSON.stringify(drift)
      ).toEqual({ status: "UNAPPROVED", runId: drift.runId ?? quote.runId });
    }
  });

  it("rejects unavailable quotes and incomplete or implicit caps", () => {
    const initial = observedTokenBudget();
    expect(() => approveTokenBudget(initial, { ...quote, approvedCapRaw: "200999999", approvedAt: "2030-01-01T00:00:00.000Z" })).toThrow(
      /complete Token cap/iu
    );
    expect(() => approveTokenBudget(initial, { ...quote, quoteStatus: "UNKNOWN", approvedCapRaw: "201000000", approvedAt: "2030-01-01T00:00:00.000Z" })).toThrow(
      /available|observed/iu
    );
    expect(() => approveTokenBudget(initial, { ...quote, approvedCapRaw: undefined, approvedAt: "2030-01-01T00:00:00.000Z" })).toThrow(
      /explicit/iu
    );
  });

  it("rejects stale/wrong-run approvals and malformed quote bindings", () => {
    const initial = observedTokenBudget();
    const otherRun = recordTokenQuoteObservation(createUnapprovedTokenBudget("run-other"), {
      ...quote,
      runId: "run-other"
    });
    expect(() => approveTokenBudget(otherRun, {
      ...quote,
      approvedCapRaw: "201000000",
      approvedAt: "2030-01-01T00:00:00.000Z"
    })).toThrow(/current run/iu);
    expect(() => approveTokenBudget(initial, {
      ...quote,
      approvedCapRaw: "201000000",
      approvedAt: quote.quoteExpiresAt
    })).toThrow(/expired/iu);
    expect(() => recordTokenQuoteObservation(createUnapprovedTokenBudget(quote.runId), {
      ...quote,
      chainId: "tDVV",
    })).toThrow(/AELF/iu);
    expect(() => recordTokenQuoteObservation(createUnapprovedTokenBudget(quote.runId), {
      ...quote,
      prerequisiteCount: 17,
    })).toThrow(/prerequisite count/iu);
    expect(() => recordTokenQuoteObservation(createUnapprovedTokenBudget(quote.runId), {
      ...quote,
      quoteDigest: "NOT-A-DIGEST",
    })).toThrow(/digest/iu);
    expect(() => recordTokenQuoteObservation(createUnapprovedTokenBudget(quote.runId), {
      ...quote,
      symbol: "USDT",
    })).toThrow(/ELF raw unit/iu);
    expect(() => recordTokenQuoteObservation(createUnapprovedTokenBudget(quote.runId), {
      ...quote,
      quoteExpiresAt: "2030-02-30T00:05:00.000Z",
    })).toThrow(/valid UTC/iu);
    expect(revalidateTokenBudget(initial, quote, "2030-01-01T00:01:00.000Z")).toBe(initial);
  });
});
