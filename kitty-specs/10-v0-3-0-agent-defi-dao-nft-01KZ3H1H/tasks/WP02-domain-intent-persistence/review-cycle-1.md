---
affected_files:
  - path: src/domain/domain-intent.ts
  - path: tests/unit/domain-intent.test.ts
cycle_number: 1
mission_slug: 10-v0-3-0-agent-defi-dao-nft-01KZ3H1H
reproduction_command: pnpm exec vitest run tests/unit/domain-intent.test.ts
reviewed_at: '2026-08-03T10:50:00Z'
reviewer_agent: codex
verdict: rejected
wp_id: WP02
review_artifact_override_at: "2026-08-03T10:54:01Z"
review_artifact_override_actor: "operator"
review_artifact_override_wp_id: "WP02"
review_artifact_override_reason: "Arbiter override after review cycle 2: both cycle-1 findings are fixed and independently reverified; prototype keys fail closed, lowercase digest canonicalization passes, 739 tests and live Postgres gates are green"
---

# WP02 Review Cycle 1

## Verdict

Changes requested. Persistence, backend parity, idempotency, precision, size limits, and secret-key rejection are otherwise well covered and pass the declared validation gates.

## Required Fixes

1. **Reject prototype-pollution keys before canonical object assignment.** `assertPublicKey()` normalizes `__proto__` to `proto`, so its explicit `__proto__` comparison is unreachable. `normalizePublicJson()` then assigns the key into a normal `{}` object, invoking the legacy prototype setter instead of producing a canonical own property. Add a regression test using `JSON.parse('{"__proto__":{"polluted":true}}')`; it must fail closed, and no object prototype may change. Reject the original dangerous keys and/or build canonical maps with a null prototype.
2. **Enforce one canonical digest representation.** Persisted `payloadHash` and provider snapshot `digest` currently accept uppercase hex and compare via `toLowerCase()`, while builders emit lowercase. Require lowercase 64-character SHA-256 hex at the persistence boundary so SQLite/Postgres rows cannot contain multiple textual representations of the same immutable digest. Add tamper/canonical-format tests.

## Anti-pattern Checklist

- Dead code: N/A for the shared orchestration service in this foundation WP; WP04-WP06 are declared consumers and the service is exercised through both backend contracts.
- Synthetic-fixture test: PASS.
- Silent empty return: PASS.
- FR coverage: PASS for the WP02 slices of FR-012, FR-013, FR-015, and FR-019; send-time behavior remains assigned to WP07.
- Frozen surface: PASS.
- Locked decision: PASS.
- Shared-file ownership: PASS; shared persistence files are explicitly owned by WP02.
- Production fragility: PASS; validation failures are intentional fail-closed boundaries.
