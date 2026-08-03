---
affected_files:
- path: src/app.ts
- path: src/plugins/openapi.ts
- path: tests/contract/openapi.test.ts
- path: src/services/transfer-service.ts
cycle_number: 3
mission_slug: 1-nyxid-aelf-wallet-gateway-01KX0Q5W
reproduction_command: "rg -n \"coordination|shared|src/app\\.ts|src/plugins/openapi\\.ts|tests/contract/openapi\\.test\\.ts\" kitty-specs/1-nyxid-aelf-wallet-gateway-01KX0Q5W/status.events.jsonl kitty-specs/1-nyxid-aelf-wallet-gateway-01KX0Q5W/tasks/WP06-transfer-approval-send.md kitty-specs/1-nyxid-aelf-wallet-gateway-01KX0Q5W/tasks/WP06-transfer-approval-send -S && rg -n \"catch \\{|return undefined\" src/services/transfer-service.ts"
reviewed_at: '2026-07-08T14:15:30Z'
reviewer_agent: codex:gpt-5:reviewer-renata:reviewer
verdict: rejected
wp_id: WP06
review_artifact_override_at: "2026-07-08T14:24:45Z"
review_artifact_override_actor: "operator"
review_artifact_override_wp_id: "WP06"
review_artifact_override_reason: "Arbiter override for stale rejected artifacts: review-cycle-3 blockers are resolved. Commit 2321c69 records WP06 shared write-route coordination for src/app.ts, src/plugins/openapi.ts, and tests/contract/openapi.test.ts with WP04/WP05 compatibility. Commit 4906623 removes silent malformed estimatedFeeJson parsing and fails loud with TRANSFER_FEE_ESTIMATE_INVALID, covered by integration test. Gates passed: pnpm test/build/lint/test:security/test:contract. Core send gate remains prepareId-only; unapproved/denied/expired/payload mismatch/wrong owner do not reach signer; duplicate send reuses txId without rebroadcast."
---

**Issue 1: Missing current coordination note for WP06 shared API surfaces**

WP06 commit `bd78fe3` modifies `src/app.ts`, `src/plugins/openapi.ts`, and `tests/contract/openapi.test.ts`, but those files are shared surfaces owned or already modified by other WPs. `lanes.json` lists `src/app.ts`, `src/plugins/openapi.ts`, and `tests/contract/openapi.test.ts` under lane-a/WP01, while lane-f/WP06 owned files exclude them. The WP06 ready-for-review reason only says the implementation and validations passed; it does not record why these shared touches are necessary or how they coordinate with WP01/WP04/WP05.

Required fix: resubmit WP06 with an explicit coordination note in the move-task reason or review evidence that names these files and states why the route registration/OpenAPI/component/contract-test changes are necessary and compatible with the previously approved wallet/balance and explorer/transaction surfaces.

**Issue 2: Silent empty return in a new production code path**

`src/services/transfer-service.ts` has `parseEstimatedFee()` swallowing malformed `estimatedFeeJson` with `catch { return undefined; }`. The review prompt's silent-empty-return gate requires every new catch-and-empty-return path to have a documented reason or to fail loudly. This one silently drops fee data from the public transfer summary if persisted fee JSON is corrupt.

Required fix: either handle malformed estimated fee data fail-loud with a traceable Gateway error, or add a concise documented rationale explaining why omission is intentionally safe for this response-only optional field. Keep the behavior covered by a focused test if the chosen behavior is user-observable.

**Verification already performed during review**

- `git merge-base --is-ancestor feat/1-nyxid-aelf-wallet-gateway HEAD` -> exit 0.
- `git diff --name-only feat/1-nyxid-aelf-wallet-gateway..HEAD -- kitty-specs/` -> empty.
- With Node runtime path restored, `pnpm test` passed: 15 files, 56 tests.
- `pnpm build` passed.
- `pnpm lint` passed.
- `pnpm test:security` passed.
- `pnpm test:contract` passed.
- Runtime OpenAPI probe confirmed `/transfers/send` request body has only `prepareId` and `additionalProperties:false`.

WP07 and WP08 depend on WP06; they should rebase after WP06 is resubmitted.
