---
affected_files: []
cycle_number: 4
mission_slug: 9-v0-2-0-production-closure-01KX5E57
reproduction_command:
reviewed_at: '2026-07-10T15:22:43Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP02
---

---
cycle_number: 3
mission_slug: 9-v0-2-0-production-closure-01KX5E57
reviewed_at: '2026-07-10T23:22:00+08:00'
reviewer_agent: codex/reviewer-renata
verdict: rejected
wp_id: WP02
---

## Verdict: Changes requested

The cycle-2 owner/type-safe ACTIVE linkage fix is correct on both SQLite and Postgres: cross-owner, wrong-type, and missing wallets leave the provision unchanged with `STATE_MISMATCH`, while a matching owner/type wallet activates successfully. Atomic rollback tests are production-path and deletion-resistant.

### Blocking issue: masked/opaque validation still accepts token and clear-identifier forms

`assertOpaqueProviderReference` treats any bounded dot-separated base64url-like token as an opaque reference, and `assertSafeOptionalMetadata` does not reject raw JWT/API-token shapes. `assertMaskedIdentifier` also accepts a complete seven-digit local telephone number with decorative trailing `**`. These values reach the real SQLite repository and persist successfully, contradicting the data-model rule that `provider_ref` stores no key or token and that `maskedIdentifier` is semantically masked.

Reproduction evidence (production repository path, not a literal fixture):

```json
{"transitionOutcome":"UPDATED","persistedMaskedIdentifier":"5551234**","persistedProviderRef":"eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJvd25lciJ9.signature"}
```

Required remediation:

1. Reject known token/credential shapes before SQLite or Postgres writes, including JWT compact serialization and common API/provider token prefixes; retain valid opaque handles.
2. Require semantic masking for phone identifiers so a complete local/national number plus decorative mask characters is rejected; retain genuinely redacted phone/email displays.
3. Add shared repository-contract regressions that invoke the production SQLite and Postgres repository paths and assert the rejected values are not persisted.

### Mandatory anti-pattern checklist

1. Dead code: PASS — new repositories/UoW have production callers through SQLite/Postgres bundles; downstream service wiring belongs to dependent WPs.
2. Synthetic-fixture test: PASS — rollback, linkage, and repository tests invoke production code; deleting the SQLite transaction wrapper made the rollback test fail with a persisted row.
3. Silent empty return: PASS — no silent catch-and-empty path; empty recovery results and conflict `undefined` values are typed contract outcomes.
4. FR coverage: FAIL — FR-005/C-001 persistence-boundary behavior lacks token-shape and semantic local-phone assertions.
5. Frozen surface: PASS — WP02 commits do not modify frozen public/worker contract surfaces.
6. Locked decision: FAIL — persisted token-shaped `provider_ref` contradicts the explicit no-token rule in `data-model.md` and C-001.
7. Shared-file ownership: PASS — no WP02 changed file is shared with another lane in `lanes.json` (noting `src/db/postgres-client.ts` is absent from the generated ownership map).
8. Production fragility: N/A — no new bare `raise`; fail-loud validation occurs before writes.

Validation completed: full suite 327 passed/3 skipped; targeted WP suite 13 passed/3 skipped; lint, build, and security suite passed. Live Postgres tests were skipped because `GATEWAY_POSTGRES_TEST_DSN` is unset. Coverage ran successfully but reports 83.27% statements, 72.05% branches, and 83.24% lines; enforcement is assigned to WP08.
