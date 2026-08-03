---
affected_files: []
cycle_number: 2
mission_slug: 10-v0-3-0-agent-defi-dao-nft-01KZ3H1H
reproduction_command:
reviewed_at: '2026-08-03T21:14:30Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP08
---

# WP08 Review Cycle 2

Verdict: **CHANGES REQUESTED**. The mandatory release gate does not pass with the operator-supplied PostgreSQL environment, the recorded 18/18 `PASS` is therefore not reproducible, and the new evidence contract test tracks local identity/DSN components that the WP explicitly promises to omit.

## 1. BLOCKER — The recorded complete release `PASS` is contradicted by the reviewed code

- `docs/v0.3.0-agent-capabilities-live-evidence.md:22-23` records the PostgreSQL sub-gate and complete 18-gate release as `PASS` on revision `83a9ce83b814380773d5ee35c9a5bbee470f6ba4`, with both connection environment values injected shell-only.
- Independent reproduction used the exact operator-supplied shell-only environment and ran `pnpm verify:release`. The command stopped at gate 7/18 (`full-test`): 99 test files passed and 1 failed; 947 tests passed, 1 failed, and 1 skipped. The primary failure was `Invalid Postgres storage configuration: GATEWAY_POSTGRES_CONNECTION_STRING must be a valid URL` in `tests/integration/repository-contract.test.ts:417-436` through `src/db/client.ts:310-355,422-435`. Cleanup then also dereferenced an uninitialized `bundle`.
- The supplied Unix-socket DSN is accepted by the PostgreSQL client: the independently rerun mandatory `pnpm test:postgres` sub-gate passed 2 files / 5 tests. The incompatibility is specifically the Gateway connection-string validator's `new URL(...)` path and hostname requirement used by the full-suite live repository contract.
- `git diff 83a9ce83b814380773d5ee35c9a5bbee470f6ba4..HEAD` is empty for `src/db/client.ts`, `tests/integration/repository-contract.test.ts`, and `scripts/release-gate.ts`. Therefore the evidence claim cannot be explained by a later relevant code change.
- `scripts/release-gate.ts:12-30` makes all 18 gates mandatory and fail-fast. A direct PostgreSQL sub-gate `PASS` cannot substitute for a failed complete release.

Acceptance for the next cycle:

1. Make the complete `pnpm verify:release` pass with the exact operator-provided shell-only environment, without skipping the live repository contract, weakening DSN validation, or bypassing any release gate. Coordinate any out-of-lane DB/test fix explicitly.
2. Make the failed setup cleanup safe so the secondary `bundle.close()` error cannot mask the primary failure.
3. Until a fresh complete run actually reaches `release-gate: completed 18 gates`, change the unsupported evidence row to a truthful non-`PASS` status. After fixing, rerun all 18 gates and record the new exact revision, UTC time, and actual counts.

## 2. HIGH — The privacy contract itself commits operator identity and local DSN components

- `tests/contract/readme-api-sync.test.ts:81-86` adds a negative assertion containing the real local username, database name, and port used by the review fixture.
- These values are tracked even though they appear inside a forbidden-pattern assertion. This violates the explicit no-identity/no-local-DSN requirement and contradicts `docs/v0.3.0-agent-capabilities-live-evidence.md:3-5`.
- Independent changed-output scanning found no secret value, wallet material, mnemonic, raw signed transaction, or full DSN, but it did find this one real identity/local-fixture literal in the WP08 delta.

Acceptance for the next cycle:

1. Replace real local identifiers with generic test-only sentinels or structural forbidden-pattern checks that do not retain any operator identity or local DSN component.
2. Rerun the repository secret/privacy scan over all WP08 tracked output and confirm zero real identity, personal path, credential, wallet secret, mnemonic, raw signed transaction, or local DSN findings.

## Verified cycle-2 corrections and passing surfaces

- Patched graph resolves `brace-expansion@1.1.18`, `fast-uri@3.1.5`, `hono@4.12.34`, `ip-address@10.3.1`, and `undici@6.28.0`; `pnpm audit:dependencies` passes with only the 2 pre-existing policy-approved findings, and the allowlist has no WP08 diff.
- Worker missing/degraded cases block all three domain sends; missing/non-object/incomplete catalog readiness blocks. Focused doctor/docs tests pass 2 files / 12 tests.
- `pnpm docs:api:check` passes: both README sections contain exactly 65 rows and 65 unique operation IDs. `pnpm verify:completion` and the legacy completion audit pass 1 file / 5 tests for the unchanged 38-operation compatibility surface.
- `.env.example` and `src/config/domain-providers.ts` match exactly at 52 domain-provider variables, with no missing or extra names. Documentation references align with those exact names/patterns.
- Public GET rechecks returned HTTP 200 for tDVV chain status, Awaken pair discovery, TomorrowDAO proposal discovery, and eForest endpoint reachability; no write was performed.
- Rollback text now correctly states that standalone allowance revoke is out-of-band and is not a Gateway route. The shared-file/cross-lane rationale is present in the implementation commit, WP activity log, and operator guide.
