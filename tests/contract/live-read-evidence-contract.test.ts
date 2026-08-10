import { describe, expect, it } from "vitest";
import {
  assertPublicEvidenceBoundary,
  createInitialLiveLedger,
  createUnapprovedTokenBudget,
  recordTokenQuoteObservation,
  sanitizeLiveEvidence,
  type PrivateLiveCase
} from "../../src/domain/live-acceptance.js";
import { renderEvidenceJson } from "../../scripts/publish-live-evidence.js";

const timestamp = "2030-01-01T00:00:00.000Z";
const verifiedReadLiteral = "{\"kind\":\"TOKEN_SEED_QUOTE\",\"symbol\":\"NYXQA\",\"status\":\"AVAILABLE\",\"priceSymbol\":\"ELF\",\"priceAmount\":\"2\"}";

describe("TOKEN-01 public verified-read contract", () => {
  it("round-trips the pinned object byte-for-byte without private quote state", () => {
    const initial = createInitialLiveLedger({
      runId: "run-token-read-contract",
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
    const quoteDigest = "d".repeat(64);
    const tokenBudget = recordTokenQuoteObservation(createUnapprovedTokenBudget(initial.runId), {
      runId: initial.runId,
      quoteDigest,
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
    const tokenCase = initial.cases.find(({ caseId }) => caseId === "TOKEN-01")!;
    const verifiedCase: PrivateLiveCase = {
      ...tokenCase,
      status: "PASS",
      dispatchState: "CONFIRMED",
      observationCode: "READ_ONLY_CONFIRMED",
      verifiedRead: {
        verificationId: "verification-token-01",
        observedAt: timestamp,
        observationDigest: quoteDigest
      }
    };
    const evidence = sanitizeLiveEvidence({
      ...initial,
      tokenBudget,
      cases: initial.cases.map((entry) => entry.caseId === "TOKEN-01" ? verifiedCase : entry)
    });
    const row = evidence.cases.find(({ caseId }) => caseId === "TOKEN-01")!;

    expect(Object.keys(row.verifiedRead!)).toEqual([
      "kind", "symbol", "status", "priceSymbol", "priceAmount"
    ]);
    expect(JSON.stringify(row.verifiedRead)).toBe(verifiedReadLiteral);
    expect(Buffer.byteLength(JSON.stringify(row.verifiedRead))).toBe(Buffer.byteLength(verifiedReadLiteral));
    expect(() => assertPublicEvidenceBoundary(JSON.parse(renderEvidenceJson(evidence)))).not.toThrow();

    const rendered = JSON.stringify(evidence);
    expect(rendered).not.toMatch(
      /quoteId|quoteDigest|quotedAt|expiresAt|contractSetHash|authorization|provider|priceRaw|verificationId|observationDigest/iu
    );

    const forbidden = structuredClone(evidence) as unknown as {
      cases: Array<Record<string, unknown>>;
    };
    const forbiddenRow = forbidden.cases.find((entry) => entry.caseId === "TOKEN-01")!;
    forbiddenRow.verifiedRead = { ...(forbiddenRow.verifiedRead as object), quoteId: "private-quote" };
    expect(() => assertPublicEvidenceBoundary(forbidden)).toThrow(/unknown|field/iu);
  });
});
