---
work_package_id: WP02
title: Structured Contract Allowlist Policy
dependencies: []
requirement_refs:
- FR-004
- FR-005
- FR-007
tracker_refs: []
planning_base_branch: feat/3-credential-node-live-integration
merge_target_branch: feat/3-credential-node-live-integration
branch_strategy: Planning artifacts for this mission were generated on feat/3-credential-node-live-integration. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into feat/3-credential-node-live-integration unless the human explicitly redirects the landing branch.
base_branch: kitty/mission-4-ca-guardian-and-contract-allowlist-write-flow-01KX1JG3
base_commit: 94720c04edf22ea4eff7422efdd4f3f070c785f9
created_at: '2026-07-08T19:22:00+00:00'
subtasks:
- T005
- T006
- T007
- T008
agent: "reviewer:default:reviewer-renata:reviewer"
history: []
agent_profile: node-norris
authoritative_surface: src/domain/
create_intent:
- src/domain/contract-allowlist.ts
- src/config/policy.ts
- tests/unit/contract-allowlist.test.ts
execution_mode: code_change
model: gpt-5
owned_files:
- src/domain/contract-allowlist.ts
- src/config/policy.ts
- tests/unit/contract-allowlist.test.ts
- tests/ops/graceful-degradation.test.ts
role: implementer
tags: []
shell_pid: "84410"
---

## Do This First: Load Agent Profile

```bash
/ad-hoc-profile-load node-norris
```

Read `spec.md`, `plan.md`, `research.md`, `data-model.md`, and `contracts/ca-contract-allowlist-contract.md`.

## Objective

Create a structured contract allowlist model that separates view/write/approve methods, rejects wildcard or ambiguous config, and enforces approve caps.

## Subtasks

### T005 - Add structured contract allowlist config parser and domain validator

- Add `CONTRACT_ALLOWLIST_JSON` or equivalent structured config.
- Parse to domain entries with chainId, contractAddress, methodName, methodType, riskLevel and optional caps.

### T006 - Enforce exact matching and reject wildcard config

- Reject wildcard chain, contract or method.
- Match chain/contract/method exactly after canonical normalization.

### T007 - Add approve-like method cap detection and cap validation

- Treat approve/allowance/authorization-style methods as approve-like.
- Require cap for approve-like methods.
- Reject over-cap prepare requests.

### T008 - Cover allowlist policy with tests

- Add unit tests for valid view/write/approve entries.
- Add negative tests for wildcard, missing cap, wrong chain, wrong method and malformed JSON.

## Validation

```bash
pnpm test -- tests/unit/contract-allowlist.test.ts tests/ops/graceful-degradation.test.ts
pnpm lint
pnpm build
```

## Definition of Done

- Structured allowlist exists.
- String-only allowlist is no longer the only security boundary.
- Approve caps are enforced before any provider call.


## Activity Log

- 2026-07-08T19:28:33Z – codex – shell_pid=84410 – Assigned agent via action command
- 2026-07-08T19:40:03Z – codex – shell_pid=84410 – Ready for review: structured contract allowlist parser, exact match validation, wildcard rejection, and approve cap enforcement implemented in lane-b commit 741f5ab.
- 2026-07-08T19:43:04Z – reviewer – shell_pid=84410 – Started review via action command
- 2026-07-08T19:46:55Z – user – shell_pid=84410 – Moved to planned
- 2026-07-08T19:51:29Z – reviewer:default:reviewer-renata:reviewer – shell_pid=84410 – Re-attaching canonical WP02 review feedback for cycle-2 fix: structured contract allowlist must be wired into ContractWriteAdapter production prepare path before any provider call.
- 2026-07-08T19:51:37Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Started implementation via action command
- 2026-07-08T19:54:42Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Ready for review after cycle-2 fix: lane-b commit 373ba24 wires structured contract allowlist validation into ContractWriteAdapter.prepareContractWrite before provider access, removes the legacy string-only allowlist production gate, normalizes contract/method values, maps allowlist policy denials to GatewayHttpError, and adds ops coverage proving legacy CONTRACT_WRITE_ALLOWLIST alone cannot authorize uncapped approve-like writes while structured exact matches can reach the provider. Scope note: src/adapters/contract-write-adapter.ts was touched because the reviewer-identified blocker was dead structured enforcement in the production write path. Validation passed: pnpm test -- tests/unit/contract-allowlist.test.ts tests/ops/graceful-degradation.test.ts; pnpm lint; pnpm build; pnpm test:contract. Reproduction grep now shows assertPolicyContractAllowlistRequest called by production adapter and no isContractAllowlisted production caller.
- 2026-07-08T19:55:42Z – reviewer:default:reviewer-renata:reviewer – shell_pid=84410 – Started review via action command
- 2026-07-08T20:02:13Z – user – shell_pid=84410 – Review passed: cycle-2 structured contract allowlist fix verified; production adapter enforces structured allowlist before provider access, legacy string allowlist cannot authorize writes, targeted tests/lint/build passed
