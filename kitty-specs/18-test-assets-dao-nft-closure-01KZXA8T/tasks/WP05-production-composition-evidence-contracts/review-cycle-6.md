---
affected_files:
- scripts/build-provider-skills.mjs
- tests/provider-contract/built-runtime-provider-smoke.test.ts
- scripts/release-gate.ts
- tests/ops/release-gate.test.ts
cycle_number: 6
mission_slug: 18-test-assets-dao-nft-closure-01KZXA8T
reproduction_command: >-
  pnpm exec vitest run tests/provider-contract/built-runtime-provider-smoke.test.ts tests/ops/release-gate.test.ts
reviewed_at: '2026-08-14T12:38:36Z'
reviewer_agent: codex:gpt-5.6-sol:reviewer-renata:reviewer
verdict: approved
wp_id: WP05
---

# WP05 Review Cycle 6

Verdict: approved. No blocking correctness, security, scope, or regression
finding remains in the Cycle 6 implementation.

## Reviewed Change

- Implementation commits: `6519bb24bbe01f071bc6fe0676a85e157c420f89`
  and `65d07124b115e68ea059a48b0e5bcb48819497ef`.
- `6519bb2` keeps the bare `aelf-sdk` package external while bundling its
  CommonJS subpaths, restoring built provider contract views without expanding
  the production external surface beyond `aelf-sdk` and Node built-ins.
- `65d0712` removes `GATEWAY_APPROVAL_PROVIDER` from the base release-gate
  environment so the Mission 18 LOCAL override is scoped to the NyxID doctor
  gate and cannot leak into later gates.
- Dependency merge `e28746e` was reviewed as coordination ancestry rather than
  attributed to this implementation. Coverage commits `e50d657` and `e39d83d`
  are ancestors of the reviewed head.
- Neither implementation commit changes WP06 evidence or status. The shared
  build and release files carry explicit reviewer-directed ownership notes in
  their commit bodies.

## Independent Contract And Mutation Evidence

- Focused baseline: 2 files and 28 tests passed.
- Removing the AElf Node external-plugin registration made the built-runtime
  target test fail with `RequestLibrary is not a constructor`. With the
  diagnostic assertion ordered before that call, the recorded request list was
  empty, proving the failure occurred before any RPC.
- Removing `delete scoped.GATEWAY_APPROVAL_PROVIDER` made the release-gate
  target test fail because `full-test` received `"local"` instead of
  `undefined`, directly proving the environment-isolation assertion is
  mutation-sensitive.
- Both mutations were performed only in a disposable review worktree and were
  restored by deleting that worktree; the implementation lane was not mutated.
- A bounded public `GetBalance` call through the real built CommonJS output
  returned `ok=true` with data and no error. No signing, prepare, send, or
  broadcast path was exercised.
- The provider bundle contains the required six outputs. Its external imports
  are limited to the bare direct dependency `aelf-sdk@3.5.1-beta.0` and Node
  built-ins; `aelf-sdk` subpaths remain bundled.

## Regression And Release Evidence

- Integrated coverage: 154 files passed, 3 skipped; 2449 tests passed and 19
  skipped.
- `scripts/live-acceptance.ts`: 95.05% lines and 90.14% branches.
- `src/services/dispatch-service.ts`: 95.08% lines and 92.06% branches.
- `pnpm typecheck`, `pnpm lint`, and `pnpm build` passed independently after
  the integrated coverage run.
- The implementer handoff records all 22 release gates passing against a
  temporary PostgreSQL instance, with cleanup remaining equal to zero. This
  reviewer environment had neither `GATEWAY_POSTGRES_TEST_DSN` nor a Docker
  command, so that real-PostgreSQL orchestration was not independently rerun.
  The focused `release-gate.test.ts` suite passed and independently proved the
  22-gate contract plus the corrected environment isolation.

## Quality Gate Summary

- Dead code: PASS - both changes execute in production build/release scripts.
- Synthetic fixture: PASS - the focused tests execute built artifacts and the
  real release-gate environment projection; both failed under targeted
  production-code deletion mutations.
- Silent empty return: PASS - no silent empty-return path was introduced.
- FR coverage: PASS - the reviewed runtime and release contracts exercise the
  WP05 production-composition and no-broadcast boundaries.
- Frozen surface: PASS - no canonical exact-14 catalog or frozen evidence file
  changed in either implementation commit.
- Locked decision: PASS - the built public operation remains read-only and the
  release override is isolated; no prepare, sign, send, or broadcast path was
  added.
- Shared-file ownership: PASS - shared-file coordination is explicit in both
  implementation commit bodies, and WP06 status/evidence is unchanged.
- Production fragility: PASS - no new production `raise` was introduced.

## Residual Risk

The only residual is verification provenance: this reviewer could not recreate
the temporary PostgreSQL-backed 22-gate orchestration locally. The independent
focused release contract, integrated suite, static gates, and mutation evidence
cover the changed behavior, so this environment limitation does not block
approval.

## Approval Record

- Approval event: `01M004KF8EV7SV41M7FJT7BVEH`.
- Canonical review reference:
  `review-cycle://18-test-assets-dao-nft-closure-01KZXA8T/WP05-production-composition-evidence-contracts/review-cycle-6.md`.
- Coordination status transition commit: `3a3e166`.
