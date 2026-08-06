---
work_package_id: WP07
title: Bilingual Documentation and Live Acceptance
dependencies:
- WP06
requirement_refs:
- FR-018
- FR-020
- FR-021
- FR-022
- FR-025
- NFR-004
- NFR-006
- NFR-008
- NFR-012
- C-009
- C-011
- C-012
tracker_refs: []
planning_base_branch: codex/11-nyxid-mobile-approval
merge_target_branch: codex/11-nyxid-mobile-approval
branch_strategy: Planning artifacts for this mission were generated on codex/11-nyxid-mobile-approval. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/11-nyxid-mobile-approval unless the human explicitly redirects the landing branch.
subtasks:
- T033
- T034
- T035
- T036
- T037
agent: "codex"
history: []
agent_profile: curator-carla
authoritative_surface: docs/
create_intent: []
execution_mode: code_change
owned_files:
- README.md
- README_EN.md
- SECURITY.md
- docs/**
role: curator
tags: []
shell_pid: "82955"
---

# Work Package Prompt: WP07 – Bilingual Documentation and Live Acceptance

## ⚡ Do This First: Load Agent Profile

Use the `/ad-hoc-profile-load` skill to load the agent profile specified in the frontmatter, and behave according to its guidance before parsing the rest of this prompt.

- **Profile**: `curator-carla`
- **Role**: `curator`
- **Agent/tool**: `codex`

If no profile is specified, run `spec-kitty agent profile list` and select the best match for this work package's `task_type` and `authoritative_surface`.

---

## Objective

Ship synchronized Chinese and English documentation, operator procedures, security/completion reviews, and sanitized acceptance artifacts for NyxID Mobile Approval. Prove the release against the implemented WP01–WP06 contracts without weakening fail-closed approval, owner isolation, secret redaction, exactly-once dispatch, or rollback safety.

## Context

WP07 begins only after WP06 is complete on `codex/11-nyxid-mobile-approval`. Treat the implementation, OpenAPI, doctor, release gate, and tests from WP01–WP06 as read-only dependencies; if behavior differs from the frozen mission contract, report the dependency gap rather than documenting aspirational behavior.

NyxID is the default approval provider for newly created approvals. `local` is an explicit startup choice, not an automatic outage fallback. Existing approvals retain their persisted provider binding. Mobile Approve records authorization only; the same owner's agent must still send the original `prepareId`, and the signer remains local to the Gateway.

Enforce ATDD/TDD red-first documentation practice for every subtask. Run the named stable check before editing and capture a meaningful RED result caused by a missing, stale, or inconsistent documentation/evidence assertion. Then make the smallest owned-file change and rerun to GREEN. A broken fixture, unavailable unapproved external service, missing local secret, or unrelated compile failure is not acceptable RED evidence.

Edit only the four `owned_files` entries in frontmatter. `docs/**` permits the exact documentation files named below; do not modify source, schemas, scripts, package metadata, tests, generated planning artifacts, or dependency-owned WP files. Finish with exactly one implementation commit containing only WP07-owned files. Do not push.

### Subtask T033: Publish bilingual usage and migration guidance

**Purpose**: Make the default NyxID approval workflow and migration from existing local approval behavior understandable and equivalent in both top-level READMEs.

**Steps**:

1. Run `pnpm docs:api:check` and the WP06 release-gate test before editing; record only a documentation-related RED assertion, not unrelated failures.
2. Update `README.md` with a concise Chinese NyxID Mobile Approval section covering dedicated profile setup, default `nyxid`, Push/readiness preflight, prepare → Mobile decision → explicit send, and safe approval-status fields.
3. Update `README_EN.md` with semantically equivalent English guidance. Keep commands, defaults, error codes, and safety statements aligned across languages.
4. Explain migration precisely: existing database rows remain `LOCAL`; existing approvals keep their stored provider; a missing `GATEWAY_APPROVAL_PROVIDER` now selects `nyxid`; `local` must be explicit; unknown values fail startup.
5. State that Nyx outage, invalid session, owner mismatch, missing Push, unknown status, expiry, and ambiguity block writes without impairing read-only routes and never trigger automatic local fallback.
6. Replace stale claims that Mobile Push approval is unsupported. Do not claim Mobile approval auto-signs, auto-sends, or changes the exact 65-operation agent catalog.
7. Link both READMEs to `docs/nyxid-aelf-gateway-operator-guide.md`, `docs/nyxid-mobile-approval-live-checklist.md`, and the mission live evidence.
8. Do not hand-edit generated catalog markers. If runtime-generated README tables differ, defer their regeneration to T035.

**Files**:

- `README.md` — Chinese usage, migration, safety, and documentation links.
- `README_EN.md` — English semantic counterpart with identical operational meaning.

**Validation**:

- `pnpm docs:api:check`
- `rg -n "GATEWAY_APPROVAL_PROVIDER|NYXID_APPROVAL_PROFILE_DIR|Mobile|local|prepareId" README.md README_EN.md`
- Confirm neither README describes local approval as the implicit default or Mobile approval as automatic broadcast.

### Subtask T034: Add operator setup, fallback, incident, and rollback procedures

**Purpose**: Give a fresh private deployment a safe, stepwise runbook for configuration, readiness, normal operation, provider switching, incident containment, and rollback.

**Steps**:

1. Run the WP06 Nyx approval doctor test and release-gate test in RED against the current operator documentation.
2. Extend `docs/nyxid-aelf-gateway-operator-guide.md`; preserve existing naming, Credential Node, wallet, Postgres, and domain-provider guidance rather than replacing it.
3. Add dedicated-profile setup using a placeholder profile such as `aelf-gateway-approval`, same-account Mobile login, owner-only directory, regular non-symlink token files, and `0600` or stricter token permissions.
4. Document every Mission 11 configuration variable and bound from `plan.md`, including the default provider, profile/base URL, Push requirement, timeout, polling, batch, recovery-page, and circuit settings. Never show token values or copy profile contents.
5. Add a startup/readiness sequence: keep writes disabled, run the read-only Nyx approval doctor, verify session owner match, Push/device readiness, delivery worker, poller, queues, retries, and ambiguity count, then enable controlled writes.
6. Add explicit-local fallback procedure: disable writes, stop new prepares, drain delivery and dispatch claims, set `GATEWAY_APPROVAL_PROVIDER=local`, restart, and apply local behavior only to approvals created afterward.
7. Add incident playbooks for session/refresh failure, Push unavailable, provider outage/protocol drift, owner mismatch, stuck delivery, and `AMBIGUOUS`. Each playbook must disable writes when authorization evidence is uncertain, preserve DB/audit/Trace evidence, and forbid guessing or recreating approval state.
8. Add rollback steps matching the plan: disable writes, drain leases/dispatch claims, stop workers, preserve the dedicated profile and expand-only DB records, start the previous binary in local/read-only mode, and never reinterpret Nyx-bound approvals.
9. Add a clear warning that old binaries must not run concurrently after Nyx-bound rows exist and that mainnet or multi-host shared-profile rollout is outside this mission.

**Files**:

- `docs/nyxid-aelf-gateway-operator-guide.md` — setup, default behavior, doctor, fallback, incidents, and rollback.

**Validation**:

- `pnpm test -- tests/ops/nyxid-approval-doctor.test.ts tests/ops/release-gate.test.ts`
- `pnpm secret:scan`
- Confirm all examples use placeholders and no personal path, owner ID, request ID, DSN, device token, access token, refresh token, or Authorization value appears.

### Subtask T035: Synchronize API, security, and completion documentation

**Purpose**: Keep public API claims, generated catalog tables, security posture, and completion status aligned with the shipped runtime rather than with planning intent.

**Steps**:

1. Run `pnpm docs:api:check`, `pnpm verify:catalog`, and the OpenAPI contract test in RED before changing synchronized documentation.
2. Run `pnpm exec tsx scripts/generate-api-docs.ts` only if generated README blocks are stale; retain only changes to `README.md` and `README_EN.md`, and never edit the generator or OpenAPI source in WP07.
3. Document optional approval response fields exactly as implemented: `provider`, `deliveryStatus`, `externalExpiresAt`, and safe `approvalUrl`. Do not expose `nyxRequestId`, owner/session identifiers, raw projection arguments, or token metadata.
4. Document stable externally managed, pending, rejected, expired, unavailable, session, Push, owner mismatch, ambiguity, and protocol error behavior using the implemented codes. If code/OpenAPI diverges from the adapter contract, stop and report the dependency issue.
5. Update `SECURITY.md` with bilingual Nyx approval boundaries: decision-channel-only role, dedicated human session sensitivity, forbidden evidence fields, fail-closed incident response, and no signer or signed-byte access.
6. Update `docs/security-review.md` with Mission 11 evidence and a verdict that distinguishes automated pass, controlled live pass, `BLOCKED_EXTERNAL`, and `NOT_RUN`; never promote an unexecuted live scenario.
7. Update `docs/completion-audit.md` to map Mission 11 requirements and exit criteria to exact implementation tests, synchronized docs, doctor output, release gates, and live evidence.
8. Preserve the exact 65 operation IDs and unchanged `{prepareId}`-only send contracts. No Nyx token, approval-management, generic tool, or signer operation may appear in agent-facing docs.

**Files**:

- `README.md` and `README_EN.md` — generated API blocks and public behavior.
- `SECURITY.md` — bilingual security/incident boundary.
- `docs/security-review.md` — current Mission 11 security verdict and evidence.
- `docs/completion-audit.md` — requirement-to-evidence completion map.

**Validation**:

- `pnpm docs:api:check`
- `pnpm verify:catalog`
- `pnpm test -- tests/contract/openapi.test.ts tests/contract/nyxid-catalog.test.ts`
- Confirm generated sections are byte-stable on a second generator/check run.

### Subtask T036: Execute sanitized live Mobile acceptance

**Purpose**: Define and, only with approved prerequisites, execute reproducible live evidence for Mobile approve, deny, duplicate send, and restart recovery without recording secrets or private identifiers.

**Steps**:

1. Create `docs/nyxid-mobile-approval-live-checklist.md` first as the acceptance test. Initialize every row to `NOT_RUN` or `BLOCKED_EXTERNAL`; file existence, unit tests, configuration, and screenshots alone are never `PASS`.
2. Require an operator-approved private Gateway, dedicated same-owner Nyx profile, registered Push device, funded disposable tDVV EOA wallet, approved recipient, exact `0.01 ELF` cap, real Postgres where required, rollback funds, and an explicit live-write window. Mainnet writes are forbidden.
3. Define sanitized evidence fields: committed revision, UTC time, test class, status, bounded result, HTTP class, redacted Trace correlation, signer/broadcaster call count, and optionally an operator-approved public tDVV transaction ID.
4. Forbid raw request/response JSON, owner/approval/prepare/Nyx request IDs, wallet or recipient addresses, profile/home paths, DSNs, tokens, Authorization headers, device metadata, memos, provider payloads, projections, signatures, and signed bytes.
5. Run the read-only doctor and verify provider/session/owner/Push/worker/poller readiness before enabling writes. Any unverifiable field remains `BLOCKED_EXTERNAL` or `FAIL` and must not be worked around.
6. Prepare one `0.01 ELF` tDVV EOA transfer, verify the Mobile projection displays operation, chain, amount, bounded recipient evidence, fee/risk, expiry, and payload hash, then approve in Mobile and send only the original `prepareId` once.
7. Repeat send with the same `prepareId`; prove the same public result or in-progress result is returned with zero additional sign/broadcast effect.
8. Prepare a second controlled request, deny it in Mobile, attempt send, and prove the stable terminal denial with zero signer and broadcaster calls.
9. Exercise the approved restart-recovery drill without creating a replacement intent: restart during the documented delivery/correlation window, recover the unique owner + `prepareId` request, and keep multiple matches quarantined. Do not manufacture ambiguity against production data.
10. Create `docs/nyxid-mobile-approval-live-evidence.md` and record only observed, sanitized results. Use `PASS`, `FAIL`, `BLOCKED_EXTERNAL`, or `NOT_RUN` exactly and explain every non-pass prerequisite/remediation.
11. Create `docs/nyxid-mobile-approval-acceptance-matrix.json` using the WP06 release-gate schema. Map all Mission 11 FR/NFR/constraint IDs to exact automated, review, or live evidence; do not mark a criterion or overall verdict passed while required evidence is blocked or absent.

**Files**:

- `docs/nyxid-mobile-approval-live-checklist.md` — bilingual operator-owned preflight, procedure, stop conditions, sanitization, and rollback checklist.
- `docs/nyxid-mobile-approval-live-evidence.md` — revision-bound sanitized observations.
- `docs/nyxid-mobile-approval-acceptance-matrix.json` — machine-readable requirement evidence and verdict.

**Validation**:

- `pnpm secret:scan`
- `pnpm test -- tests/ops/nyxid-approval-doctor.test.ts tests/ops/release-gate.test.ts`
- `jq empty docs/nyxid-mobile-approval-acceptance-matrix.json`
- Confirm a denied, expired, unavailable, or ambiguous case contains no successful signer/broadcaster evidence.

### Subtask T037: Run full release verification and close the WP

**Purpose**: Produce revision-bound release evidence, reconcile every gate and document, and leave one reviewable implementation commit without pushing.

**Steps**:

1. Run `pnpm verify:release` once before final edits and treat only a WP07-owned documentation/evidence failure as meaningful RED. Resolve dependency failures in their owning WP rather than editing outside this ownership map.
2. Run the full required matrix on the same candidate revision: `pnpm build`, `pnpm lint`, `pnpm test`, `pnpm test:contract`, `pnpm test:provider`, `pnpm test:security`, and `pnpm test:coverage`.
3. Run real-Postgres verification with credentials injected only from the local secret environment: `pnpm test:postgres`. Never print or copy the DSN into evidence.
4. Run `pnpm verify:catalog`, `pnpm docs:api:check`, `pnpm audit:dependencies`, `pnpm smoke:load`, `pnpm verify:completion`, and finally `pnpm verify:release`.
5. Record exact revision, UTC timestamps, command names, pass/fail status, bounded test counts, coverage totals, and sanitized blockers in `docs/nyxid-mobile-approval-live-evidence.md`; never paste raw environment or verbose external responses.
6. Reconcile `docs/nyxid-mobile-approval-acceptance-matrix.json`, `docs/security-review.md`, and `docs/completion-audit.md` with the final results. A failed or blocked required gate prevents an overall pass.
7. Run `git diff --check` and inspect `git status --short`. Confirm every changed path matches one of the four `owned_files` entries and no other contributor's work is staged.
8. Run `pnpm secret:scan` after all evidence edits and manually review changed docs for personal paths, identities, wallet/address material, external request IDs, and stale default/fallback claims.
9. Create exactly one implementation commit using the repository's git-cz + Emoji convention, for example `📝 docs(nyxid): add mobile approval operations and release evidence`. Include only WP07-owned files.
10. Do not push. Report the commit SHA, gate summary, live status, blockers, and any dependency gap for reviewer handoff.

**Files**:

- All and only the frontmatter `owned_files` changed by T033–T037.

**Validation**:

- `pnpm verify:release`
- `pnpm secret:scan`
- `git diff --check`
- `git status --short`
- Exactly one WP07 implementation commit exists locally and no push occurred.

## Definition of Done

- [ ] T033–T037 each followed acceptance-test-first RED → GREEN evidence.
- [ ] Chinese and English README guidance is semantically equivalent and matches runtime defaults.
- [ ] Operator guide covers dedicated profile setup, default behavior, doctor/readiness, explicit fallback, incidents, and rollback.
- [ ] OpenAPI-facing docs preserve optional-only approval fields, exact 65 operations, and strict `{prepareId}` send bodies.
- [ ] `SECURITY.md`, security review, and completion audit reflect the implemented Mission 11 boundary and actual evidence status.
- [ ] Live checklist contains explicit prerequisites, stop conditions, sanitization, incident containment, and rollback.
- [ ] Approve/send, deny, duplicate-send, and restart-recovery rows are observed or honestly marked blocked/not run.
- [ ] Acceptance matrix is valid JSON, covers the full mission, and does not overstate the overall verdict.
- [ ] Full build, lint, test, provider, contract, security, coverage, Postgres, catalog, docs, dependency, load, completion, and release gates are recorded.
- [ ] Secret scan and manual evidence review report zero forbidden material.
- [ ] Only WP07-owned files changed; exactly one local implementation commit exists; nothing was pushed.

## Risks

- Real IDs, tokens, profile paths, DSNs, wallet addresses, or signed material may leak through copied output; mitigate with bounded summaries, placeholders, secret scan, and manual review.
- README languages or generated sections may drift; mitigate with semantic side-by-side review, generator idempotence, and `docs:api:check`.
- Documentation may describe planned rather than shipped behavior; mitigate by treating WP01–WP06 tests/OpenAPI as authoritative and stopping on dependency mismatch.
- A live tDVV action may become irreversible or exceed authorization; mitigate with explicit operator approval, a disposable wallet, exact `0.01 ELF` cap, preflight, stop conditions, and mainnet prohibition.
- External prerequisites can be unavailable; preserve `BLOCKED_EXTERNAL`/`NOT_RUN` instead of inventing success or weakening the gate.
- Provider switching or rollback can reinterpret pending approvals; persist provider binding, drain claims, preserve DB rows, and never approve Nyx-bound work locally.

## Reviewer Guidance

- Compare every default, variable bound, error, and response field against shipped WP01–WP06 behavior and the frozen adapter contract.
- Check Chinese/English parity, generated-section stability, links, and removal of stale “Mobile Push unsupported” claims.
- Verify fallback is explicit, applies only to new approvals, and never activates because Nyx is unavailable.
- Inspect live evidence for exact revision/time/status and zero secrets, private identifiers, invented fixtures, or unsupported PASS claims.
- Confirm approve only authorizes, send uses the original `prepareId`, deny/ambiguity reaches no signer, and duplicate send has no second effect.
- Verify release evidence includes real Postgres, coverage, security, exact catalog, docs sync, dependency audit, load smoke, and final release gate.
- Confirm the diff stays inside the exact ownership map, consists of one implementation commit, and was not pushed.

## Implementation Command

```bash
spec-kitty agent action implement WP07 --agent codex
```

## Activity Log

- 2026-08-05T22:26:24Z – codex:gpt-5:curator-carla:curator – shell_pid=82955 – Assigned agent via action command
- 2026-08-06T00:17:03Z – codex:gpt-5:curator-carla:curator – shell_pid=82955 – Ready for review: bilingual NyxID Mobile Approval docs, sanitized live evidence, acceptance matrix, approved projection remediation closure, and final release gates.
- 2026-08-06T00:18:03Z – codex – shell_pid=82955 – Started review via action command
- 2026-08-06T00:18:53Z – codex – shell_pid=82955 – Started review via action command
- 2026-08-06T00:24:19Z – codex – shell_pid=82955 – Started review via action command
- 2026-08-06T00:30:20Z – user – shell_pid=82955 – Cycle-1 review rejected two factual documentation inconsistencies
- 2026-08-06T00:31:43Z – codex – shell_pid=82955 – Started implementation via action command
- 2026-08-06T00:32:44Z – codex – shell_pid=82955 – Cycle-1 remediation 57b6fc7: identifier boundaries distinguish API/audit contracts from checked-in evidence; current catalog is 65 with historical 38 subset; focused gates green
- 2026-08-06T00:33:52Z – codex – shell_pid=82955 – Started review via action command
- 2026-08-06T00:35:41Z – user – shell_pid=82955 – Review passed: f1b148c closes WP07 cycle-1 identifier-boundary and catalog-count blockers; SECURITY.md preserves required approvalId/prepareId, bounded authorized audit correlation, and bilingual secret-free surfaces; security review states current exact 65 with historical v0.2 subset 38; diff/docs/catalog/completion/secret gates are green.
