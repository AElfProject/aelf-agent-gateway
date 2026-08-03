---
work_package_id: WP04
title: Gateway Wiring and Transfer Signer Gate
dependencies:
- WP03
requirement_refs:
- C-004
- FR-006
- FR-007
- FR-008
- FR-012
- NFR-002
- NFR-004
tracker_refs: []
planning_base_branch: feat/2-portkey-sdk-keystore-hardening
merge_target_branch: feat/2-portkey-sdk-keystore-hardening
branch_strategy: Planning artifacts for this mission were generated on feat/2-portkey-sdk-keystore-hardening. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into feat/2-portkey-sdk-keystore-hardening unless the human explicitly redirects the landing branch.
subtasks:
- T013
- T014
- T015
- T016
agent: "codex:gpt-5:reviewer-renata:reviewer"
shell_pid: "84410"
history:
- at: '2026-07-09T00:33:16+08:00'
  event: created
agent_profile: node-norris
authoritative_surface: src/app.ts
create_intent: []
execution_mode: code_change
owned_files:
- src/app.ts
- src/services/transfer-service.ts
- tests/integration/transfer-prepare-send.test.ts
- tests/contract/openapi.test.ts
role: implementer
tags: []
---

## ⚡ Do This First: Load Agent Profile

Load the assigned profile before reading or editing files:

```bash
/ad-hoc-profile-load node-norris
```

Then read `contracts/eoa-runtime-contract.md`, WP03 output, and existing transfer integration tests.

## Objective

Wire real EOA provider mode into the Gateway composition root while preserving the existing transfer approval gate, idempotency, and OpenAPI operation surface.

## Context

This WP must not add raw transfer endpoints or expose Portkey native tools. The agent-facing `sendAelfTransfer` body remains `{ prepareId }` only.

## Subtasks

### T013 — Wire real provider mode into app construction without changing agent-facing tools

- Build the real provider only when config says real mode is enabled.
- Use existing dependency injection options for tests.
- Keep mock/test construction deterministic.
- Avoid importing provider internals outside the composition boundary.

Validation:

- App integration tests can build in mock mode and real-config validation mode.

### T014 — Preserve transfer signer gate for pending, denied, expired, wrong-owner, and payload-mismatch states

- Ensure signer construction does not let external provider calls run before approval checks.
- Add or strengthen tests that fail if signer is called for forbidden states.
- Keep errors stable and traceable.

Validation:

- Transfer tests assert signer call count is zero for each forbidden state.

### T015 — Preserve duplicate-send idempotency with real signer wiring

- Ensure previously sent intents with txId return prior result.
- Ensure duplicate send does not call provider signer/broadcast again.
- Preserve behavior for ambiguous signer failure with no txId.

Validation:

- Integration tests prove signer call count remains one across duplicate send.

### T016 — Add integration and contract tests proving the tool surface is unchanged

- Contract tests must assert forbidden operationIds are still absent.
- No OpenAPI request schema may accept privateKey, mnemonic, walletPassword, rawKeystore, or arbitrary signer params.
- Existing allowed operationIds remain stable.

Validation commands:

```bash
pnpm test -- tests/integration/transfer-prepare-send.test.ts tests/contract/openapi.test.ts
pnpm test:contract
pnpm lint
```

## Branch Strategy

WP04 depends on WP03. It owns app composition and transfer-service changes only; docs and final audit belong to WP05.

## Definition of Done

- Real provider mode is wired behind config.
- All signer gate and idempotency tests pass.
- OpenAPI operation set remains safe and unchanged.

## Activity Log

- 2026-07-08T17:25:45Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Assigned agent via action command
- 2026-07-08T17:30:30Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Ready for review: wired EOA real-mode composition in buildApp/server, constructs PortkeyEoaRuntimeProvider only for real mode, reuses it as wallet/balance provider plus fee estimator and signer when explicit test seams are absent, preserved send body as prepareId-only, added real-mode fake bridge integration, wrong-owner send gate, signer failure no-SENT persistence, and OpenAPI forbidden operation/schema assertions. Validation exit 0: pnpm test -- tests/integration/transfer-prepare-send.test.ts tests/contract/openapi.test.ts; pnpm build; pnpm test:contract; pnpm lint; pnpm test; pnpm test:security; pnpm audit --audit-level high (1 low vulnerability only).
- 2026-07-08T17:31:00Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=84410 – Started review via action command
