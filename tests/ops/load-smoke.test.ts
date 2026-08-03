import { describe, expect, it } from "vitest";
import { runLocalLoadSmoke } from "../../scripts/load-smoke.js";

describe("deterministic local load smoke", () => {
  it("covers read-only concurrency, policy denial, and poller idempotency without external credentials", async () => {
    const summary = await runLocalLoadSmoke({ portfolioConcurrency: 6 });

    expect(summary).toMatchObject({
      healthStatusCode: 200,
      portfolioRequests: 6,
      portfolioProviderCalls: 6,
      policyDenied: true,
      policyDeniedCreatedIntents: 0,
      policyDeniedCreatedApprovals: 0,
      balanceProviderCallsDuringDeniedPrepare: 0,
      pollerFirstRun: {
        scanned: 1,
        updated: 1,
        stillPending: 1
      },
      pollerSecondRun: {
        scanned: 1,
        updated: 0,
        stillPending: 1
      }
    });
    expect(summary.catalogOperationCount).toBeGreaterThanOrEqual(20);
    expect(summary.auditEventsObserved).toBeGreaterThanOrEqual(1);
  });
});
