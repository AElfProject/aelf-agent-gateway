---
affected_files: []
cycle_number: 1
mission_slug: 10-v0-3-0-agent-defi-dao-nft-01KZ3H1H
reproduction_command:
reviewed_at: '2026-08-03T20:47:46Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP08
---

# WP08 Review Cycle 1

Verdict: **CHANGES REQUESTED**. The current dependency policy violation is a release blocker, and the doctor can report per-domain `send=PASS` while worker readiness is blocked. FR-020 evidence provenance and WP ownership gates are also incomplete.

## 1. BLOCKER — The mandatory release gate is not green

- Evidence: `docs/v0.3.0-agent-capabilities-live-evidence.md:22` records `pnpm verify:release` as `BLOCKED_EXTERNAL` at the dependency-audit gate.
- Independent reproduction: `pnpm audit:dependencies` exits 1 with eight policy violations across four transitive packages: three `HIGH_OR_CRITICAL` findings (`fast-uri@3.1.4`, `ip-address@10.2.0`, `brace-expansion@1.1.17`) and five unapproved moderate findings (`ip-address@10.2.0`, `undici@6.27.0`). The two existing approved findings do not waive these violations.
- Policy: `scripts/dependency-audit.ts:82-96` rejects every high/critical advisory and every unapproved lower-severity advisory. `scripts/release-gate.ts:13-31` makes dependency audit one of 18 mandatory gates. `tests/ops/release-gate.test.ts:71-110,176-207` confirms ordered execution, first-failure propagation, and non-waivability of high findings.

Acceptance for the next cycle:

1. Upgrade/override the affected transitive graph to audited patched versions and refresh the lockfile; do not add an exception for a high finding.
2. Rerun the complete `pnpm verify:release` on the reviewed revision with a real `GATEWAY_POSTGRES_TEST_DSN` and record the truthful result. The Postgres gate must not be skipped.
3. Keep the release result blocked unless all 18 gates pass.

## 2. HIGH — Per-domain send readiness can contradict worker readiness

- Evidence: `scripts/domain-provider-doctor.ts:354-370` reports a missing/degraded worker as `BLOCKED_EXTERNAL`, but `scripts/domain-provider-doctor.ts:463-491` maps each domain phase independently and returns `PASS` whenever the runtime payload says `{ configured: true, status: "ready" }`.
- Independent reproduction with injected GET responses produced:

  ```json
  {"worker":"BLOCKED_EXTERNAL","sends":{"awaken":"PASS","tomorrowDao":"PASS","eforest":"PASS"},"blocking":true}
  ```

- This contradicts `docs/v0.3.0-agent-capabilities-live-checklist.md:73-75`: a missing worker must never produce send `PASS`.
- The existing degraded-path test at `tests/ops/domain-provider-doctor.test.ts:123-160` degrades only `eforest.send`; it leaves Awaken and TomorrowDAO send ready and never asserts that those false `PASS` values are suppressed.
- Related silent-failure gap: `scripts/domain-provider-doctor.ts:559-564` converts malformed records to `undefined` without a documented reason, while `scripts/domain-provider-doctor.ts:278-293` treats a missing/malformed runtime catalog as a readiness match and can claim “Runtime OpenAPI and readiness match.” This is also an anti-pattern-3 failure.

Acceptance for the next cycle:

1. Cross-check domain send readiness against worker health so no domain can report send `PASS` unless the isolated worker is present and healthy.
2. Require the expected runtime catalog readiness shape; missing or malformed catalog readiness must not produce the “OpenAPI and readiness match” PASS message.
3. Add behavior tests for an inconsistent runtime payload (worker degraded/missing while domain sends claim ready) and for missing/malformed runtime catalog data.

## 3. HIGH — Live `PASS` evidence is not independently auditable

- `docs/v0.3.0-agent-capabilities-live-checklist.md:31-35` requires revision, UTC time, command name, bounded public identifiers, HTTP status, and sanitized output.
- `docs/v0.3.0-agent-capabilities-live-evidence.md:3-22,30-37` does not record an exact revision SHA or UTC execution time. The public-read `PASS` rows do not identify the sanitized command/request, HTTP status, or bounded public fixture used. No tracked execution record substantiates those live observations.
- This does not prove the statements are false, but it means a reviewer cannot distinguish an observed `PASS` from an unsupported assertion. That fails FR-020's truthful-evidence handoff and the WP Definition of Done.
- The tests exercise doctor status mapping, but no test reads the FR-020 evidence document or verifies that each `PASS` row carries the required provenance. This is an anti-pattern-4 FR-coverage failure.

Acceptance for the next cycle:

1. For every automated/Postgres/public-read row, record exact revision, UTC time, sanitized command or request class, status/HTTP status, and the minimum non-sensitive observation that proves the result.
2. If the original execution record cannot be recovered, change the unsupported row to `NOT_RUN` and rerun it; do not reconstruct a `PASS` from memory.
3. Add a contract test for the evidence document's status vocabulary, required provenance fields, and forbidden path/secret/identity patterns.

## 4. MEDIUM — Rollback text implies an unsupported allowance-revoke path

- `docs/v0.3.0-agent-capabilities-live-checklist.md:186-200`, `docs/nyxid-aelf-gateway-operator-guide.md:914-928`, and `docs/v0.3.0-agent-capabilities-live-evidence.md:51-55` instruct operators to revoke a confirmed allowance through a separately prepared transaction.
- The exposed Awaken write API has only swap prepare/send. `src/services/awaken-write-service.ts:175-210,889-910,1005-1016` creates `AWAKEN_SWAP_APPROVE` only as a swap prerequisite and binds the approval amount to the positive swap input. There is no standalone zero-allowance/revoke operation in the 65-operation catalog.

Acceptance for the next cycle: make the rollback guidance explicit about what v0.3 can actually execute. If revocation is an out-of-band operator action, say so and do not imply that the current Gateway exposes a revoke prepare route. Do not add a new operation or architecture decision inside WP08 without separately approved scope.

## 5. MEDIUM — Out-of-map/shared-file changes lack required rationale and coordination

- WP08's implementation commit changes `package.json`, owned by WP01/lane-a, and `scripts/generate-api-docs.ts`, owned by WP07/lane-g. Neither file is in WP08 `owned_files`/lane-h write scope.
- The implementation commit has no body or one-line crossing rationale, and the WP activity/status note contains no explicit cross-lane coordination note. This is an anti-pattern-7 failure.
- Functional assessment: the changes are minimal and technically justified. `package.json` exposes the doctor script; the generator switches README generation to the v0.3 65-operation source. `pnpm docs:api:check` passes, while `pnpm verify:completion` and `tests/contract/completion-audit.test.ts` preserve the legacy 38-operation alias/audit. The issue is governance traceability, not the four-line generator behavior.

Acceptance for the next cycle: add an explicit cross-lane rationale/coordination record tied to the implementation commit or follow-up handoff, naming both shared files and why the minimal crossing was required.

## Verified passing surfaces

- `pnpm build` — PASS.
- `pnpm lint` — PASS.
- `pnpm docs:api:check` — PASS; both README generated sections equal runtime OpenAPI at exactly 65 operations.
- `pnpm exec vitest run tests/ops/domain-provider-doctor.test.ts tests/contract/readme-api-sync.test.ts` — PASS, 2 files / 6 tests.
- Prompt's exact `pnpm test -- ...` invocation — PASS, but it runs the full suite: 98 passed files, 2 skipped; 936 passed tests, 7 skipped.
- `pnpm secret:scan` — PASS.
- `pnpm doctor:domain-providers` after a sequential provider-bundle build — PASS for static contracts; live Gateway/worker/domains correctly remain `NOT_RUN` under safe defaults.
- `pnpm verify:completion` — PASS; legacy completion audit remains intact.
- Config-name comparison — PASS: all 52 domain-provider variables in `.env.example` match the names/patterns consumed by `src/config/domain-providers.ts`, with no missing or extra variable.
- Release-policy tests — PASS, 1 file / 14 tests.
- Mandatory Postgres fail-closed check — PASS as a policy behavior: with no DSN in the review shell, `pnpm test:postgres` exits 1 with “the mandatory Postgres gate cannot skip.” This is not a rerun of the recorded real-Postgres evidence.
- WP08 changed-output scan — no personal path, token/key value, wallet secret, mnemonic value, raw signed transaction, identity, or local DSN found. The test-only literal `/Users/` is a negative assertion, not a personal path.

## Anti-pattern matrix

1. Dead code — PASS: the doctor module is called by its CLI main, package script, release gate, and tests.
2. Synthetic-fixture test — PASS: tests invoke production doctor/generator code; they do not merely assert literal fixture shape.
3. Silent empty return — FAIL: malformed runtime records are silently collapsed to `undefined`, and missing catalog readiness can be accepted as a match.
4. FR coverage — FAIL: no test validates the FR-020 evidence artifact/provenance.
5. Frozen surface — PASS: no frozen/untouchable surface is declared or changed by WP08.
6. Locked decision — PASS: the doctor uses GET-only runtime requests and imports no intent/transaction/write service; no mission `MUST NOT` is contradicted by its call path.
7. Shared-file ownership — FAIL: `package.json` and `scripts/generate-api-docs.ts` cross WP/lane ownership without an explicit rationale/coordination note.
8. Production fragility — PASS: no new bare rethrow exists in a request handler/worker path; CLI failures are fail-loud and sanitized.
