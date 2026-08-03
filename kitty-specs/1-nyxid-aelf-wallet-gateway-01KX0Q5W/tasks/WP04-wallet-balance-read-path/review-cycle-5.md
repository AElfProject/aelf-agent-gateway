---
affected_files: []
cycle_number: 5
mission_slug: 1-nyxid-aelf-wallet-gateway-01KX0Q5W
reproduction_command:
reviewed_at: '2026-07-08T13:36:59Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP04
review_artifact_override_at: "2026-07-08T13:48:45Z"
review_artifact_override_actor: "operator"
review_artifact_override_wp_id: "WP04"
review_artifact_override_reason: "Review passed: overriding prior hygiene-only review-cycle-5 after rebase to latest target. Target ancestor clean, no kitty-specs diff, coordination note present, pnpm test/build/lint/security/contract passed."
---

**Verdict**: Changes requested for WP04.

**Blocking Issue 1: lane hygiene is still not satisfied against the current target branch.**

Current review evidence in `/Users/project-owner/workspace/aelf-wallet-gateway/.worktrees/1-nyxid-aelf-wallet-gateway-01KX0Q5W-lane-d`:

- `git merge-base --is-ancestor feat/1-nyxid-aelf-wallet-gateway HEAD` returned exit code `1`, not `0`.
- `git diff --name-only feat/1-nyxid-aelf-wallet-gateway..HEAD -- kitty-specs/` returned:
  - `kitty-specs/1-nyxid-aelf-wallet-gateway-01KX0Q5W/status.events.jsonl`
  - `kitty-specs/1-nyxid-aelf-wallet-gateway-01KX0Q5W/status.json`
  - `kitty-specs/1-nyxid-aelf-wallet-gateway-01KX0Q5W/tasks/WP05-explorer-transaction-read-path.md`
- `git log --oneline --left-right feat/1-nyxid-aelf-wallet-gateway...HEAD --max-count=40` shows current target branch commits not present in lane-d:
  - `00bad80 chore: Move WP05 to for_review on spec 1 [codex:gpt-5:node-norris:implementer]`
  - `2ba1607 chore(spec-kitty): status transition WP05`
  - `7eb28df chore: Start WP05 implementation [codex:gpt-5:node-norris:implementer]`
  - `1043911 chore(spec-kitty): status transition batch WP05`

This contradicts the stated ready-for-review hygiene requirement that the target branch be an ancestor of WP04 HEAD and that `kitty-specs/` diff against the target be empty. Rebase lane-d onto the current `feat/1-nyxid-aelf-wallet-gateway` and re-run the two hygiene checks before returning WP04 to review.

**Non-blocking evidence reviewed**

- Functional implementation surface for WP04 is present in `src/domain/amount.ts`, `src/domain/address.ts`, `src/adapters/portkey-eoa-adapter.ts`, `src/services/wallet-service.ts`, `src/services/balance-service.ts`, `src/routes/wallets.ts`, `src/routes/balances.ts`, `src/schemas/wallet.ts`, `src/schemas/balance.ts`, `src/app.ts`, and `src/plugins/openapi.ts`.
- Amount conversion uses exact string parsing plus `BigInt`; targeted grep found no `parseFloat`, `Number()`, `Math.*`, `toFixed`, or `toPrecision` on the amount path.
- Wallet and balance responses whitelist public fields, set `secretExported: false`, and tests inject provider responses containing `privateKey`, `mnemonic`, passwords, raw keystore fields, and nested keystore-like data.
- Owner isolation uses `NyxIdentityContext.userId` and repository `listByOwner` / `getByOwner`; integration tests verify Bob cannot list Alice's wallet.
- Live routes and OpenAPI registration are present for `/wallets`, `/wallets/{walletId}`, and `/balances`; `buildApp` registers wallet and balance routes and `registerOpenApiPlugin` registers wallet/balance schemas.
- Coordination note exists in empty commit `0b5c5da` (`docs(WP04): record shared route registration coordination`) explaining the intentional shared-file touches to `src/app.ts` and `src/plugins/openapi.ts`.

**Validation commands passed during review**

- `pnpm test` -> 10 test files passed, 35 tests passed.
- `pnpm build` -> passed.
- `pnpm lint` -> passed.
- `pnpm test:security` -> passed.
- `pnpm test:contract` -> passed.

**Anti-pattern checklist**

- Dead code: PASS. New public modules have production call sites through `buildApp`, route registration, services, and adapter/domain imports.
- Synthetic-fixture test: PASS. WP04 integration/security tests invoke production Fastify route/service/adapter/repository paths.
- Silent empty return: PASS. Optional `undefined` returns in adapter field readers are expected optional-field handling, not swallowed failures; provider and validation failures raise typed errors.
- FR coverage: PASS for FR-003, FR-004, and FR-005 based on create/list/get/balance integration assertions and secret leakage tests.
- Frozen surface: PASS. No frozen file was identified in the WP prompt; shared files have an explicit coordination note.
- Locked decision: PASS. Reviewed spec/plan/contracts forbidden-secret and read/write boundary clauses; no contradiction found in WP04 code path.
- Shared-file ownership: PASS. `src/app.ts` and `src/plugins/openapi.ts` are shared registration points and have explicit coordination rationale in commit `0b5c5da`.
- Production fragility: PASS. New production throws are typed validation/provider/unavailable errors or fail-loud unexpected rethrows behind the central error handler, not bare route-level transient raises.
