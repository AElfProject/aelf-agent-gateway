# Research: AELF Reconciliation Review Closure

## Decision 1: Alias-group semantics

**Decision**: A supported alias group may contribute zero or one field per provider record. Two or more aliases are ambiguous and rejected even when their values are equal.

**Rationale**: Equal duplicated values still provide two competing evidence sources and can drift independently. This matches Mission 13's existing strict behavior for indexed/non-indexed aliases and closes the whole observed defect class.

**Alternatives considered**: first-value wins (shipped defect); accept equal duplicates (creates comparison/canonicalization ambiguity); uppercase-only (breaks supported compatibility payloads).

## Decision 2: Query identity is authoritative

**Decision**: A provider transaction id is optional for compatibility, but when present it must be unique, canonical, and exactly equal to the query txId.

**Rationale**: The operator asked about one transaction. Returning a different provider transaction as that result is a false reconciliation even if the other transaction's effect is internally valid.

**Alternatives considered**: trust provider identity (permits query/result substitution); ignore provider identity (loses useful consistency evidence); require it always (could regress pending/compatibility results that omit it).

## Decision 3: Validation placement

**Decision**: Use one AELF-specific ambiguity assertion in the existing transaction-effect domain boundary. The adapter invokes it before transaction-result normalization, and the direct projector entry point also invokes it.

**Rationale**: Adapter-first validation prevents ambiguous status or txId from selecting the control-flow branch. Projector validation prevents internal/direct callers from bypassing the same invariant. Keeping the assertion AELF-specific avoids an unrequested repository-wide provider policy.

**Alternatives considered**: patch each reader independently (repeat-prone); new generic provider package (scope expansion); route-only guard (adapter/direct callers remain unsafe).

## Decision 4: Mission 13 evidence chronology

**Decision**: Preserve the original accept metadata and historical FAIL report, then update current acceptance criteria with post-remediation verification and add terminal issue rows that point to both the failure and Mission 14 resolution.

**Rationale**: A current artifact must be useful without erasing the fact that the first post-merge review failed. Git history alone is insufficient for operators scanning mission files.

**Alternatives considered**: restore the old PASS matrix byte-for-byte (would omit the discovered bug); leave placeholders (fails the review gate); rewrite/delete the FAIL report (destroys evidence).

## Decision 5: Verification boundaries

**Decision**: Use table-driven adapter tests for the full alias family and two Fastify black-box cases for public conflict/mismatch behavior. Run all provider dependencies through offline substitutes.

**Rationale**: Unit coverage efficiently proves each alias group; the public tests prove error mapping, no partial effect, and redaction through the actual Gateway boundary.

**Alternatives considered**: only projector unit tests (misses status/identity/control flow); live RPC tests (non-deterministic and outside zero-write scope); precomputed service mocks (false black-box coverage).
