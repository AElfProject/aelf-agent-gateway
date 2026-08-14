---
affected_files:
- src/adapters/dao-create-codec.ts
- src/adapters/dao-fixture-reader.ts
- src/services/dao-write-service.ts
- src/app.ts
- tests/provider-contract/dao-create-codec.test.ts
- tests/integration/dao-create-prepare-send.test.ts
cycle_number: 1
mission_slug: 18-test-assets-dao-nft-closure-01KZXA8T
reproduction_command: pnpm exec vitest run tests/unit/dao-create-policy.test.ts tests/provider-contract/dao-create-codec.test.ts tests/integration/dao-create-prepare-send.test.ts tests/failpoint/dao-create-exactly-once.test.ts tests/security/dao-create-redaction.test.ts
reviewed_at: '2026-08-14T13:00:00+08:00'
reviewer_agent: codex:gpt-5.6-sol:reviewer-renata:reviewer
verdict: rejected
wp_id: WP02
review_artifact_override_at: "2026-08-14T06:34:39Z"
review_artifact_override_actor: "operator"
review_artifact_override_wp_id: "WP02"
review_artifact_override_reason: "Cycle 2 supersedes the rejected cycle-1 artifact: reviewed descriptor-backed implementation and fail-closed production composition now satisfy the prior blockers. Review passed: 93 focused tests and all static gates passed."
---

# WP02 review feedback, cycle 1

Verdict: reject and return to planned.

## Blockers

1. **T007 does not implement or prove the current TomorrowDAO descriptor mapping.**

   `DescriptorBoundDaoCreateCodec` delegates the entire `ONE_TOKEN_TEST -> CreateDAOInput` conversion to an injected `DaoCreateDescriptorBinding` (`src/adapters/dao-create-codec.ts:30`, `src/adapters/dao-create-codec.ts:94`). The WP adds no concrete provider/binding that resolves the pinned TomorrowDAO descriptor and maps its actual nested threshold fields. It also adds no concrete `DaoFixtureSource` that reads the deployed logs/views.

   The provider-contract test does not close this gap. Its descriptor is the UTF-8 string `controlled CreateDAOInput descriptor v1`, while `controlledBinding()` constructs the expected object literal itself and encodes/decodes it as canonical JSON (`tests/provider-contract/dao-create-codec.test.ts:23`, `tests/provider-contract/dao-create-codec.test.ts:193`). The test would continue to pass if the real TomorrowDAO ABI field names, enum encodings, or threshold nesting were wrong. Consequently T007, FR-004, and FR-005 are not implemented at the required descriptor boundary.

   Add a production descriptor provider/binding and public-node fixture source using the pinned/current TomorrowDAO contract set. Add a contract mirror test backed by the real reviewed descriptor artifact that proves exact `CreateDAOInput` encode/decode, enum values, `ONE_TOKEN_TEST` nested atomic fields, descriptor/contract-set hashes, allowed `DAOCreated` log decoding, and exact state reread. No live RPC or signer is needed.

2. **Proposal and vote fixture enforcement is optional and fails open.**

   `requireConfirmedProposalFixture()` and `requireConfirmedVoteFixture()` return `undefined` when `fixtureReader` is absent (`src/services/dao-write-service.ts:865`, `src/services/dao-write-service.ts:907`). The normal production construction currently omits that dependency (`src/app.ts:555`). In that state, the service skips the new DAO/Token identity checks and continues to accept the pre-existing transfer, veto, arbitrary allowlisted target, non-exact vote, and unrelated DAO paths.

   This contradicts WP02's non-negotiable boundary and T009: the only permitted proposal is the confirmed fixture DAO's exact `UpdateMetadata` test action, and the only permitted vote is the confirmed seller's exact one-token approval. WP05 owns isolated production composition, so its missing wiring is not by itself a WP02 defect; the WP02 defect is that the security boundary silently disappears whenever the optional dependency is absent.

   Make the governed proposal/vote boundary fail closed with a typed readiness error when fixture enforcement is required but unavailable. Tests must cover the absent-reader production service path and prove zero provider codec/simulation/persistence/dispatch work, in addition to the existing injected-reader mismatch cases.

3. **The new concrete adapters have no production caller, and the descriptor contract test is synthetic.**

   Targeted call-site searches find `DescriptorBoundDaoCreateCodec` and `BoundedDaoFixtureReader` only in their definitions and tests. `DaoWriteService` imports their interfaces and one hash helper, not either concrete class. WP05 T022 is the designated production composition step, but the mandatory WP-level dead-code gate states that zero production hits are a FAIL and cannot be approved. This finding reinforces blocker 1: WP05 currently has no real descriptor binding/source to compose.

   Coordinate the eventual `src/app.ts` composition under WP05 ownership, but first provide the concrete WP02 implementations and a production composition seam that can be called without moving descriptor-domain logic into WP05. The provider-contract coverage must invoke that production mapping rather than a hand-built matching literal.

## Verification

- Precise reviewed diff: `d483eae^..df86ed1` (23 files, 2718 additions, 41 deletions).
- Focused WP and mirror suites: 13 files, 145 tests passed.
- Full suite: 137 files passed, 3 skipped; 2250 tests passed, 19 skipped; 2 files/5 tests failed.
- The five full-suite failures are the expected 72-to-74 catalog/documentation synchronization gap in `completion-audit.test.ts` and `readme-api-sync.test.ts`. They are owned by WP05 T025 and are not an independent WP02 blocker.
- `pnpm typecheck`, `pnpm build`, `pnpm secret:scan`, `pnpm audit:dependencies`, and `git diff --check` passed.
- Dependency audit reported only the two repository-approved advisories.
- No live RPC, signer, broadcast, push, or merge was performed.

## Anti-pattern checklist

1. Dead code: **FAIL** - both new concrete adapter classes have zero production call sites; WP05 composition ownership is recorded above but does not waive the explicit review gate.
2. Synthetic-fixture test: **FAIL** - the claimed descriptor contract test hand-builds the asserted `CreateDAOInput` and round-trips JSON rather than exercising a real descriptor binding.
3. Silent empty return: **FAIL** - the two undocumented `return undefined` branches silently disable proposal/vote fixture enforcement.
4. FR coverage: **FAIL** - FR-004/FR-005 have no real descriptor-mapping proof; FR-006/FR-007 are not guaranteed on the absent-reader production path.
5. Frozen surface: **PASS** - no canonical exact-14 runner, catalog, ledger, or evidence surface was modified.
6. Locked decision: **FAIL** - optional fixture enforcement contradicts the MUST-only harmless proposal/exact vote boundary.
7. Shared-file ownership: **PASS** - catalog, write-mode, readiness, and doctor mirror edits have an explicit commit rationale; `src/app.ts` remains reserved for WP05.
8. Production fragility: **PASS** - new adapter/service failures are bounded and mapped to typed fail-loud errors; no bare transient rethrow was introduced.

WP05 depends on WP02. Do not treat WP05 composition or documentation work as a substitute for the missing WP02 descriptor implementation and fail-closed service boundary.
