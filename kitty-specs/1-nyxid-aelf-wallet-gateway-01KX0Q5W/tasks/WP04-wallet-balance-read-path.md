---
work_package_id: WP04
title: EOA Wallet and Balance Read Path
dependencies:
- WP02
- WP03
requirement_refs:
- FR-003
- FR-004
- FR-005
tracker_refs: []
planning_base_branch: feat/1-nyxid-aelf-wallet-gateway
merge_target_branch: feat/1-nyxid-aelf-wallet-gateway
branch_strategy: Planning artifacts for this mission were generated on feat/1-nyxid-aelf-wallet-gateway. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into feat/1-nyxid-aelf-wallet-gateway unless the human explicitly redirects the landing branch.
subtasks:
- T016
- T017
- T018
- T019
- T020
- T021
agent: "codex:gpt-5:reviewer-renata:reviewer"
shell_pid: "84410"
history:
- at: '2026-07-08T11:27:14Z'
  event: created
agent_profile: node-norris
authoritative_surface: src/services/
create_intent:
- src/domain/amount.ts
- src/domain/address.ts
- src/adapters/portkey-eoa-adapter.ts
- src/services/wallet-service.ts
- src/services/balance-service.ts
- src/routes/wallets.ts
- src/routes/balances.ts
- src/schemas/wallet.ts
- src/schemas/balance.ts
- tests/unit/amount.test.ts
- tests/unit/address.test.ts
- tests/integration/wallet-balance.test.ts
- tests/security/wallet-response-redaction.test.ts
execution_mode: code_change
owned_files:
- src/domain/amount.ts
- src/domain/address.ts
- src/adapters/portkey-eoa-adapter.ts
- src/services/wallet-service.ts
- src/services/balance-service.ts
- src/routes/wallets.ts
- src/routes/balances.ts
- src/schemas/wallet.ts
- src/schemas/balance.ts
- tests/unit/amount.test.ts
- tests/unit/address.test.ts
- tests/integration/wallet-balance.test.ts
- tests/security/wallet-response-redaction.test.ts
role: implementer
tags: []
---

## ⚡ Do This First: Load Agent Profile

Load the assigned profile before reading or editing files:

```bash
/ad-hoc-profile-load node-norris
```

Then read `spec.md`, `data-model.md`, and WP02/WP03 outputs.

## Objective

Implement EOA wallet create/list/get and balance query without exposing secrets or using floating point amount math.

## Context

Portkey EOA capabilities are useful but must be filtered. Treat adapter output as untrusted and whitelist fields. Amount and address helpers are pure domain code reused by transfers.

## Subtasks

### T016 — Decimal-safe amount conversion

- Implement `toRawAmount` and `fromRawAmount`.
- Use Decimal.js or exact decimal parsing; never JS float.
- Test valid values, too-precise values, zero, negative, large values, and ELF 8-decimal conversion.

### T017 — aelf address validation

- Validate base and chain-suffixed addresses.
- Support AELF and tDVV suffixes.
- Return typed errors for invalid chain suffix and malformed address.

### T018 — Portkey EOA adapter

- Wrap `@portkey/eoa-agent-skills` or a provider seam behind `PortkeyEoaAdapter`.
- Whitelist public wallet fields only.
- In tests, mock provider responses containing secret fields and prove they are dropped.

### T019 — Wallet service/routes

- Implement `createAelfWallet`, `listAelfWallets`, `getAelfWallet`.
- Use Nyx identity context for owner.
- Persist public metadata and `storage_ref`, never raw secrets.

### T020 — Balance service/route

- Implement `getAelfBalance` by walletId or address.
- Return human amount, raw amount, decimals, chainId, address, symbol.
- Handle provider unavailable and unsupported symbol errors.

### T021 — Integration and leakage tests

- Cover create/list/get/balance happy paths with mocked adapter.
- Scan response fixtures for privateKey/mnemonic/password/raw keystore.

## Branch Strategy

Planning/base branch and merge target are both `feat/1-nyxid-aelf-wallet-gateway`. WP04 depends on identity/audit and persistence.

## Definition of Done

- Wallet responses contain `secretExported:false` and no secret fields.
- Balance conversion is exact.
- Owner isolation is preserved.

## Activity Log

- 2026-07-08T13:00:16Z – user – shell_pid=84410 – Moved to planned
- 2026-07-08T13:00:25Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Started implementation via action command
- 2026-07-08T13:16:48Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Ready for review: forced due Spec Kitty transition guard reading planned while status board shows WP04 in Doing. Implementation commit 29e3a65 adds exact BigInt amount conversion, typed aelf address validation, Portkey EOA provider seam with public-field whitelist, Nyx owner-scoped wallet create/list/get, ELF balance query by walletId/address, live route/OpenAPI registration, and response secret redaction tests. Validations passed: pnpm test; pnpm build; pnpm lint; pnpm test:security; pnpm test:contract; diff-scoped ruff check exit 0 (no Python files).
- 2026-07-08T13:21:52Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Ready for review: clean lane-d rebuilt onto latest target with WP01/WP02/WP03 dependencies and WP04 wallet/balance implementation. Validation passed: pnpm test; pnpm build; pnpm lint; pnpm test:security; pnpm test:contract.
- 2026-07-08T13:22:53Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=84410 – Started review via action command
- 2026-07-08T13:28:11Z – user – shell_pid=84410 – Moved to planned
- 2026-07-08T13:30:12Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Started implementation via action command
- 2026-07-08T13:31:59Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Ready for review: lane-d rebased onto latest feat target; hygiene checks pass (target ancestor, no kitty-specs diff). Shared-file coordination: WP04 intentionally touches src/app.ts and src/plugins/openapi.ts only to register wallet/balance routes and schemas as live API surfaces, extending WP01 gateway registration without changing existing health/chains/admin behavior. Validation preserved: pnpm test; pnpm build; pnpm lint; pnpm test:security; pnpm test:contract.
- 2026-07-08T13:32:14Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=84410 – Started review via action command
- 2026-07-08T13:37:00Z – user – shell_pid=84410 – Moved to planned
- 2026-07-08T13:40:23Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – WP04 resubmitted after hygiene-only rebase. No production code changes since the last review; prior reviewer verified functional surface, OpenAPI, amount exactness, owner isolation, redaction, and coordination note. Fresh validation from lane-d passed: pnpm test, pnpm build, pnpm lint, pnpm test:security, pnpm test:contract. Hygiene passed before resubmission: target ancestor exit 0 and no kitty-specs diff.
- 2026-07-08T13:40:34Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=84410 – Started review via action command
- 2026-07-08T13:48:47Z – user – shell_pid=84410 – Review passed: overriding prior hygiene-only review-cycle-5 after rebase to latest target. Target ancestor clean, no kitty-specs diff, coordination note present, pnpm test/build/lint/security/contract passed.
