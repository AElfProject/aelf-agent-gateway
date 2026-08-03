---
work_package_id: WP01
title: Active Wallet and Token List
agent: codex
dependencies: []
requirement_refs:
- FR-001
- FR-002
tracker_refs: []
planning_base_branch: feat/5-production-persistence-operator-readiness
merge_target_branch: feat/5-production-persistence-operator-readiness
branch_strategy: Planning artifacts for this mission were generated on feat/5-production-persistence-operator-readiness. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into feat/5-production-persistence-operator-readiness unless the human explicitly redirects the landing branch.
subtasks:
- T001
- T002
- T003
- T004
history: []
authoritative_surface: src/services/wallet-service.ts
create_intent:
- src/routes/wallets.ts
- src/services/wallet-service.ts
- src/routes/portfolio.ts
- src/services/portfolio-service.ts
- tests/integration/wallet-balance.test.ts
- tests/integration/portfolio-readonly.test.ts
execution_mode: code_change
owned_files:
- src/routes/wallets.ts
- src/schemas/wallet.ts
- src/services/wallet-service.ts
- src/routes/portfolio.ts
- src/schemas/portfolio.ts
- src/services/portfolio-service.ts
- tests/integration/wallet-balance.test.ts
- tests/integration/portfolio-readonly.test.ts
- tests/integration/repositories.test.ts
tags: []
---

## Objective

Expose safe active wallet switching and explicit token-list read-only visibility while preserving owner isolation and no-signer side effects.

## Subtasks

### T001 - Active wallet route/service

- Add a curated `setAelfActiveWallet` operation.
- Validate wallet ownership through NyxID identity.
- Return public wallet metadata only.

### T002 - Active wallet isolation and audit

- Ensure exactly one active wallet per owner after switch.
- Do not reveal another owner’s wallet existence.
- Record MEDIUM-risk audit metadata.

### T003 - Token list route/service

- Add a curated `getAelfTokenList` operation.
- Reuse or extract token normalization from portfolio read-only behavior.
- Support owned wallet and/or safe address query shape as planned.

### T004 - Token list tests

- Cover provider unavailable and unsafe provider payloads.
- Assert no tx intent, approval, signer or broadcast side effects.

## Validation

```bash
pnpm test -- tests/integration/wallet-balance.test.ts tests/integration/portfolio-readonly.test.ts tests/integration/repositories.test.ts
pnpm lint
pnpm build
```

## Definition of Done

- Active wallet switching is owner-scoped.
- Token list is read-only and public-only.
- No secret-bearing field appears in wallet/token responses.

## Activity Log

- 2026-07-09T09:41:44Z – user – Ready for review
- 2026-07-09T10:27:25Z – user – Review passed. Anti-pattern checklist: dead code PASS, synthetic-fixture tests PASS, silent empty return PASS, FR coverage PASS, frozen surface PASS, locked decision PASS, shared-file ownership PASS, production fragility PASS. Validation passed: pnpm test -- tests/integration/wallet-balance.test.ts tests/integration/portfolio-readonly.test.ts tests/integration/repositories.test.ts; pnpm lint; pnpm build.
