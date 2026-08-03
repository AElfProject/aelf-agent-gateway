---
work_package_id: WP05
title: Operator Docs, Security Review, and Completion Audit
dependencies:
- WP01
- WP02
- WP03
- WP04
requirement_refs:
- C-001
- C-002
- FR-010
- FR-011
- FR-012
- NFR-001
tracker_refs: []
planning_base_branch: feat/2-portkey-sdk-keystore-hardening
merge_target_branch: feat/2-portkey-sdk-keystore-hardening
branch_strategy: Planning artifacts for this mission were generated on feat/2-portkey-sdk-keystore-hardening. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into feat/2-portkey-sdk-keystore-hardening unless the human explicitly redirects the landing branch.
subtasks:
- T017
- T018
- T019
- T020
agent: codex
history:
- at: '2026-07-09T00:33:16+08:00'
  event: created
agent_profile: node-norris
authoritative_surface: docs/
create_intent: []
execution_mode: code_change
owned_files:
- docs/nyxid-aelf-gateway-operator-guide.md
- docs/security-review.md
- docs/completion-audit.md
- scripts/audit-original-plan.ts
- tests/e2e-write-small-amount/manual-checklist.md
- tests/e2e-readonly/smoke.test.ts
role: implementer
tags: []
---

## ⚡ Do This First: Load Agent Profile

Load the assigned profile before reading or editing files:

```bash
/ad-hoc-profile-load node-norris
```

Then read the source plan `/Users/project-owner/Downloads/NyxID+本地aelfWalletGateway方案.md`, `docs/completion-audit.md`, and all prior WP outputs.

## Objective

Update operator documentation, security review, manual write verification, and completion audit so the original方案 reflects the newly implemented real EOA signer/keystore boundary.

## Context

The active thread goal requires repeating the original-plan comparison until the product reaches complete form. This WP does not mark the whole product complete unless evidence supports it; it should open or document follow-up Kitty missions for remaining CA/contract/Postgres/UI/cross-chain gaps.

## Subtasks

### T017 — Update operator guide for real EOA mode setup, backup, rollback, and troubleshooting

- Document safe env/config placeholders.
- Explain real/mock EOA mode, wallet directory, wallet context path, password source, and localhost/Credential Node expectations.
- Include rollback to mock/local-safe mode without deleting wallet material.
- Do not include real-looking secrets.

Validation:

- Docs pass secret scan.

### T018 — Update security review and tiny-amount manual write checklist for real signer mode

- Add explicit review of local keystore path, password source, provider sanitizer, signer gate, idempotency, and ambiguous broadcast failure.
- Update manual tiny-amount checklist with allowlisted wallet and explicit human approval steps.
- Keep live write out of automated CI.

Validation:

- `pnpm test:security` passes.

### T019 — Update original-plan completion audit and audit checker expectations

- Move real EOA signer/keystore from deferred/mock-only to implemented evidence if WPs prove it.
- Keep unsupported CA/contract/Postgres/UI/cross-chain items explicitly deferred to later missions.
- Update `scripts/audit-original-plan.ts` if the checker expects evidence paths.

Validation:

- `pnpm exec tsx scripts/audit-original-plan.ts` passes.

### T020 — Run final verification matrix and record remaining follow-up missions

- Run `pnpm test`, `pnpm build`, `pnpm lint`, `pnpm test:contract`, `pnpm test:security`, and audit checker.
- Record any unavailable live write validation as manual checklist evidence, not as automated completion.
- List next Kitty missions needed for the full original方案.

Validation commands:

```bash
pnpm test
pnpm build
pnpm lint
pnpm test:contract
pnpm test:security
pnpm exec tsx scripts/audit-original-plan.ts
```

## Branch Strategy

WP05 depends on all implementation WPs. It can draft docs early, but final audit must reflect actual merged behavior.

## Definition of Done

- Docs and audit accurately describe real EOA mode.
- Security review has no unresolved wallet-secret blocker.
- Completion audit advances the original方案 evidence and names remaining follow-up missions.
