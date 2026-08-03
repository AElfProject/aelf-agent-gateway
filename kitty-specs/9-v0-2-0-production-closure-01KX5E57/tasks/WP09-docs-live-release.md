---
work_package_id: WP09
title: Documentation Live Evidence and Release Closeout
dependencies:
- WP08
requirement_refs:
- FR-001
- FR-002
- FR-003
- FR-024
tracker_refs: []
planning_base_branch: codex/9-v0-2-0-production-closure
merge_target_branch: codex/9-v0-2-0-production-closure
branch_strategy: Planning artifacts for this mission were generated on codex/9-v0-2-0-production-closure. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/9-v0-2-0-production-closure unless the human explicitly redirects the landing branch.
subtasks:
- T041
- T042
- T043
- T044
- T045
agent: "codex"
shell_pid: "5602"
history: []
agent_profile: reviewer-renata
authoritative_surface: docs/
create_intent:
- docs/v0.2.0-live-pilot-checklist.md
- docs/v0.2.0-release-evidence.md
- tests/contract/completion-audit.test.ts
execution_mode: code_change
owned_files:
- README.md
- .env.example
- docs/nyxid-aelf-gateway-operator-guide.md
- docs/security-review.md
- docs/completion-audit.md
- docs/project-review-2026-07-10.md
- docs/nyxid-credential-node-live-checklist.md
- docs/v0.2.0-live-pilot-checklist.md
- docs/v0.2.0-release-evidence.md
- tests/e2e-write-small-amount/manual-checklist.md
- scripts/audit-original-plan.ts
- tests/contract/completion-audit.test.ts
role: reviewer
tags:
- documentation
- operations
- live-evidence
- release
---

## ⚡ Do This First: Load Agent Profile

Load `implementer-ivan` through `/ad-hoc-profile-load` before editing. Treat documentation as a behavior contract; do not claim external live success without evidence.

## Objective

Synchronize operator/user/security documentation with shipped 0.2.0 behavior, generate the 38-operation README list, provide sanitized live/rollback procedures and record the actual final gate result.

## Context

The baseline review explicitly says FAIL for production. This WP may change that verdict only if automated release gates pass and the stated operator-gated evidence actually exists. Otherwise report code/contract readiness and list the exact missing external proof.

## Subtasks

### T041 - README/API generation

- Generate/verify README operation table from runtime OpenAPI.
- Document 38 operations, 201/202 wallet behavior, CA auth flow, exact catalog and current provider status.
- Document Node/Bun/Postgres prerequisites and configuration deprecations.
- Keep unsupported/non-goal list explicit.

### T042 - Operator/security/completion docs

- Update startup, worker permissions, JWT/JWKS, dual-chain routing, write kill switch, dispatch reconciliation and rollback drain.
- Revise threat model for signed journal and transient CA code exception.
- Update completion audit capability-by-capability with concrete test/evidence links.
- Ensure no secret-bearing example values are introduced.

### T043 - Live templates

- Add tDVV EOA/CA/guardian/recover/contract and AELF read/tiny-transfer checklist.
- Include preflight, minimum caps, failure drills, 48-hour observation and sanitization review.
- Separate `not run`, `blocked`, `failed` and `passed`; empty template is never success.

### T044 - Evidence checker

- Update original-plan audit for new production artifacts and exact 38 catalog.
- Add checks that live evidence has explicit status and cannot pass from file existence alone.
- Update completion-audit contract test.

### T045 - Final matrix/result

- Run `pnpm verify:release` and record date/commit/gate summaries.
- Attempt only safe external preflights available in environment; never request/persist secrets in artifacts.
- Record hosted NyxID, Postgres, tDVV and AELF statuses honestly.
- Update baseline review verdict according to evidence, not intention.

## Validation

```bash
pnpm verify:release
pnpm test -- tests/contract/readme-api-sync.test.ts tests/contract/completion-audit.test.ts
pnpm exec tsx scripts/audit-original-plan.ts
pnpm secret:scan
git diff --check
```

## Definition of Done

- README and runtime OpenAPI operation sets are identical.
- Operator can configure, stop, reconcile and roll back without guessing.
- Security/completion reports match actual code and tests.
- Live evidence is either real and sanitized or explicitly operator-blocked.

## Risks and Reviewer Focus

- Reject statements such as production-ready when hosted/live gates are absent.
- Inspect examples/evidence with secret scanner before approval.
- Verify docs mention the safer local-code-entry alternative as follow-up to the approved exception.

## Implementation Command

```bash
spec-kitty agent action implement WP09 --agent codex --mission 01KX5E5700XAN7XHTNVJCR8H8P
```

## Activity Log
- 2026-07-13T10:39:52Z – codex – shell_pid=5602 – Assigned agent via action command
- 2026-07-13T11:12:08Z – codex – shell_pid=5602 – Ready for review: 17/17 release gates passed on revision 273cd35; external live pilot remains explicitly blocked.
- 2026-07-13T11:13:36Z – codex – shell_pid=5602 – Started review via action command
- 2026-07-13T11:16:29Z – user – shell_pid=5602 – Moved to planned
- 2026-07-13T11:16:53Z – codex – shell_pid=5602 – Started implementation via action command
- 2026-07-13T11:20:27Z – codex – shell_pid=5602 – Cycle 2 fix ready: realistic status-only promotion is rejected; contract 30/30, completion audit, secret scan and diff check pass.
- 2026-07-13T11:20:42Z – codex – shell_pid=5602 – Started review via action command
- 2026-07-13T11:23:01Z – user – shell_pid=5602 – Review passed: cycle-1 false-pass finding fixed; realistic blocker text cannot be promoted by status-only edits; contract 30/30, completion audit, secret scan, diff check and all eight anti-pattern gates pass/N/A.
