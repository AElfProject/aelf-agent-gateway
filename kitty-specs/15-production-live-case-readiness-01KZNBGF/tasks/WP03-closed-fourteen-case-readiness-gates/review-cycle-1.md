# WP03 Review Cycle 1

## Blocking Findings

### 1. New readiness service has no production caller and its caller test is vacuous

**Severity**: BLOCKER  
**Acceptance mapping**: WP anti-pattern 1 (dead code), WP anti-pattern 2 (synthetic-fixture test), T016 deletion sensitivity, Definition of Done production surface requirement.

`src/services/live-case-readiness-service.ts` introduces the public `LiveCaseReadinessService`, but a non-test call-site search finds no import or construction in `src/` or `scripts/`; the only consumers are unit tests. The test named `has explicit production callers for every case` in `tests/unit/live-case-readiness-service.test.ts` only concatenates source text and checks that reader method names occur. It does not execute or verify a production composition path, so deleting every real caller would leave the test green.

**Required remediation**:

1. Add the smallest architecture-correct production composition caller for `LiveCaseReadinessService` within an explicitly coordinated WP ownership boundary, or revise WP03/WP04 dependency and ownership metadata before implementation if composition must remain exclusively in WP04.
2. Replace the source-string caller assertion with a deletion-sensitive test that invokes the real production entry point and fails when the service wiring or a case-specific reader mapping is removed.
3. Preserve the prohibition on editing `scripts/live-acceptance.ts` or `src/app.ts` under WP03 unless Kitty planning artifacts explicitly reassign that ownership first.

### 2. TOKEN-01 public evidence does not round-trip the pinned contract shape

**Severity**: BLOCKER  
**Acceptance mapping**: Contract round-trip gate, FR-006, FR-010, C-006, T016 public projection.

`kitty-specs/15-production-live-case-readiness-01KZNBGF/contracts/live-case-readiness.md` lines 35-50 pin a public `verifiedRead` object containing `kind`, `symbol`, `status`, `priceSymbol`, and `priceAmount`. `src/domain/live-acceptance.ts` instead appends those values to the free-text `observation` field and emits no `verifiedRead` property. The updated unit and ops tests assert the divergent string representation rather than the contract example.

**Required remediation**:

1. Make the public evidence implementation, schema, renderer, and tests round-trip the pinned `verifiedRead` JSON example verbatim while preserving strict allowlisting and backward-compatibility/versioning rules; or formally revise and re-analyze the mission contract before changing implementation expectations.
2. Add a byte/shape-sensitive contract test covering the exact keys and values in the contract example and proving `quoteId`, expiry, contract-set hash, authorization, provider raw payload, and private state remain absent.

## Revalidation Required

After remediation, rerun focused and full tests, typecheck, build, contract, architecture, security, dependency audit, secret scan, diff checks, and the isolated registry-deletion mutation. WP04 depends on WP03 and must not consume this rejected implementation until WP03 is re-reviewed and approved; rebase any already-started WP04 work after the corrected WP03 commit lands.
