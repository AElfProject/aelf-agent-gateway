# Research: Truthful Live Blocker Classification

## Scope

This research is bounded to Mission 15 DRIFT-1. It does not re-evaluate provider product APIs,
change wallet authorization, or authorize a chain write. The question is how a failed typed read
must travel through readiness, runner state, and public evidence without becoming a fabricated
external prerequisite.

## Evidence Summary

1. `src/services/live-case-readiness-service.ts` catches every reader exception and returns
   `BLOCKED_EXTERNAL/ENDPOINT`.
2. `src/domain/live-acceptance.ts` contains seven `caseId + ENDPOINT` public text overrides that
   assert missing liquidity, authority, assets, or fixtures without corresponding typed facts.
3. Unit tests explicitly lock both transformations, so green tests do not prove truthful root
   cause classification.
4. Mission 15 public evidence contains seven rows produced by this reinterpretation:
   `AWAKEN-01`, `DAO-02`, and `NFT-01` through `NFT-05`.
5. Existing public status values already include `NOT_RUN`; widening the public enum is therefore
   unnecessary for a backward-compatible remediation.

## Decisions

### D-001: Add an internal DEFECT readiness outcome

The readiness boundary will distinguish `READY`, `BLOCKED_EXTERNAL`, and `DEFECT`. `DEFECT` is an
internal typed result with a closed safe code and safe trace identity. It carries no provider raw
message, response, URL, stack, credential, or case-derived prerequisite.

**Rationale**: throwing alone would route the failure to the runner's broad exception stop and
could prevent the remaining catalog cases from receiving terminal observations. A typed internal
outcome preserves fail-closed behavior and exact-14 completeness.

### D-002: Project DEFECT to public NOT_RUN

Private runner state will record the affected case as `NOT_RUN` with an explicit defect observation
code and `NOT_STARTED` dispatch. Public JSON/Markdown will contain a bounded operator action such
as retrying or repairing the Gateway/provider read, without a `prerequisite` field.

**Rationale**: `NOT_RUN` is already a backward-compatible public terminal status. A defect did not
prove that execution was possible or that an external prerequisite was absent, so neither PASS nor
`BLOCKED_EXTERNAL` is correct.

### D-003: External blockers require successful fact evaluation

Only `evaluateLiveCaseReadiness()` over a fully formed, identity-bound fact set may produce
`BLOCKED_EXTERNAL`. The publisher will project the exact prerequisite code from private state and
will not reinterpret `ENDPOINT` based on case identity.

**Rationale**: the gate, not the publisher, owns root-cause selection. Public projection must be
lossless with respect to outcome class and prerequisite semantics.

### D-004: Keep the read-only run complete and write-free

A defect in one case will not stop evaluation of later cases during read-only preflight. Execution
mode remains fail closed: a defect at initial or fresh revalidation prevents prepare/send and
triggers normal safe-close behavior.

**Rationale**: operators need one canonical 14-row observation while every write boundary remains
strictly closed.

### D-005: Re-run observations after code remediation

The seven Mission 15 `ENDPOINT`-derived blocker causes cannot be reused as proof after the semantic
fix. A new no-Mobile, read-only preflight will generate a new observation window and publish the
current results. Existing CORE-01 facts are not replayed, and TOKEN-01 remains read-only.

## Rejected Alternatives

- **Add public `BLOCKED_INTERNAL`**: rejected because it widens the stable public status enum without
  adding operator value beyond `NOT_RUN` plus a safe defect observation.
- **Keep `ENDPOINT` and improve wording**: rejected because the outcome class would still claim an
  external prerequisite for arbitrary internal exceptions.
- **Stop the entire run on first reader error**: rejected because it prevents exact-14 diagnostics
  and obscures independent case readiness.
- **Retain case-specific ENDPOINT overrides**: rejected because case identity is not evidence of
  the missing prerequisite.

## Verification Strategy

1. Add RED tests covering an exception from each of the fourteen reader bindings and require
   `DEFECT`, never `BLOCKED_EXTERNAL`.
2. Exercise the production CLI/read-only boundary with one failing provider route and prove all
   fourteen terminal rows remain present, the affected row is `NOT_RUN`, and all write/Mobile calls
   remain zero.
3. Delete the DEFECT handling branch and prove the focused black-box test fails.
4. Remove the case-specific ENDPOINT reinterpretation table and prove external typed prerequisite
   rows still publish exact bounded actions.
5. Verify JSON/Markdown parity, public allowlists, zero private detail, and safe final posture.
6. Run the full repository gate set before the fresh read-only evidence window.

## Risks

- Broad changes to the readiness union can create unhandled branches in execution revalidation.
- A safe defect message can accidentally leak a raw exception if cause text is persisted.
- Reusing old public timestamps after remediation would make the new evidence look fresher than it is.
- A transient public endpoint outage may become `NOT_RUN`; this is intentional unless a successful
  typed fact evaluation can prove a specific external prerequisite.

## Open Questions

None. The compatibility, public status, privacy, write, Mobile, budget, and MainChain boundaries are
explicitly locked by the specification.
