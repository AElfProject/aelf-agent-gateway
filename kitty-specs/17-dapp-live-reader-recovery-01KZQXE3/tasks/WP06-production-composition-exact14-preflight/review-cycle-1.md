---
affected_files:
- scripts/live-acceptance.ts
- tests/ops/live-acceptance-production-composition.test.ts
- docs/live-readonly-preflight-evidence.md
cycle_number: 1
mission_slug: 17-dapp-live-reader-recovery-01KZQXE3
reproduction_command: pnpm vitest run tests/ops/live-acceptance-production-composition.test.ts tests/unit/live-evidence-sanitizer.test.ts
reviewed_at: '2026-08-11T17:08:16Z'
reviewer_agent: codex:gpt-5:reviewer-renata:reviewer
verdict: rejected
wp_id: WP06
---

# WP06 Review Cycle 1

Verdict: REJECT

## Blocking Findings

### 1. The required fresh exact-14 preflight and published evidence are absent

T013 requires the CLI to be run without `--execute` after the automated gates, bind
the result to the tested revision, and publish current allowlisted results
(`WP06-production-composition-exact14-preflight.md:68`). The quickstart separately
requires a fresh private exact-14 ledger and 14-row JSON/Markdown public evidence
(`quickstart.md:9`, `quickstart.md:27`).

Neither `041bd1b` nor `e9a59d8` creates the declared
`docs/live-readonly-preflight-evidence.md`, a JSON peer, or any revision-bound current
evidence. The activity log records automated gates only. The new test runs a mock-backed
Gateway in a temporary directory (`tests/ops/live-acceptance-production-composition.test.ts:579`);
it proves the composition harness but cannot substitute for the authoritative live
preflight required by T013, FR-009, NFR-004, and Success Criterion 2.

Required remediation:

- With writes disabled, all domain write flags false, and Token budget `UNAPPROVED`, run
  the exact-14 CLI without `--execute` against the reviewed production configuration.
- Verify 14 canonical rows, zero `GATE_DEFECT` across the nine targeted cases, all seven
  Mobile/write/effect counters at zero, and JSON/Markdown parity.
- Publish the allowlisted artifacts bound to the exact tested revision, without private
  ledger paths, provider payloads, credentials, or stale Mission 16 conclusions.

### 2. DAO-02 bypasses the strict bounded list and current voter-fact paths

The `DAO-02` reader calls only proposal detail and context with `chainId`, `walletId`,
and `daoId` (`scripts/live-acceptance.ts:1000`). It does not pass
`targetAddress`/`methodName`/`evaluatedAt`, so `DaoReadService` takes the non-strict
single-detail path instead of `getReviewedActiveProposal()`, which is the path that
performs the bounded list, exact-one proposal selection, detail binding, and current
eligibility check. It also omits `votingTokenSymbol`/`allowanceSpender`, bypassing the
strict context path that reads current balance and allowance.

The aggregate test's `/dao/network/proposals?` observation comes from `DAO-01`
(`scripts/live-acceptance.ts:974`), not `DAO-02`. Reviewer mutation changed the proposal
list identity from the reviewed `d...` ID to unrelated `e...`; the exact-14 test still
passed 1/1. Thus the test can remain green while DAO-02's required list identity is
absent, violating FR-007, NFR-002, and the DAO-02 row of
`contracts/provider-reader-recovery.md`.

Required remediation:

- Route DAO-02 through the strict proposal boundary with reviewed target, method, and
  evaluation time so one bounded list, exact proposal detail, and active eligibility
  form one identity chain.
- Route its owner-scoped context through the strict voting token/spender boundary so
  current voter balance and allowance are observed.
- Add a case-specific deletion/mutation test that fails when the list omits the exact
  proposal or when any strict query field/current authority read is removed. Do not
  satisfy DAO-02 coverage with DAO-01 requests.

### 3. Reader/schema failures are still published as external prerequisites

The new projections correctly throw on incomplete route responses, but
`LiveCaseReadinessService.evaluate()` catches every reader exception and returns
`BLOCKED_EXTERNAL/ENDPOINT` (`src/services/live-case-readiness-service.ts:151`). The
WP06 runtime then maps every non-READY evaluation to `BLOCKED_EXTERNAL`
(`scripts/live-acceptance.ts:1621`). Consequently transport, timeout, schema,
normalization, or composition defects cannot remain `NOT_RUN/GATE_DEFECT`; they are
indistinguishable from a successfully observed external prerequisite.

This contradicts T011, FR-008, FR-014, and the provider-reader output contract. The
exact-14 test asserts only final status/observation codes for its successful fixture and
does not inject a malformed targeted response to prove defect classification.

Required remediation:

- Preserve a distinct fail-closed defect result from the production reader boundary
  through the exact-14 ledger/public projection; do not convert caught faults into
  `ENDPOINT` prerequisites.
- Add a production-composition test that deletes or malforms one targeted route field
  and proves `NOT_RUN/GATE_DEFECT`, zero writes, and continuation to the remaining
  canonical rows.

## Requirement And Contract Round-Trip

- FR-007: FAIL - DAO-02 does not use the strict bounded list/current-context path.
- FR-008: FAIL - reader faults become `BLOCKED_EXTERNAL/ENDPOINT`.
- FR-009: FAIL - no fresh production preflight or published 14-row evidence exists.
- FR-012: PASS - Token remains `UNAPPROVED`, and no Token write route is called.
- FR-013: PASS - the automated path preserves the confirmed CORE-01 non-replay and
  re-evaluates the other canonical cases.
- FR-014: FAIL - defects cannot be distinguished from external prerequisites, and no
  current operator artifact lists the real remaining prerequisites.
- NFR-001: PASS - reviewed provider boundaries retain page/timeout bounds and no retry
  amplification was found.
- NFR-002: FAIL - the DAO list-identity mutation remains green.
- NFR-003: FAIL - malformed reader output is reclassified as an external prerequisite.
- NFR-004: FAIL - automated zero counters pass, but current JSON/Markdown exact-14
  evidence and parity were not produced.
- NFR-007: FAIL - automated gates pass, but the required exact-14 preflight/parity gate
  is incomplete.
- NFR-008: PASS - no tracked secret or private evidence material was found.
- NFR-009: PARTIAL - tests prove disabled posture; no fresh candidate run proves the
  beginning/end posture outside the fixture.
- C-004: PASS - no public API or safe write-path regression was found.
- C-006: PASS - CORE-01 is not replayed by the preflight.
- C-008: FAIL - the required current public allowlist artifact is absent.
- `contracts/provider-reader-recovery.md`: FAIL for DAO-02 observations and defect
  semantics.
- `contracts/token-cap-proposal.md`: PASS in the automated path; Token authorization is
  `UNAPPROVED` and all write-capable counters remain zero.

## Anti-Pattern Checklist

1. Dead code: PASS - the new production composition is called by the CLI runtime.
2. Synthetic-fixture test: FAIL - the aggregate DAO fixture does not bind list identity
   to DAO-02; an unrelated list identity remains green.
3. Silent empty return: PASS - new projections fail loudly rather than returning an
   undocumented empty object.
4. FR coverage: FAIL - FR-008/009/014 and DAO-02 FR-007 behavior are not established.
5. Frozen surface: N/A - no frozen or untouchable file was modified.
6. Locked decision: FAIL - schema/reader defects are converted into
   `BLOCKED_EXTERNAL`, contradicting an explicit MUST remain `GATE_DEFECT` decision.
7. Shared-file ownership: PASS - dependency lanes are explicitly assembled, and the
   only out-of-map WP metadata edit carries a commit rationale.
8. Production fragility: PASS - the new validation throws are appropriate; the defect
   is their downstream reclassification, not an unsafe bare raise.

## Positive Findings

- The production-shaped test exercises the authenticated `buildApp` boundary and
  observes concrete Gateway route calls rather than constructing evaluator facts
  directly.
- The automated exact-14 fixture produces 14 canonical rows, nine targeted rows,
  Token `UNAPPROVED`, and zero Mobile, prepare, approval, sign, send, broadcast, and
  effect counters.
- The lane contains the reviewed WP02-WP05 closure commits, including `0c495df`,
  `2cc4b01`, `b0f2e56`, and `6a2ee16`.

## Gate Results

- Focused ops/evidence tests: 44/44 passed.
- Provider-contract suite: 585 passed, 1 skipped.
- Security suite: 91/91 passed; secret health: 2 passed, 6 skipped; secret scan passed.
- Full suite: 2259 passed, 19 skipped (134 files passed, 3 skipped).
- Typecheck, build, API docs (72 operations), dependency policy, catalog, completion
  audit, approval architecture, provider runtime smoke, and `git diff --check`: PASS.
- Reviewer DAO list-identity mutation: exact-14 test remained GREEN 1/1; restored.
- Lane implementation diff is clean after the reviewer mutation.
- Charter `section:code-review-checklist`: unavailable in this project; recorded as an
  environment note, and the prompt's review gates were applied.
