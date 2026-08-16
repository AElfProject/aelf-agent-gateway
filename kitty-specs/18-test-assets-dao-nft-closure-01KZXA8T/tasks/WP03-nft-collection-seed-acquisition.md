---
work_package_id: WP03
title: NFT collection SEED acquisition
dependencies:
- WP01
requirement_refs:
- C-003
- C-006
- C-007
- C-009
- FR-008
- FR-009
- FR-010
- FR-011
- FR-012
- FR-013
- FR-017
- NFR-001
- NFR-002
- NFR-003
tracker_refs: []
planning_base_branch: codex/18-test-assets-dao-nft-closure
merge_target_branch: codex/18-test-assets-dao-nft-closure
branch_strategy: Planning artifacts for this mission were generated on codex/18-test-assets-dao-nft-closure. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/18-test-assets-dao-nft-closure unless the human explicitly redirects the landing branch.
subtasks:
- T011
- T012
- T013
- T014
- T015
assignee: ''
agent: "codex:gpt-5.6-sol:reviewer-renata:reviewer"
shell_pid: "92425"
history:
- timestamp: '2026-08-13T00:00:00Z'
  agent: codex
  action: Prompt generated via Spec Kitty tasks workflow
agent_profile: reviewer-renata
authoritative_surface: src/domain/nft-operation.ts
create_intent:
- src/adapters/nft-seed-reader.ts
- tests/unit/nft-seed-policy.test.ts
- tests/integration/nft-seed-purchase.test.ts
- tests/provider-contract/nft-seed-quote-provider.test.ts
- tests/failpoint/nft-seed-exactly-once.test.ts
- tests/security/nft-seed-redaction.test.ts
execution_mode: code_change
owned_files:
- src/domain/nft-operation.ts
- src/services/nft-write-service.ts
- src/routes/nft-write.ts
- src/schemas/nft-write.ts
- src/adapters/eforest-adapter.ts
- src/adapters/eforest-runtime-sdk.ts
- src/adapters/nft-seed-reader.ts
- tests/unit/nft-seed-policy.test.ts
- tests/integration/nft-seed-purchase.test.ts
- tests/provider-contract/nft-seed-quote-provider.test.ts
- tests/failpoint/nft-seed-exactly-once.test.ts
- tests/security/nft-seed-redaction.test.ts
role: reviewer
tags:
- nft
- eforest
---

# WP03: NFT Collection SEED Acquisition

## ⚡ Do This First: Load Agent Profile

Use `/ad-hoc-profile-load` to load `node-norris` as the implementer. Confirm WP01 is approved and read the Mission 18 API contract plus current eForest adapter/runtime behavior before editing.

## Objective

Add an explicit NFT collection SEED quote and capped purchase prerequisite, prove confirmed SEED ownership, and bind that evidence to the existing TokenAdapter collection create/sync path.

## Non-Negotiable Boundary

- NFT collection quotes use `assetType=NFT_COLLECTION` and provider `tokenType=NFT`.
- eForest 0.4.3's default/FT quote behavior is not acceptable evidence for an NFT SEED.
- Symbol fallback is closed to `NYXART-0`, then `NYXARTA-0`.
- Collection creation remains AELF TokenAdapter `CreateToken`; MultiToken `Create` is forbidden as a shortcut.
- Any new ELF allowance is exact, never unlimited, and a confirmed allowance is not repeated.
- This WP must not broadcast to a live chain.

## T011: Capture RED NFT Quote And Purchase Behavior

Add failing tests for:

1. `GET /nfts/collections/seed-quotes/:symbol` returning normalized NFT identity, price, freshness, and contract-set digest.
2. Rejection of FT/default responses, wrapper ambiguity, wrong symbol, non-ELF price, missing expiry, and stale quote.
3. NFT SEED purchase prepare/send with `prepareId`-only send.
4. Exact allowance prerequisite when current allowance is insufficient and no prerequisite when sufficient.
5. Collection create refusing absent, stale, wrong-owner, wrong-type, or already-consumed SEED evidence.

## T012: Implement Explicit NFT Quote Normalization

- Extend the eForest adapter/runtime through a typed option rather than duplicating transport code.
- Pass the provider's explicit NFT token type at the production boundary.
- Normalize only allowlisted fields: symbol, availability, ELF price/raw price, quote/expiry times, and contract-set digest.
- Reject silent defaulting, unknown wrappers, partial data, and identity mismatch.
- Bound provider calls to 15 seconds with typed fail-closed results.

## T013: Implement Capped NFT SEED Purchase Workflow

- Authorize seller wallet and AELF placement.
- Bind selected symbol, exact quote digest, `issueTo` seller, max price, expiry, provider token type, and contract set in immutable prepare.
- Model exact ELF approval as a prerequisite intent only when required.
- Require confirmed prerequisite and fresh allowance reread before target prepare.
- Reuse durable LOCAL approval and exactly-once dispatch; route/service must not sign directly.
- Decode configured Buy logs and reconcile ownership through public views.

## T014: Bind Confirmed SEED To Collection Create/Sync

- Produce typed `ConfirmedSeedEvidence` only after tx confirmation and owner/balance/view agreement.
- Bind the actual SEED symbol/token ID, NFT type, owner, purchase tx/effect, and contract-set digest.
- Require an unconsumed matching evidence record for `NFT_COLLECTION_CREATE`.
- Preserve supply `1`, decimals `0`, issue chain tDVV, and seller issuer/owner.
- Continue through the existing AELF TokenAdapter `CreateToken` codec and verify tDVV sync before item creation.

## T015: Prove Identity, Allowance, And Dispatch Gates

Cover quote expiry, price drift, symbol drift, FT/NFT confusion, owner mismatch, SEED reuse, allowance too small/too large, duplicate approval, duplicate send, crash/restart, ambiguous purchase, collection sync race, and provider-only success.

## Test Strategy

Use recorded structural fixtures or fakes with no credentials/raw production payloads. Assert the exact arguments passed to the eForest boundary and the exact operation passed into Gateway dispatch. HTTP tests and failpoint tests must remain network-free. Follow RED -> GREEN -> REFACTOR.

## Definition Of Done

- T011-T015 pass across focused unit, integration, provider-contract, failpoint, and security suites.
- Existing FT quote/purchase behavior remains compatible and explicitly typed.
- NFT collection create consumes only matching confirmed NFT SEED evidence.
- Typecheck/build pass and no live broadcast occurs.
- At least one implementation commit exists for WP03.

## Risks And Controls

- SDK helpers may hard-code FT: assert outbound provider options at the adapter boundary.
- Symbol syntax can differ: validate the closed collection format and actual returned identity.
- SEED purchase may confirm before views converge: report a typed sync blocker, never assume ownership.
- Existing approval can be mistaken for new exposure: persist observed allowance and reserve only new exact exposure.

## Reviewer Guidance

Reject any FT quote used as NFT proof, implicit provider defaults, unlimited approval, direct official-skill write call, MultiToken collection shortcut, SEED reuse, mutable send parameters, or provider response treated as chain confirmation.

## Activity Log

- 2026-08-14T03:49:21Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=92425 – Assigned agent via action command
- 2026-08-14T05:14:36Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=92425 – Implementation commit 551a51f; lane planning-artifact correction 1284aab; planning handoff commit e79a2c2. Live boundary: 0 live call, 0 signer, 0 broadcast. Verification: focused WP03 52/52 passed; non-doc catalog suite 116/116 passed; full pnpm test 2287 passed, 19 skipped, 5 failed, all five owned by WP05 T025 README/docs parity. pnpm typecheck, pnpm lint, pnpm build, pnpm worker:build, pnpm secret:scan, pnpm audit:dependencies, and git diff --check passed; audit:dependencies reported 2 policy-approved findings. pnpm audit remains blocked by 6 pre-existing transitive advisories; no dependency or lockfile changes were made. GATEWAY_POSTGRES_TEST_DSN unavailable. Terminology Canon and Code Review Checklist charter section fetches failed because the sections were not found. ruff diff-scoped check: no changed Python files; 0 issues, exit 0. README/docs/app/package intentionally unchanged for WP05 T025.
- 2026-08-14T05:16:18Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=92425 – Started review via action command
- 2026-08-14T05:31:03Z – user – shell_pid=92425 – Moved to planned
- 2026-08-14T05:39:01Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=92425 – Started implementation via action command
- 2026-08-14T05:55:57Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=92425 – Cycle 2 fix commit ccb0934. RED: 7 failed and 69 passed, reproducing disabled NFT target claim/worker access, non-LOCAL admission, and non-reconcile-only CLAIMED/SIGNED/SUBMITTED recovery. GREEN: WP03 focused 117/117 passed; focused plus DispatchService recovery 218/218 passed; dispatch/crash/recovery 159/159 passed; closed catalog/runtime/config/security/doctor 198/198 passed. Full pnpm test: 2294 passed, 19 skipped, 5 failed; all five remain WP05 T025 README/docs parity. pnpm typecheck, pnpm lint, pnpm build, pnpm worker:build, pnpm secret:scan, pnpm audit:dependencies, and git diff --check passed. pnpm audit still reports 6 pre-existing transitive advisories; no dependency or lockfile changes. NFT-classified TOKEN_SEED_PURCHASE now fails before claim/worker when quote/write/exact-cap policy is disabled, requires LOCAL while enabled, preserves legacy FT behavior, and uses reconcile-only recovery for persisted CLAIMED/SIGNED/SUBMITTED. 0 live call, 0 signer, 0 broadcast. ruff diff-scoped check: no changed Python files; 0 issues, exit 0. Terminology Canon and Code Review Checklist fetches returned section not found. No WP02/WP04/WP05/WP06, app, README, docs, package, or lockfile changes.
- 2026-08-14T05:57:41Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=92425 – Started review via action command
- 2026-08-14T06:12:09Z – user – shell_pid=92425 – Moved to planned
- 2026-08-14T06:19:27Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=92425 – Started implementation via action command
- 2026-08-14T06:21:39Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=92425 – Cycle 2 review feedback acknowledged: compose production NftSeedReader and fixtureOperationConfig in buildApp; add app-level enabled/disabled fail-closed coverage; preserve zero live call, signing, and broadcast.
- 2026-08-14T06:31:58Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=92425 – Ready for review: 7eb45d9 composes fixtureOperationConfig and NftSeedReader(eforestAdapter, domainChainReadAdapter) in buildApp; enabled NFT quote reaches explicit NFT provider call, disabled posture returns NFT_SEED_QUOTE_DISABLED; focused 78/78, adjacent dispatch/crash 159/159, full 2295 passed/19 skipped with 5 known WP05 docs failures; typecheck/lint/build/worker/secret/dependency/diff passed; 0 live call, signer, or broadcast.
- 2026-08-14T06:35:24Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=92425 – Started review via action command
- 2026-08-14T06:47:18Z – user – shell_pid=92425 – Cycle 3 review passed: production NftSeedReader and fixtureOperationConfig composition are wired; enabled/disabled runtime behavior, explicit NFT provider calls, pre-claim dispatch gating, exact LOCAL approval, and reconcile-only recovery are verified. Anti-pattern checklist: dead code PASS; synthetic-fixture PASS; silent empty return PASS; FR coverage PASS; frozen surface PASS; locked decision PASS; shared ownership PASS; production fragility PASS.
- 2026-08-14T14:29:02Z – codex:gpt-5.6-sol:implementer-ivan:orchestrator – shell_pid=92425 – Moved to planned
- 2026-08-14T14:31:16Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=92425 – Started implementation via action command
- 2026-08-14T15:09:30Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=92425 – Cycle 4 ready: production base-symbol NFT quote binding, local TTL, immutable execution-time re-quote, and deletion-sensitive tests. Owned focused 86/86; static/build/security/provider/runtime/ops/exact-14 gates pass. Cross-WP exact-72-to-77 docs residual and stale runtime-composition fixture recorded; 22-gate release prerequisite unavailable (no Postgres DSN). No live prepare, approval, sign, send, or broadcast.
- 2026-08-14T15:13:06Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=92425 – Started review via action command
- 2026-08-14T15:29:15Z – user – shell_pid=92425 – Moved to planned
- 2026-08-14T15:36:34Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=92425 – Started implementation via action command
- 2026-08-14T16:10:07Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=92425 – Cycle 5 ready: cdfe8da removes process-local quote cache and carries immutable issuedQuote facts plus exact digest through stateless execution-time revalidation. Fresh/restarted instances and concurrent same-symbol quotes pass independently; stale, identity, digest, and stable-term drift fail closed. Production composition models NYXART request to NYXART-0 response. Canonical focused 123/123; provider 506 passed/1 skipped; static/build/security/secret/dependency gates pass. Full suite has only 5 classified WP05 exact-docs residuals. No live prepare, approval, sign, send, submission, or broadcast.
- 2026-08-14T16:12:33Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=92425 – Started review via action command
- 2026-08-14T16:30:47Z – user – shell_pid=92425 – Moved to planned
- 2026-08-14T16:33:24Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=92425 – Started implementation via action command
- 2026-08-14T16:49:41Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=92425 – Cycle 7 ready: eaeabf0 injects the configured token quote TTL into production NftSeedReader and enforces finite quotedAt <= now < expiresAt with 0 < window <= TTL in both pre-provider service validation and stateless re-quote. f22946c synchronizes governed-fixture-api with required issuedQuote. RED 2 failures; GREEN canonical 125/125. TTL upper-bound deletion mutation makes both forged 151-day tests RED and restores GREEN. Provider 507 passed/1 skipped; typecheck/lint/build/worker/security/secret/runtime/dependency/diff gates pass. Full suite has only 5 classified WP05 docs residuals. 0 live prepare, approval, sign, send, submission, or broadcast.
- 2026-08-14T16:51:17Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=92425 – Started review via action command
- 2026-08-14T17:02:09Z – user – shell_pid=92425 – Review passed: Cycle 7 configured-TTL guard and required issuedQuote contract verified; forged 151-day windows fail before provider or repository access, production EFOREST token TTL composition is correct, and guard deletion makes both forged-window tests RED. Full suite has only five WP05 docs/catalog residual failures. Anti-pattern checklist: dead code PASS; synthetic fixture PASS; silent empty return PASS; FR coverage PASS; frozen surface PASS; locked decision PASS; shared ownership PASS; production fragility PASS.
