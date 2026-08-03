---
work_package_id: WP03
title: Credential Boundary and Secret Scan Hardening
dependencies:
- WP02
requirement_refs:
- FR-005
- FR-008
tracker_refs: []
planning_base_branch: feat/3-credential-node-live-integration
merge_target_branch: feat/3-credential-node-live-integration
branch_strategy: Planning artifacts for this mission were generated on feat/3-credential-node-live-integration. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into feat/3-credential-node-live-integration unless the human explicitly redirects the landing branch.
subtasks:
- T008
- T009
- T010
agent: "codex"
shell_pid: "84410"
history:
- at: '2026-07-09T02:10:20+08:00'
  event: created
agent_profile: node-norris
authoritative_surface: tests/security/
create_intent:
- tests/security/credential-node-boundary.test.ts
execution_mode: code_change
model: gpt-5
owned_files:
- scripts/secret-scan.ts
- src/domain/secret-redaction.ts
- tests/security/credential-node-boundary.test.ts
role: implementer
tags: []
---

## ⚡ Do This First: Load Agent Profile

Load the assigned profile before reading or editing files:

```bash
/ad-hoc-profile-load node-norris
```

Then read `spec.md`, `plan.md`, `research.md`, `data-model.md`, `contracts/nyxid-credential-node-contract.md`, and WP02 output.

## Objective

Extend the repository secret boundary so mission 3 docs, contracts, harness evidence, and security tests cannot leak Gateway bearer values, NyxID delegation values, or wallet signing material.

## Context

The existing scanner covers docs, mission 1/2 contracts, write checklist, and fixtures. Mission 3 introduces live evidence templates and node-route artifacts, so the scanner and tests must include them before operator docs are treated as safe.

## Subtasks

### T008 - Extend secret scan coverage to mission 3 contracts/checklists/evidence

- Update `scripts/secret-scan.ts` include paths to cover mission 3 contract/checklist artifacts and any new live evidence docs created by WP04.
- Keep the allowed negative fixture list narrow.
- Add or adjust patterns only if needed for Credential Node risks such as node registration tokens, node auth tokens, delegation token fields, bearer values, provider secrets, and raw 32-byte secret candidates.
- Avoid false positives for safe placeholder names used in docs.

Validation:

```bash
pnpm secret:scan
```

### T009 - Add security tests for Credential Node credential separation

- Add `tests/security/credential-node-boundary.test.ts`.
- Assert NyxID service credential examples/templates name only the Gateway bearer credential source, not wallet signing material.
- Assert custom service/node profile validation rejects or flags forbidden credential names when they imply wallet password, private material, mnemonic material, raw keystore, or signer env values.
- Assert Gateway responses/evidence do not include authorization or delegation values.

Validation:

```bash
pnpm test -- tests/security/credential-node-boundary.test.ts
```

### T010 - Prove routing harness and evidence output redact Gateway bearer and NyxID delegation values

- Use WP02 harness output in security tests.
- Include fake values that are obviously non-real and short enough not to trip raw secret scanners unless intentionally testing redaction in memory.
- Assert serialized evidence replaces or omits sensitive header values.
- If `src/domain/secret-redaction.ts` needs an additive helper for header/evidence redaction, keep it generic and covered by tests.

Validation commands:

```bash
pnpm test:security
pnpm test -- tests/integration/credential-node-routing.test.ts tests/security/credential-node-boundary.test.ts
pnpm lint
```

## Branch Strategy

Use the Spec Kitty lane worktree assigned for WP03. Planning/base branch and final merge target are both `feat/3-credential-node-live-integration`.

## Definition of Done

- Secret scan covers mission 3 artifacts.
- Credential Node docs/templates/tests prove Gateway bearer is not wallet signing material.
- Harness evidence is safe to serialize.
- `pnpm test:security` passes.

## Reviewer Guidance

Look for secret-shaped examples introduced by this WP. Scanner coverage is only useful if the new docs and evidence locations are actually included.

## Activity Log

- 2026-07-08T18:36:38Z – codex – shell_pid=84410 – Assigned agent via action command
- 2026-07-08T18:39:35Z – codex – shell_pid=84410 – Ready for review: secret scan now covers mission 3 contract artifacts, flags NyxID node token patterns, and security tests prove Credential Node profile names, harness evidence, Gateway bearer, and delegation values stay out of serialized outputs. Validation: pnpm test -- tests/security/credential-node-boundary.test.ts; pnpm test:security; pnpm test -- tests/integration/credential-node-routing.test.ts tests/security/credential-node-boundary.test.ts; pnpm lint; pnpm build.
- 2026-07-08T18:39:59Z – codex – shell_pid=84410 – Started review via action command
- 2026-07-08T18:43:05Z – user – shell_pid=84410 – Review passed: secret scan covers mission 3 artifacts, Credential Node token patterns are detected, profile validation rejects wallet-signing credential names without echoing them, and harness evidence redacts Gateway bearer plus NyxID delegation values. Validation: pnpm secret:scan; pnpm test:security; pnpm lint; pnpm build.
