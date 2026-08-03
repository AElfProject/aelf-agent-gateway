---
affected_files: []
cycle_number: 2
mission_slug: 1-nyxid-aelf-wallet-gateway-01KX0Q5W
reproduction_command:
reviewed_at: '2026-07-08T13:30:35Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP05
review_artifact_override_at: "2026-07-08T13:44:44Z"
review_artifact_override_actor: "operator"
review_artifact_override_wp_id: "WP05"
review_artifact_override_reason: "Review passed: prior review-cycle-2 findings verified resolved; lane-e rebased onto latest feat target; hygiene clean with target ancestor and no kitty-specs diff; unused chainStatus seam removed; shared read-only route coordination note present; pnpm test/build/lint/security/contract passed."
---

# WP05 Review Cycle 1

Verdict: Changes requested.

## Blocking Issue 1: public aelf-node read seam has no production caller

`src/adapters/aelf-node-adapter.ts` exports `AelfNodeAdapter.getChainStatus` and implements it in `HttpAelfNodeAdapter`, but targeted caller checks found no production use:

- `rg -n "getChainStatus|chainStatus|createHttpAelfNodeAdapterFromEnv|HttpAelfNodeAdapter|AelfNodeAdapter" src --glob '*.ts'`
- `git grep -n "getChainStatus" HEAD -- src tests kitty-specs/1-nyxid-aelf-wallet-gateway-01KX0Q5W/tasks/WP05-explorer-transaction-read-path.md`

Evidence showed only the interface/implementation and one test mock entry, with no live production caller. This fails the Spec Kitty review prompt anti-pattern checklist item 1, which states that every new public function/class/module needs at least one production caller.

Required fix: either wire the basic node-read seam into a production service/route/use case, or remove/demote it if WP05 does not need it. If it is intentionally a future seam, the implementation still needs to satisfy the review checklist's live-caller rule or carry an approved governance exception.

## Blocking Issue 2: shared/out-of-scope file edits lack explicit rationale and coordination note

WP05 modified files outside its lane write scope / owned files:

- `src/app.ts`
- `src/plugins/openapi.ts`
- `src/services/audit-service.ts`
- `tests/contract/openapi.test.ts`

`lanes.json` assigns these shared files to WP01/WP02 scopes, while WP05 owns the adapter/service/route/schema/integration-test surface. The edits appear necessary for route registration, OpenAPI tags, LOW-risk audit metadata, and contract coverage, but the implementation commit (`4d70b68`) has only the subject `✨ feat(WP05): add read-only explorer transaction path` and no one-line rationale or explicit coordination note.

This fails the review prompt requirement for out-of-map edits to be small, justified, and rationale-logged, and it fails anti-pattern checklist item 7 for shared-file ownership coordination.

Required fix: add an explicit coordination/rationale note for the shared file crossings, or otherwise align the implementation record with the WP ownership boundary. Keep the shared edits if they remain necessary, but make the cross-surface coordination auditable.

## Passing Evidence To Preserve

- AelfScan search/address/transaction mappings are explicit and raw provider details are redacted before response.
- `EXPLORER_UNAVAILABLE` and `AELF_NODE_UNAVAILABLE` error paths are retryable and covered by integration tests.
- Routes are registered in app with operationIds `searchAelfscan`, `getAelfscanAddressDetail`, `getAelfscanTransactionDetail`, and `getAelfTransactionResult`.
- `chainId`, path/query validation, LOW audit metadata, read-only signer invariants, and raw provider redaction are covered by tests.
- `pnpm test`, `pnpm build`, `pnpm lint`, `pnpm test:security`, and `pnpm test:contract` passed.
- Deletion/mutation checks confirmed provider-unavailable tests fail when the mapped error codes are changed.
- Lane hygiene passed: `git merge-base --is-ancestor feat/1-nyxid-aelf-wallet-gateway HEAD` returned exit 0, and `git diff --name-only feat/1-nyxid-aelf-wallet-gateway..HEAD -- kitty-specs/` was empty.

## Dependency Note

WP06 and WP08 depend on WP05. If WP05 changes shared route/app/audit/OpenAPI surfaces during the fix cycle, downstream agents should rebase before continuing.
