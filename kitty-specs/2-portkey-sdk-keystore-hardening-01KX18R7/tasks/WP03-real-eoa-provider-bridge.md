---
work_package_id: WP03
title: Real Portkey EOA Provider Bridge
dependencies:
- WP01
- WP02
requirement_refs:
- FR-003
- FR-005
- FR-006
- NFR-003
- NFR-004
- NFR-007
tracker_refs: []
planning_base_branch: feat/2-portkey-sdk-keystore-hardening
merge_target_branch: feat/2-portkey-sdk-keystore-hardening
branch_strategy: Planning artifacts for this mission were generated on feat/2-portkey-sdk-keystore-hardening. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into feat/2-portkey-sdk-keystore-hardening unless the human explicitly redirects the landing branch.
subtasks:
- T009
- T010
- T011
- T012
agent: "codex:gpt-5:reviewer-renata:reviewer"
shell_pid: "84410"
history:
- at: '2026-07-09T00:33:16+08:00'
  event: created
agent_profile: node-norris
authoritative_surface: src/adapters/
create_intent:
- src/adapters/portkey-eoa-runtime-provider.ts
- tests/unit/portkey-eoa-runtime-provider.test.ts
execution_mode: code_change
owned_files:
- src/adapters/portkey-eoa-runtime-provider.ts
- tests/unit/portkey-eoa-runtime-provider.test.ts
- tests/integration/wallet-balance.test.ts
role: implementer
tags: []
---

## ⚡ Do This First: Load Agent Profile

Load the assigned profile before reading or editing files:

```bash
/ad-hoc-profile-load node-norris
```

Then read `research.md`, `data-model.md`, `contracts/eoa-runtime-contract.md`, and WP01/WP02 outputs.

## Objective

Create the real EOA provider bridge behind Gateway-owned interfaces for wallet creation, balance read, fee estimation, and transfer signing.

## Context

The official EOA package may expose TypeScript/Bun-oriented entrypoints. This WP must prove whether direct SDK import works in this NodeNext service. If not, isolate it behind a safe CLI/process bridge without leaking package details into services.

## Subtasks

### T009 — Prove selected EOA package runtime compatibility or isolate it behind a safe bridge

- Try a minimal direct SDK import in a test or spike file owned by this WP.
- Verify `pnpm build` and runtime tests can execute without Bun-only assumptions.
- If direct import fails, implement a bridge wrapper that can be tested with a fake process runner.
- Record any fallback rationale in comments or docs close to the provider.

Validation:

- Unit test proves chosen bridge path can be constructed and called with fake provider output.

### T010 — Implement real EOA runtime provider for wallet creation and balance reads

- Implement `PortkeyEoaProvider` using the chosen provider bridge.
- Return only the raw shape expected by `PortkeyEoaAdapter`; let WP02 sanitizer produce public metadata.
- Support balance reads using public address, chainId, and symbol.

Validation:

- Unit tests cover wallet create and balance read happy paths with fake package/process responses.
- Integration wallet/balance test can inject or enable provider bridge without real secrets.

### T011 — Implement fee-estimate and signer interfaces behind the same provider boundary

- Implement `TransferFeeEstimator` and `AelfTransferSigner` on the provider bridge or a sibling class.
- Signer input must use `storageRef` and local config, never request body secrets.
- Normalize txId/status shape for `TransferService`.

Validation:

- Unit tests cover valid txId, invalid txId, provider unavailable, and provider error mapping.

### T012 — Map provider failures to Gateway errors without leaking provider internals

- Translate external failures into typed adapter errors with retriable flags.
- Do not include raw command output, raw provider JSON, wallet path, password source, or stack traces in public error messages.
- Preserve enough internal context for debugging via safe status/error code.

Validation commands:

```bash
pnpm test -- tests/unit/portkey-eoa-runtime-provider.test.ts tests/integration/wallet-balance.test.ts
pnpm build
pnpm lint
```

## Branch Strategy

WP03 depends on WP01 and WP02. It owns the provider bridge file and should avoid editing app composition; WP04 wires it into runtime construction.

## Definition of Done

- Real provider bridge exists and is tested with fake external responses.
- Direct import vs process bridge decision is documented in code/research-adjacent notes.
- No business service imports Portkey package internals directly.

## Activity Log

- 2026-07-08T17:09:06Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Assigned agent via action command
- 2026-07-08T17:21:39Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Ready for review: implemented PortkeyEoaRuntimeProvider JSON process bridge after direct SDK import failed with ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING and CLI required bun; covered wallet create, balance, fee estimate, signer normalization, secret rejection, password-source fail-closed, live wallet/balance injection. Validation exit 0: pnpm test -- tests/unit/portkey-eoa-runtime-provider.test.ts tests/integration/wallet-balance.test.ts; pnpm build; pnpm lint; pnpm test; pnpm test:contract; pnpm test:security; pnpm audit --audit-level high (1 low vulnerability only).
- 2026-07-08T17:22:39Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=84410 – Started review via action command
- 2026-07-08T17:24:47Z – user – shell_pid=84410 – Review passed: WP03 commit 9bb2dc2 stays within owned files, implements JSON process bridge for Portkey EOA after actual package import failed with ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING and CLI required bun, covers wallet create/balance/fee/signer paths with fake bridge responses, maps provider failures to safe typed errors, keeps password only in child env/request-free payloads, and does not import Portkey internals from business services. Contract check: eoa-runtime wallet public metadata, signer prepareId contract, secret exclusions, invalid txId/provider failure mapping covered. Anti-pattern checklist: dead-code scoped N/A because WP03 explicitly avoids app composition and WP04 wires runtime; integration proves bridge through buildApp HTTP path; synthetic fixtures PASS; silent empty return PASS; FR coverage PASS; frozen surface PASS; locked decisions PASS; shared-file ownership PASS; production fragility PASS. Validation exit 0: pnpm test -- tests/unit/portkey-eoa-runtime-provider.test.ts tests/integration/wallet-balance.test.ts; pnpm build; pnpm lint.
