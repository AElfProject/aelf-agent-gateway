---
work_package_id: WP04
title: Portfolio Read-Only Surface
dependencies: []
requirement_refs:
- FR-007
- FR-011
tracker_refs: []
planning_base_branch: feat/5-production-persistence-operator-readiness
merge_target_branch: feat/5-production-persistence-operator-readiness
branch_strategy: Planning artifacts for this mission were generated on feat/5-production-persistence-operator-readiness. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into feat/5-production-persistence-operator-readiness unless the human explicitly redirects the landing branch.
base_branch: kitty/mission-5-production-persistence-operator-readiness-01KX1S4P
base_commit: 6597107dd61d714474f0f6f13d166d92e0170439
created_at: '2026-07-08T23:36:30.959071+00:00'
subtasks:
- T014
- T015
- T016
- T017
shell_pid: "84410"
history: []
authoritative_surface: src/services/portfolio-service.ts
create_intent:
- src/adapters/portfolio-adapter.ts
- src/services/portfolio-service.ts
- src/routes/portfolio.ts
- src/schemas/portfolio.ts
- tests/integration/portfolio-readonly.test.ts
execution_mode: code_change
owned_files:
- src/adapters/portfolio-adapter.ts
- src/services/portfolio-service.ts
- src/routes/portfolio.ts
- src/schemas/portfolio.ts
- src/domain/nyxid-catalog-contract.ts
- tests/integration/portfolio-readonly.test.ts
- tests/contract/nyxid-catalog.test.ts
tags: []
agent: "codex:gpt-5:reviewer-renata:reviewer"
---

## Do This First: Load Agent Profile

```bash
/ad-hoc-profile-load node-norris
```

Read mission spec, plan, data model, and production readiness contract.

## Objective

Add safe read-only portfolio visibility for wallet token/NFT holdings without signer, approval, tx intent, swap, bridge, transfer, or contract write behavior.

## Subtasks

### T014 - Portfolio provider/service/route

- Add read-only provider seam.
- Add service, schema, and route for owned wallets.

### T015 - Normalization and unsafe payload rejection

- Normalize token and NFT holdings.
- Reject provider payloads containing secret-shaped fields or raw transaction internals.

### T016 - Catalog contract

- Add `getAelfPortfolio` only if safe.
- Keep admin/raw portfolio/write/swap/bridge operationIds forbidden.

### T017 - Integration tests

- Cover wallet ownership, provider unavailable, unsafe response, and no tx intent/approval/signer calls.

## Validation

```bash
pnpm test -- tests/integration/portfolio-readonly.test.ts tests/contract/nyxid-catalog.test.ts
pnpm test:security
pnpm lint
pnpm build
```

## Definition of Done

- Portfolio is read-only and catalog-safe.
- Unsafe provider output fails closed.
- No write-side side effects occur.

## Activity Log

- 2026-07-08T23:37:15Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Assigned agent via action command
- 2026-07-09T03:38:51Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Ready for review. Implementation commit 2a559cd. Validations: pnpm test -- tests/integration/portfolio-readonly.test.ts tests/contract/nyxid-catalog.test.ts; pnpm test:security; pnpm lint; pnpm build; pnpm test; pnpm test:contract; pnpm exec tsx scripts/verify-nyxid-catalog.ts; diff-scoped pnpm lint exit 0. Scope note: touched src/app.ts to register the live portfolio route/service from app bootstrap; provider remains read-only and unavailable by default unless injected/configured.
- 2026-07-09T03:39:35Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=84410 – Started review via action command
- 2026-07-09T03:40:57Z – user – shell_pid=84410 – Review passed: WP04 adds a live read-only portfolio route/provider/service, enforces wallet ownership, normalizes token/NFT holdings, fails closed on unsafe provider payloads, and updates the catalog contract with only getAelfPortfolio while forbidding raw/write/swap/bridge ids. Validation passed: pnpm test -- tests/integration/portfolio-readonly.test.ts tests/contract/nyxid-catalog.test.ts, pnpm test:security, pnpm lint, pnpm build, pnpm test, pnpm test:contract, pnpm exec tsx scripts/verify-nyxid-catalog.ts. Anti-pattern checklist PASS: dead code, synthetic-fixture, silent empty return, FR coverage, frozen surface, locked decision, shared-file ownership documented for src/app.ts, production fragility.
