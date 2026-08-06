# NyxID Mobile Approval Live Evidence

- **Candidate implementation revision**: `72dedd56fc09f427da429745f06ec7130a71db63`
- **Post-observation remediation revision**: `200223ebb8714062a0f93b1c60d7870cb5b2044d`
- **Evidence reconciled at (UTC)**: `2026-08-06T00:15:57Z`
- **Operator observation recorded at (UTC)**: `2026-08-05T22:38:35Z`
- **Overall live status**: `BLOCKED_EXTERNAL`
- **Write policy**: no mainnet write and no on-chain tDVV write occurred. Two controlled tDVV prepares were accepted only after the ready doctor and bounded write window; neither reached a Mobile decision, dispatch claim, signer, or broadcaster.

This file contains bounded summaries only. It intentionally omits personal paths, owner/approval/prepare/external-request IDs, wallet and recipient addresses, DSNs, tokens, headers, device metadata, raw JSON, provider payloads/projections, signatures, and signed bytes.

## Documentation RED Baseline

| Subtask | Named pre-edit check | Result | Meaningful WP07 RED |
| --- | --- | --- | --- |
| T033 | `pnpm docs:api:check`; WP06 release-gate suite | API docs matched 65 runtime operations; suite passed with 1300 tests and 18 skips | Both READMEs lacked Mission 11 provider/default/migration guidance and still described Mobile Push approval as unsupported |
| T034 | Nyx approval doctor/release-gate tests | Automated doctor/gate behavior passed | Operator guide lacked the dedicated profile, all ten config bounds, startup/readiness, explicit-local fallback, incident, and rollback procedures |
| T035 | `pnpm docs:api:check`; `pnpm verify:catalog`; OpenAPI contract command | Docs/catalog passed; one unrelated session-lock concurrency test was flaky in the broad package-script run | Security/completion docs still classified Mobile approval as future and did not document optional fields/stable provider errors |
| T036 | File existence assertions | Three required artifacts were absent | Checklist, evidence, and machine-readable acceptance matrix did not exist |
| T037 | `pnpm verify:release` | Stopped safely before stages because the real-Postgres secret was not present | This external prerequisite failure was not used as RED; stale/missing WP07 evidence was the documentation RED |

## Operator-Verified Read-Only Observation

The observation was supplied by the operator at the operator-observation time above. Trace correlation remains in operator-held logs and is represented here only as `REDACTED`. The doctor command is read-only by implementation contract; no signer or broadcaster path is invoked.

| Test class | Status | Bounded result | HTTP class | Trace | Signer / broadcaster |
| --- | --- | --- | --- | --- | --- |
| Dedicated profile safety | `PASS` | Owner-only directory verified at `0700`; four required regular token/metadata files verified at `0600` | N/A | `REDACTED` | not invoked / not invoked |
| Human session reachability | `PASS` | CLI current-user succeeded and access session refresh completed | 2xx class | `REDACTED` | not invoked / not invoked |
| Owner match | `PASS` | Dedicated profile current user matched the expected verified owner | 2xx class | `REDACTED` | not invoked / not invoked |
| Push readiness | `PASS` | Push enabled; bounded registered-device count was `1` | 2xx class | `REDACTED` | not invoked / not invoked |
| Candidate runtime worker | `PASS` | Exact private candidate worker ready through hosted proxy/Credential Node routing | 2xx class | `REDACTED` | not invoked / not invoked |
| Candidate runtime poller | `PASS` | Candidate poller ready and fresh | 2xx class | `REDACTED` | not invoked / not invoked |
| Candidate catalog coverage | `PASS` | Exact operation count `65` | 2xx class | `REDACTED` | not invoked / not invoked |
| Candidate ambiguity count | `PASS` | Ambiguity count `0` | 2xx class | `REDACTED` | not invoked / not invoked |

Initial doctor observation: `CONFIG_PROVIDER`, `PROFILE_SAFETY`, `SESSION_REACHABILITY`, `OWNER_MATCH`, and `PUSH_READY` passed, while four runtime checks were unavailable because the candidate endpoint was not configured; that run was `degraded`, exit `2`, and was not promoted to runtime evidence.

Final read-only doctor observation: an exact Mission 11 candidate ran on a private loopback runtime with writes disabled, and the hosted Nyx service routed through an online Credential Node to the candidate. The approved slug-based exact readiness endpoint and a short-lived target-edge caller credential produced `ready`, exit `0`, with all 9 checks passing: provider configuration, profile safety, session reachability, owner match, Push readiness, worker, poller, exact catalog `65`, and ambiguity `0`. No signer or broadcaster path was invoked. The service-list UUID-template proxy route returned `404`; operators must use the approved hosted slug route and a verified exact readiness URL instead of blindly reusing that template. Actual host, service slug, profile/home path, URL, credential, Trace correlation, and node/service identifiers are intentionally omitted.

## Post-Observation Projection Remediation

Acceptance against the live candidate revision above found that production-composed `GET /approvals/{id}` omitted the optional external-delivery projection: `provider`, `deliveryStatus`, `externalExpiresAt`, and `approvalUrl` were absent. This gap is a live observation and is not rewritten as a pass.

The independently approved remediation revision wires the persisted external-delivery repository into `ApprovalService` through production `buildApp`. A black-box production-composition regression test, reinforced by deletion testing during independent review, now proves that `provider`, `deliveryStatus`, and `externalExpiresAt` are projected and that the external request identifier remains private. `approvalUrl` remains optional and is absent when no validated Nyx Web Console URL is configured. These are automated remediation results only: no post-remediation live GET or Mobile decision/write run is claimed, and all unexecuted Mobile scenarios remain `BLOCKED_EXTERNAL`.

## Controlled Live Scenarios

| Scenario | Status | Bounded result | HTTP class | Trace | Signer calls | Broadcaster calls | Blocker / remediation |
| --- | --- | --- | --- | --- | ---: | ---: | --- |
| Mobile approve + exact `0.01 ELF` tDVV send | `BLOCKED_EXTERNAL` | Controlled prepares reached LOW-risk `PENDING_APPROVAL` and Nyx delivery, but no Mobile approval completed and no on-chain send occurred | 2xx prepare / no approved send | `REDACTED` | 0 | 0 | Complete a human Mobile approval within an explicitly authorized window, then send only its original `prepareId` |
| Expiry fail-closed | `PASS` | Two separate exact-amount tDVV EOA prepares bound to `NYXID`, were delivered, received no Mobile decision, and became `EXPIRED`; original send returned stable `APPROVAL_EXPIRED`, no tx result, and dispatch claim count remained zero | 2xx prepare / 409 send | `REDACTED` | 0 | 0 | None; this proves expiry containment only, not approval or broadcast success |
| Duplicate send | `BLOCKED_EXTERNAL` | No original successful send exists to retry | `NOT_RUN` | `NOT_RUN` | not observed | not observed | Complete approved scenario first, then reuse only its original `prepareId` |
| Mobile deny | `BLOCKED_EXTERNAL` | No controlled denied request created | `NOT_RUN` | `NOT_RUN` | not observed | not observed | Same candidate/preflight/write-window prerequisites as approve scenario |
| Restart recovery | `BLOCKED_EXTERNAL` | No approved delivery/correlation window available for restart drill | `NOT_RUN` | `NOT_RUN` | not observed | not observed | Start candidate with real Postgres and approved restart window; never create a replacement intent |

No denied, expired, unavailable, owner-mismatched, or ambiguous case contains successful signer or broadcaster evidence. No public tDVV transaction ID is recorded because no live write occurred.

## Automated Release Verification

This table is reconciled after the final WP07 verification run. `BLOCKED_EXTERNAL` and `NOT_RUN` are not passes.

| UTC | Command | Status | Bounded result / blocker |
| --- | --- | --- | --- |
| `2026-08-05T23:30:13Z` | Focused WP06 doctor/release tests | `PASS` | 2 files, 40 tests passed; exact edge, direct identity rejection, proxy success, redirect and malformed-source boundaries covered |
| `2026-08-06T00:13:59Z` | Production projection focused regression | `PASS` | 2 files, 38 tests passed; production `buildApp` projects persisted delivery fields, omits private correlation, and omits `approvalUrl` when no Web Console URL is configured |
| `2026-08-05T23:30:13Z` | `pnpm build`; `pnpm lint`; `pnpm worker:build` | `PASS` | Gateway TypeScript build/lint and Bun worker bundle passed |
| `2026-08-06T00:13:59Z` | `pnpm test` | `PASS` | 113 files passed, 3 skipped; 1316 tests passed, 18 skipped |
| `2026-08-05T23:30:13Z` | `pnpm test:contract` | `PASS` | 6 files, 44 tests passed |
| `2026-08-05T23:30:13Z` | `pnpm test:provider`; `pnpm test:provider-runtime` | `PASS` | Provider contracts: 17 files, 279 passed, 1 skipped; official SDK runtime smoke passed for three providers |
| `2026-08-05T23:30:13Z` | `pnpm test:security` | `PASS` | Security: 12 files/64 tests; focused health-secret check: 2 passed/6 skipped. Its pre-stage scan is not the final WP07 scan |
| `2026-08-05T23:30:13Z` | `pnpm test:ops`; `pnpm test:approval-architecture` | `PASS` | Ops: 6 files/55 tests; architecture: 2 files/17 tests |
| `2026-08-06T00:13:59Z` | `pnpm test:coverage`; `pnpm verify:approval-coverage` | `PASS` | 1316 passed/18 skipped; statements 86.09%, branches 80.63%, functions 90.96%, lines 86.39%; 5 sensitive modules passed |
| `2026-08-06T00:13:59Z` | `pnpm docs:api:check`; `pnpm verify:catalog` | `PASS` | 2 READMEs matched exactly 65 runtime operations; no forbidden IDs or local UI tools |
| `2026-08-05T23:30:13Z` | `pnpm audit:dependencies` | `PASS` | Two known findings were approved and policy-compliant |
| `2026-08-05T23:30:13Z` | `pnpm smoke:load` | `PASS` | Deterministic local smoke passed with 65 catalog operations, policy denial, one poller update, zero second update, and bounded audit output |
| `2026-08-06T00:13:59Z` | `pnpm verify:completion` | `PASS` | Required completion evidence present |
| `2026-08-05T23:30:13Z` | `pnpm doctor:domain-providers` | `PASS` | Static read-only checks passed; unconfigured live/provider probes correctly remained `NOT_RUN` |
| `2026-08-06T00:13:59Z` | `pnpm test:postgres` | `PASS` | 2 files, 6 tests passed against real Postgres |
| `2026-08-06T00:13:59Z` | Aggregate `approval-postgres` stage | `PASS` | Multi-instance approval and approval-delivery parity/load passed inside the clean aggregate gate |
| `2026-08-06T00:13:59Z` | `pnpm smoke:approval-load` | `PASS` | Real-Postgres 1,000-row gate and runtime drain each passed; zero duplicates and zero unauthorized claims |
| `2026-08-06T00:13:59Z` | `pnpm verify:release` | `PASS` | All 20 aggregate stages passed, including Postgres, coverage, catalog, docs, completion, dependency, load, and tracked secret-scan gates |
| `2026-08-06T00:15:57Z` | `pnpm secret:scan` after staging all WP07 docs | `PASS` | All 9 owned docs, including the three newly tracked artifacts, were scanned; zero forbidden or secret-looking values found |

## Acceptance Verdict

`BLOCKED_EXTERNAL`: candidate-plus-proxy read-only readiness, real-Postgres gates, and expiry fail-closed evidence pass, but controlled Mobile approve/send, deny, duplicate, restart, and on-chain write acceptance remain unexecuted because no human Mobile decision completed. No blocked or unexecuted scenario is promoted to `PASS`.
