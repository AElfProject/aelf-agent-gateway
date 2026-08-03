---
affected_files: []
cycle_number: 4
mission_slug: 9-v0-2-0-production-closure-01KX5E57
reproduction_command:
reviewed_at: '2026-07-10T09:14:54Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP01
---

---
affected_files:
- src/adapters/provider-worker-contract.ts
- src/config/env.ts
- src/config/identity.ts
- src/config/provider-worker.ts
- src/config/write-mode.ts
- src/services/production-closure-types.ts
- tests/unit/production-runtime-config.test.ts
- tests/unit/provider-worker-contract.test.ts
cycle_number: 3
mission_slug: 9-v0-2-0-production-closure-01KX5E57
reproduction_command: pnpm exec vitest run tests/unit/production-runtime-config.test.ts tests/unit/provider-worker-contract.test.ts
reviewed_at: '2026-07-10T09:13:38Z'
reviewer_agent: codex:gpt-5:reviewer-renata:reviewer
verdict: rejected
wp_id: WP01
---

# WP01 Review Cycle 3 — Changes Requested

## Blocking findings

### Issue 1 — RPC/public validators remain production dead paths (Anti-pattern #1)

Cycle-2 correctly connects the three config loaders to the real startup path (`src/server.ts:4` / `src/app.ts:126` → `src/config/env.ts:26-28`), but the two contract modules are connected only through zero-input consistency assertions:

- `src/adapters/provider-worker-contract.ts:387-401` checks registry key count and that parser members are functions; it never parses a request or response.
- `src/services/production-closure-types.ts:86-99` compares constants with `Set` instances built from the same constants; it never validates a public DTO.

Targeted production-only call-site greps show no real `src/` consumer for `parseWorkerRequest`, `parseWorkerResponse`, the exported worker type guards, `parseWalletProvisionPublic`, `parseCaAuthSessionPublic`, `parseSendInProgressPublic`, or their type guards. The latter guards occur only at their declarations; the parsers are reached only by same-module guards and tests. Removing `src/config/env.ts:30-31` does not make the composition-seam test at `tests/unit/production-runtime-config.test.ts:34-55` fail.

This does not close the prior dead-code finding: startup self-checks are not the worker transport or public DTO production boundaries, and an unused exported interface/type-only reference is not a live caller.

**Required remediation**: connect `parseWorkerRequest`/`parseWorkerResponse` through the actual production worker codec/client/server boundary and connect the public DTO parsers through the actual production service/route mapping boundary. Add stable-entry-point tests proving malformed real boundary data reaches these parsers. If this crosses WP04/WP06/WP07 ownership, obtain an explicit coordinator scope/landing decision; a barrel import, type-only use, dummy fixture, or static registry assertion does not satisfy the live-caller gate. Remove or make non-public any redundant exported guards that intentionally have no production consumer.

### Issue 2 — Nested RPC data can still carry forbidden secret/additional fields (Anti-pattern #6)

The top-level method registry is now fail-closed, but two nested paths bypass the intended strict boundary:

1. `parsePrepareDispatchRequest` uses only `readRecord` for `immutablePayload` at `src/adapters/provider-worker-contract.ts:524`. It accepts an RPC request whose immutable payload contains `privateKey`.
2. CA authorization results validate `guardians` with the generic `parseSafeJsonArrayField` (`:184-197`, `:849-903`) rather than the exact guardian/verifier shape. A worker success response containing an extra guardian `password` field is accepted and returned.

A no-secret test probe against HEAD produced:

```text
{"immutablePayloadKeys":["privateKey"],"guardianKeys":["guardianRef","type","display","verifierOptions","password"]}
```

This contradicts the locked secret boundary in `spec.md:130` and the RPC rule in `contracts/production-closure-contract.md:183,210` that additional/secret data fail closed and never cross RPC. The strict public guardian parser at `src/services/production-closure-types.ts:247-275` would reject the extra field, but Issue 1 means it is not on a production path.

**Required remediation**: apply bounded recursive validation to `immutablePayload` so signer/secret-shaped fields and unsafe JSON cannot enter the worker protocol; validate CA guardians and verifier options with an exact nested schema (prefer one shared SSOT with the public DTO validator). Add negative tests through `parseWorkerRequest`/`parseWorkerResponse` for nested private-key/password/additional fields and prove removal mutations turn them red. Error text must not echo attacker-controlled secret values.

### Issue 3 — Required production/RPC guards and config closed sets are not mutation-protected

The cycle-2 counterexamples for version, request correlation, result-registry bypass, sensitive error messages, and top-level additional fields are effective. However, isolated HEAD-copy mutations found these required guards can be removed while the targeted tests remain green:

- Remove the production JWKS required check (`src/config/identity.ts:31`) or JWKS URL validation (`:40-42,126-139`) → config tests remain **12/12 PASS**. The current incomplete-metadata case (`tests/unit/production-runtime-config.test.ts:80-89`) supplies a valid JWKS and checks only issuer/audience/scope.
- Bypass declarative field parsers while retaining exact-field checks (`src/adapters/provider-worker-contract.ts:658-679`) → worker contract tests remain **50/50 PASS**. Non-dispatch IDs, enums, booleans, timestamps, and numeric bounds can therefore lose validation undetected.
- Remove protocol-version validation (`:925-929`), traceId validation (`:420`), or `PrepareDispatchRequest.dispatchRef` validation (`:517`) → worker contract tests remain **50/50 PASS**.

This fails the explicit reviewer gate in `WP01-runtime-contracts-dependencies.md:105-109` requiring tests to turn red when production guards are removed.

The contract/data-model also pins three configuration closed sets — identity `jwt | trusted_headers`, worker `disabled | managed | external`, and write `enabled | disabled` (`data-model.md:287-315`) — but the runtime has no exported `as const` SSOT arrays and tests have no byte-for-byte mirrors. `external` has no positive test. This fails the contract round-trip closed-set gate.

**Required remediation**: add table-driven missing/blank/invalid tests for every production JWT field and malformed JWKS URL; cover production `managed` and `external` worker requirements; add wrong-version, malformed traceId/dispatch identifiers, and representative invalid field-semantic cases for every unique parser category. Derive each config mode type/validator from a single `as const` value array and assert the complete arrays exactly in tests, including `external`.

## Anti-pattern verdict

| # | Check | Verdict | Evidence |
|---|---|---|---|
| 1 | Dead code | **FAIL** | Real startup calls config loaders, but worker/public boundary parsers and exported type guards still have no live production consumer; static assertions do not exercise them. |
| 2 | Synthetic-fixture test | **PASS** | Tests invoke production loaders/parsers, and FR-001 uses a real `buildApp` health/OpenAPI path; deleting implementation would fail collection or assertions. |
| 3 | Silent empty return | **PASS** | `identity.ts:116,120` records validation errors before returning `undefined`; type-guard catches intentionally return `false`; no silent `null/[]/{}` or `pass`. |
| 4 | FR coverage | **PASS** | `production-runtime-config.test.ts:57-78` reads actual `package.json` and asserts live health/OpenAPI version consistency at `0.2.0`; WP09 owns final README/release evidence. |
| 5 | Frozen surface | **N/A** | No artifact marks a concrete file frozen/untouchable; routes/catalog/contracts are unchanged and the authorized version surfaces are in scope. |
| 6 | Locked decision | **FAIL** | Nested `immutablePayload.privateKey` and CA guardian `password` cross the parser despite the strict additional-field/secret RPC rules. |
| 7 | Shared-file ownership | **PASS** | `src/config/env.ts` is also WP07-owned, but status event 17 explicitly records coordinator authorization for runtime composition/version files; `openapi.ts`/`common.ts` are not assigned to another lane. |
| 8 | Production fragility | **PASS** | New throws are deterministic startup/boundary fail-loud validation with spec rationale; no request-handler/worker/CLI bare rethrow on a transient race. |

## Validation evidence

- Prompt command `pnpm test -- tests/unit/production-runtime-config.test.ts tests/unit/provider-worker-contract.test.ts` — PASS, 46 files / 278 tests passed / 1 skipped.
- True targeted command — PASS, 2 files / 62 tests.
- `pnpm lint` — PASS.
- `pnpm build` — PASS.
- `pnpm test:security` — PASS, secret scan plus 7 security files and targeted health checks.
- `pnpm test:coverage` — executable and PASS; current global report is 83.34% lines / 72.05% branches (mission thresholds are owned by later release-gate work).
- `pnpm install --frozen-lockfile --offline` — PASS with pnpm 11.7.0.
- `pnpm audit --audit-level high --prod` — PASS at the configured threshold; one low finding only.
- `git diff --check <base>..HEAD` — PASS.

Green automation does not override Anti-pattern #1/#6 or the explicit guard-mutation review gate.

## Downstream impact

WP02, WP04, and WP05 depend on WP01. After the next WP01 implementation commit, those lanes must rebase onto the corrected WP01 baseline before continuing implementation or review.
