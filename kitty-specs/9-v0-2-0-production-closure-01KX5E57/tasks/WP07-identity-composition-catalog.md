---
work_package_id: WP07
title: Verified Identity Runtime Composition and Exact Catalog
dependencies:
- WP03
- WP04
- WP05
- WP06
requirement_refs:
- FR-002
- FR-003
- FR-020
- FR-021
- FR-022
- FR-023
tracker_refs: []
planning_base_branch: codex/9-v0-2-0-production-closure
merge_target_branch: codex/9-v0-2-0-production-closure
branch_strategy: Planning artifacts for this mission were generated on codex/9-v0-2-0-production-closure. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/9-v0-2-0-production-closure unless the human explicitly redirects the landing branch.
subtasks:
- T030
- T031
- T032
- T033
- T034
- T035
agent: "codex"
shell_pid: "51568"
history: []
agent_profile: implementer-ivan
authoritative_surface: src/app.ts
create_intent:
- tests/security/nyxid-jwt-boundary.test.ts
- tests/integration/runtime-composition.test.ts
execution_mode: code_change
owned_files:
- src/app.ts
- src/server.ts
- src/config/env.ts
- src/config/policy.ts
- src/plugins/auth.ts
- src/services/nyx-identity-service.ts
- src/services/operator-readiness-service.ts
- src/routes/admin.ts
- src/routes/chains.ts
- src/routes/health.ts
- src/schemas/transfer.ts
- src/schemas/contract-write.ts
- src/schemas/ca-operations.ts
- src/domain/nyxid-catalog-contract.ts
- scripts/verify-nyxid-catalog.ts
- tests/security/nyxid-jwt-boundary.test.ts
- tests/security/production-readiness-boundary.test.ts
- tests/contract/openapi.test.ts
- tests/contract/nyxid-catalog.test.ts
- tests/integration/runtime-composition.test.ts
role: implementer
tags:
- identity
- integration
- catalog
- readiness
assignee: "codex"
---

## ⚡ Do This First: Load Agent Profile

Load `implementer-ivan` via `/ad-hoc-profile-load` before reading implementation. This WP is the composition point; read every dependency's approved public interface before editing shared runtime files.

## Objective

Wire the complete 0.2 runtime, derive production identity cryptographically, enforce emergency write-disable/capability readiness and freeze the exact 38-operation agent surface.

## Context

Earlier WPs deliver isolated components without competing for `app.ts`. This WP is the only owner of application/server composition and must add real production call sites for every new module. No provider may remain test-injection-only when configured.

## Subtasks

### T030 - NyxID JWT verification

- Verify identity/delegation tokens with `jose`, configured RS256 JWKS, issuer, audience, expiry/not-before and scope.
- Require same subject and delegated marker; derive owner from identity `sub` only.
- Cache JWKS through library-supported bounded behavior; map failures without token echo.
- Retain bearer as defense-in-depth.

### T031 - Admin/dev identity policy

- Admin checks verified subject allowlist only; roles/scopes headers cannot authorize.
- Trusted-header mode is accepted only non-production on loopback.
- Existing tests can use explicit trusted development config; production startup fails otherwise.
- Local approval/admin routes keep an authenticated NyxID path.

### T032 - Runtime composition

- Construct/start worker client/supervisor when configured.
- Wire EOA/CA adapters, wallet provisioning/auth, wallet-type signer, dual-chain node, AelfScan, portfolio and contract providers.
- Register five new routes and make every component reachable from production app.
- Dispose worker/client/circuit resources in onClose hooks.

### T033 - Write mode/readiness

- Enforce one central mutation guard for wallet provision/auth challenges/proofs, prepare, approval decision and send.
- Keep health/OpenAPI/read-only/admin diagnostics/reconciliation available while disabled.
- Expand readiness by storage, worker, EOA, CA, each chain node, AelfScan, JWT/JWKS, dispatch and audit/approval.
- Enabled missing capability is not ready; no secrets/paths in response.

### T034 - Exact catalog/OpenAPI

- Require all 38 IDs and reject any unknown/duplicate/forbidden ID.
- Add five curated operations and keep all send bodies prepareId-only.
- Require prepare and wallet idempotency fields as specified.
- Correct `/chains` and protected-route security declarations.

### T035 - Security/contract/composition tests

- Invalid signature/issuer/audience/expiry/not-before/scope/subject mismatch matrix.
- Valid bearer plus spoofed user/admin headers cannot bypass identity.
- Production app with configured fakes reaches every concrete composition path; missing provider readiness is exact.
- Catalog mutation test injects unknown operation and fails.

## Validation

```bash
pnpm test -- tests/security/nyxid-jwt-boundary.test.ts tests/security/production-readiness-boundary.test.ts tests/contract/openapi.test.ts tests/contract/nyxid-catalog.test.ts tests/integration/runtime-composition.test.ts
pnpm test:contract
pnpm test:security
pnpm exec tsx scripts/verify-nyxid-catalog.ts
pnpm lint
pnpm build
```

## Definition of Done

- Production owner/admin decisions cannot be forged with headers.
- Every configured provider and new route has a production caller.
- Write-disable blocks all mutation and not reconciliation/diagnostics.
- Runtime OpenAPI catalog is exactly 38 and unknown IDs fail closed.

## Risks and Reviewer Focus

- Verify JWT decode is never accepted without signature verification.
- Search production code for authorization use of roles/scopes headers.
- Check all new modules have live production call sites and close hooks.

## Implementation Command

```bash
spec-kitty agent action implement WP07 --agent codex --mission 01KX5E5700XAN7XHTNVJCR8H8P
```

## Activity Log
- 2026-07-11T22:12:05Z – codex – shell_pid=51568 – Dependency workspace repaired by merging approved lanes c, d, e, and f; lint passes
- 2026-07-11T22:33:00Z – codex – shell_pid=51568 – Implementation 410536b: RS256/JWKS identity and delegation verification, verified-subject admin allowlist, central write-disable, production provider composition, exact 38 catalog, and sanitized capability readiness. Gates: build + worker build, lint, 479 passed/3 skipped full suite, contract 21/21, security 34/34, secret scan zero, catalog 38/38. Ruff diff-scoped check: 0 Python files, exit 0. Shared dependency app.ts integrations are intentional carry-forward from approved WP04-WP06.
- 2026-07-11T22:33:36Z – codex – shell_pid=51568 – Started review via action command
- 2026-07-11T22:37:19Z – codex – shell_pid=51568 – Moved to planned
- 2026-07-11T22:37:47Z – codex – shell_pid=51568 – Started implementation via action command
- 2026-07-11T22:40:22Z – codex – shell_pid=51568 – Cycle 2 fix 24c0ce2 forbids custom identity-service injection in production before repository/route composition; complete and incomplete JWT config bypass tests now fail closed. Gates: build + worker build, lint, full 481 passed/3 skipped, contract 21/21, security 34/34, secret scan zero, catalog 38/38. Ruff diff-scoped check: 0 Python files, exit 0.
- 2026-07-11T22:40:41Z – codex – shell_pid=51568 – Started review via action command
- 2026-07-11T22:41:24Z – codex – shell_pid=51568 – Review cycle 2 passed: P0 production identity injection bypass is closed by 24c0ce2. Complete/incomplete JWT configurations cannot be paired with injected trusted-header services; adversarial reproduction now fails at startup. Gates: build/worker build, lint, full 481 passed/3 skipped, contract 21/21, security 34/34, secret scan zero, catalog 38/38. Anti-patterns: dead code PASS, synthetic fixtures PASS, silent empty return PASS, FR coverage PASS, frozen surface PASS, locked decisions PASS, shared ownership PASS, production fragility PASS.
