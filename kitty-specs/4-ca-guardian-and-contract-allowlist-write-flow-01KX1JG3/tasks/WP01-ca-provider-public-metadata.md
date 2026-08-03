---
work_package_id: WP01
title: CA Provider Boundary and Public Metadata
dependencies: []
requirement_refs:
- FR-001
- FR-002
- FR-003
tracker_refs: []
planning_base_branch: feat/3-credential-node-live-integration
merge_target_branch: feat/3-credential-node-live-integration
branch_strategy: Planning artifacts for this mission were generated on feat/3-credential-node-live-integration. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into feat/3-credential-node-live-integration unless the human explicitly redirects the landing branch.
base_branch: kitty/mission-4-ca-guardian-and-contract-allowlist-write-flow-01KX1JG3
base_commit: 25984e896c03dbd0bec51ab364f552662c8aa65b
created_at: '2026-07-08T19:28:37.536408+00:00'
subtasks:
- T001
- T002
- T003
- T004
agent: "reviewer:default:reviewer-renata:reviewer"
shell_pid: "84410"
history: []
agent_profile: node-norris
authoritative_surface: src/adapters/
create_intent:
- src/adapters/portkey-ca-adapter.ts
- src/services/wallet-service.ts
- src/schemas/wallet.ts
- tests/integration/wallet-balance.test.ts
execution_mode: code_change
model: gpt-5
owned_files:
- src/adapters/portkey-ca-adapter.ts
- src/services/wallet-service.ts
- src/routes/wallets.ts
- src/schemas/wallet.ts
- tests/integration/wallet-balance.test.ts
- tests/security/wallet-response-redaction.test.ts
role: implementer
tags: []
---

## Do This First: Load Agent Profile

Load the assigned profile before reading or editing files:

```bash
/ad-hoc-profile-load node-norris
```

Then read `spec.md`, `plan.md`, `research.md`, `data-model.md`, `quickstart.md`, and `contracts/ca-contract-allowlist-contract.md`.

## Objective

Turn the existing default-off CA seam into a Gateway-controlled CA public metadata path. CA operations must fail closed by default, succeed only through a configured provider, and never expose manager/private/guardian material.

## Subtasks

### T001 - Add CA runtime/provider config and fail-closed validation

- Extend policy/config as needed for CA provider mode without accepting secrets from request bodies.
- Preserve default `PORTKEY_CA_ENABLED=false`.
- Return safe errors for disabled or provider unavailable states.

### T002 - Normalize CA provider public metadata and reject secret-bearing payloads

- Add sanitizer/normalizer for CA provider output.
- Reject private key, mnemonic, manager key, guardian secret, wallet password, raw keystore, Authorization and delegation token fields.
- Keep `secretExported=false`.

### T003 - Wire CA public profile creation through wallet service and route contract

- Support CA creation/registration through the existing wallet boundary or a curated route if justified.
- Persist public CA fields only: caHash, caAddress, baseAddress, chain addresses, storageRef.
- Keep recover/guardian mutation denied and absent from catalog.

### T004 - Add CA disabled/enabled/persistence/security coverage

- Cover default disabled behavior.
- Cover enabled deterministic provider behavior.
- Cover secret-bearing provider response failure and non-persistence.

## Validation

```bash
pnpm test -- tests/integration/wallet-balance.test.ts tests/security/wallet-response-redaction.test.ts
pnpm lint
pnpm build
```

## Definition of Done

- CA public profile path is implemented behind fail-closed config.
- Provider output is sanitized before response/persistence.
- Guardian/recover raw operations remain absent.


## Activity Log

- 2026-07-08T19:35:56Z – codex – shell_pid=84410 – Ready for review: lane-a commit 6643092 plus cleanup 8e5a425 add CA public metadata boundary, fail-closed CA policy, CA response sanitization, WalletService wiring, and integration/security coverage. Validation passed: pnpm test -- tests/integration/wallet-balance.test.ts tests/security/wallet-response-redaction.test.ts; pnpm test -- tests/ops/graceful-degradation.test.ts; pnpm lint; pnpm build; pnpm test:contract; pnpm test:security.
- 2026-07-08T19:37:45Z – reviewer – shell_pid=84410 – Started review via action command
- 2026-07-08T19:42:34Z – user – shell_pid=84410 – Moved to planned
- 2026-07-08T19:44:41Z – codex – shell_pid=84410 – Started implementation via action command
- 2026-07-08T19:49:54Z – codex – shell_pid=84410 – Ready for review after cycle-2 fix: lane-a commit 4624947 extends the shared secret detector to reject manager-key shaped CA provider fields and adds regression coverage where managerKey is the only forbidden field. Scope note: src/domain/secret-redaction.ts and tests/security/redaction.test.ts were touched because the reviewer-identified CA leak was in the shared containsSecretMaterial boundary used by PortkeyCaAdapter. Validation passed: pnpm test -- tests/security/redaction.test.ts tests/security/wallet-response-redaction.test.ts; pnpm test -- tests/integration/wallet-balance.test.ts tests/security/wallet-response-redaction.test.ts tests/security/redaction.test.ts; pnpm lint; pnpm test:security; pnpm build; pnpm test:contract. Reviewer probe now returns CA_PROVIDER_SECRET_EXPOSURE for managerKey-only CA provider payload. Diff-scoped eslint unavailable in this project; declared lint command pnpm lint passed.
- 2026-07-08T19:50:48Z – reviewer:default:reviewer-renata:reviewer – shell_pid=84410 – Started review via action command
- 2026-07-08T19:58:21Z – user – shell_pid=84410 – Review passed: cycle-2 manager-key detector fix verified; targeted tests, security gate, lint, and build passed.
