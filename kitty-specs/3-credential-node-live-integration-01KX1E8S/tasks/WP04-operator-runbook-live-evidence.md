---
work_package_id: WP04
title: Operator Runbook and Live Evidence
dependencies:
- WP01
- WP02
- WP03
requirement_refs:
- FR-001
- FR-002
- FR-006
- FR-007
- FR-008
- FR-010
tracker_refs: []
planning_base_branch: feat/3-credential-node-live-integration
merge_target_branch: feat/3-credential-node-live-integration
branch_strategy: Planning artifacts for this mission were generated on feat/3-credential-node-live-integration. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into feat/3-credential-node-live-integration unless the human explicitly redirects the landing branch.
subtasks:
- T011
- T012
- T013
- T014
agent: "codex:gpt-5:default:reviewer"
shell_pid: "84410"
history:
- at: '2026-07-09T02:10:20+08:00'
  event: created
agent_profile: curator-carla
authoritative_surface: docs/nyxid-aelf-gateway-operator-guide.md
create_intent:
- docs/nyxid-credential-node-live-checklist.md
execution_mode: code_change
model: gpt-5
owned_files:
- docs/nyxid-aelf-gateway-operator-guide.md
- docs/nyxid-credential-node-live-checklist.md
- docs/security-review.md
role: curator
tags: []
---

## ⚡ Do This First: Load Agent Profile

Load the assigned profile before reading or editing files:

```bash
/ad-hoc-profile-load curator-carla
```

Then read `spec.md`, `plan.md`, `research.md`, `quickstart.md`, `contracts/nyxid-credential-node-contract.md`, and outputs from WP01-WP03.

## Objective

Turn the Credential Node contract into operator-facing runbook, troubleshooting, security review, and sanitized live evidence guidance.

## Context

The current operator guide mentions Credential Node routing but treats live validation as deferred. This WP must give operators a clear, safe path through node registration, service binding, catalog verification, MCP client proof, and evidence capture without storing live secrets.

## Subtasks

### T011 - Update operator guide with current Credential Node registration and service binding workflow

- Expand `docs/nyxid-aelf-gateway-operator-guide.md` section 5.
- Include Gateway local/private startup checks, OpenAPI checks, node registration template, service add template, credential-name guidance, and MCP client catalog verification.
- Make it explicit that CLI syntax should be confirmed against the installed NyxID CLI help during live execution.
- State that the Credential Node injects only Gateway bearer credential and never wallet signing material.

Validation:

- Docs use safe placeholders only.
- Commands remain copy-adaptable without containing real credentials.

### T012 - Add live hosted NyxID verification checklist and sanitized evidence template

- Add `docs/nyxid-credential-node-live-checklist.md`.
- Include preflight, local Gateway checks, node registration, custom service binding, catalog operationId proof, read-only MCP tool proof, routed audit/node evidence, failure drills, and secret review.
- Include a sanitized evidence block aligned with the mission contract.
- Mark hosted live validation as manual/operator-gated.

Validation:

```bash
pnpm secret:scan
```

### T013 - Update security review with Gateway bearer vs wallet signing credential boundary

- Update `docs/security-review.md`.
- Add a dedicated section explaining the allowed Credential Node credential movement.
- Cross-reference WP01 catalog verifier, WP02 harness, WP03 secret scan/security tests, and live checklist.
- Avoid claiming real hosted success unless evidence exists.

Validation:

- Security review distinguishes Gateway HTTP auth from wallet signing credentials in plain language.
- No new unresolved security assertions appear without evidence.

### T014 - Add troubleshooting coverage for node offline, Gateway unavailable, auth missing, catalog drift, and public bind risk

- Add operator actions for each failure.
- Include what command/test should catch it and what rollback is safe.
- State that rollback should not delete wallet material.
- Include traceId/evidence expectations without exposing secret values.

Validation commands:

```bash
pnpm test:security
pnpm test:contract
```

## Branch Strategy

Use the Spec Kitty lane worktree assigned for WP04. Planning/base branch and final merge target are both `feat/3-credential-node-live-integration`.

## Definition of Done

- Operator guide is complete for Credential Node live integration.
- Live checklist/evidence template exists and is scanner-safe.
- Security review reflects the new boundary and automated evidence.
- Troubleshooting covers the specified failure modes.

## Reviewer Guidance

Review with an operator's eyes: every live step should be actionable, every credential placeholder should be safe, and every completion claim should be backed by WP01-WP03 evidence or explicitly manual.

## Activity Log

- 2026-07-08T18:43:52Z – codex:gpt-5:default:implementer – shell_pid=84410 – Assigned agent via action command
- 2026-07-08T18:49:20Z – codex:gpt-5:default:implementer – shell_pid=84410 – Ready for review: operator guide now covers local Gateway checks, node registration, credential naming, service binding, catalog/MCP proof, and troubleshooting; live checklist provides sanitized evidence and failure drills; security review records the Gateway bearer versus wallet signing boundary. Validation: pnpm secret:scan; pnpm test:security; pnpm test:contract; pnpm lint.
- 2026-07-08T18:49:49Z – codex:gpt-5:default:reviewer – shell_pid=84410 – Started review via action command
- 2026-07-08T18:50:57Z – user – shell_pid=84410 – Moved to planned
- 2026-07-08T18:51:29Z – codex:gpt-5:default:implementer – shell_pid=84410 – Started implementation via action command
- 2026-07-08T18:52:22Z – codex:gpt-5:default:implementer – shell_pid=84410 – Ready for review after feedback: security review no longer lists mission 3 as unresolved follow-up; hosted Credential Node evidence remains explicitly operator-gated. Validation: pnpm secret:scan; pnpm test:security; pnpm test:contract; pnpm lint.
- 2026-07-08T18:52:41Z – codex:gpt-5:default:reviewer – shell_pid=84410 – Started review via action command
- 2026-07-08T18:53:23Z – user – shell_pid=84410 – Review passed: operator runbook, live checklist, and security review satisfy WP04 scope; review feedback about mission 3 follow-up status is fixed; docs remain scanner-safe. Validation: pnpm secret:scan; pnpm test:security; pnpm test:contract; pnpm lint.
