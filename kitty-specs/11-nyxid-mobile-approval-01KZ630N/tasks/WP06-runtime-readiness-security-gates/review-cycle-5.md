---
affected_files: []
cycle_number: 5
mission_slug: 11-nyxid-mobile-approval-01KZ630N
reproduction_command:
reviewed_at: '2026-08-05T23:51:26Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP06
---

---
affected_files:
- src/app.ts
- tests/integration/runtime-composition.test.ts
cycle_number: 4
mission_slug: 11-nyxid-mobile-approval-01KZ630N
reproduction_command: live GET /approvals/{id} through the hosted NyxID proxy
reviewed_at: '2026-08-05T23:35:00Z'
reviewer_agent: live-acceptance
verdict: rejected
wp_id: WP06
---

# WP06 live acceptance feedback

Verdict: REJECT. The production composition omits the external approval delivery repository from `ApprovalService`.

The NyxID delivery worker successfully creates and delivers an external approval, but `GET /approvals/{id}` cannot project `deliveryStatus` or `externalExpiresAt` because `buildApprovalOptions` does not pass `externalApprovalDeliveryRepository`. The live response therefore hides the actual provider delivery state even though the repository contains it.

Required remediation:

- Pass the already-composed `ExternalApprovalDeliveryRepository` into `ApprovalService` from `src/app.ts` without changing the service contract or auth boundary.
- Add a production-shaped `buildApp` integration test that creates a NyxID approval plus external delivery and proves `GET /approvals/{id}` returns the provider delivery projection.
- Apply the deletion test: the new test must fail when the repository wiring is removed.
- Run the focused runtime/composition test, build, lint, and the full suite before returning WP06 for independent review.
