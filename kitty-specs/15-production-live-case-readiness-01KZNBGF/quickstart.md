# Quickstart: Mission 15 Verification

Run commands from the repository root checkout. Tests and read-only preflight must produce zero Mobile request and zero chain write. Do not place secrets, signed transactions, provider raw payloads, or private ledger paths in tracked output.

## RED Baseline

Before production changes, add stable-entry-point regressions and prove they fail for the observed behavior:

```bash
pnpm build:provider-skills
pnpm exec vitest run tests/provider-contract/built-runtime-provider-smoke.test.ts
pnpm exec vitest run tests/provider-contract/domain-read-providers.test.ts
pnpm exec vitest run tests/ops/live-acceptance-production-composition.test.ts
```

Required RED symptoms:

- Calling the built Awaken read export fails with the current dynamic `require("util")` ESM error.
- Production-shaped TomorrowDAO detail fails to project nested `proposal` identity.
- eForest collection/item test observes an invalid duplicated API path or a request missing required owner/ID scope.
- A non-CORE production case still reaches `unavailableTypedCaseFact()` or `TOKEN-01` returns no quote.

## Focused GREEN Gates

```bash
pnpm build:provider-skills
pnpm test:provider-runtime
pnpm exec vitest run tests/provider-contract/domain-provider-bundles.test.ts tests/provider-contract/built-runtime-provider-smoke.test.ts tests/provider-contract/domain-read-providers.test.ts
pnpm exec vitest run tests/integration/domain-read-routes.test.ts
pnpm exec vitest run tests/ops/live-acceptance-production-composition.test.ts tests/ops/live-acceptance-runner.test.ts
pnpm exec vitest run tests/security/live-evidence-boundary.test.ts tests/security/production-readiness-boundary.test.ts
pnpm typecheck
```

Negative cases must cover malformed/oversized payload, page limit >20, nested-shape drift, identity mismatch, missing eForest owner/ID, stale quote, contract-set drift, missing rights/asset/balance/allowance, gate READY-to-blocked drift, owner mismatch, and duplicate send.

## Read-Only Production Preflight

Start from candidate configuration with `GATEWAY_WRITE_MODE=disabled` and every domain write flag false. Run the existing live CLI without `--execute`, using an owner-only private ledger and reviewed case plan outside the repository.

Expected result:

- 14/14 catalog IDs receive one truthful terminal readiness outcome.
- Awaken tDVV pair + 0.001 ELF route, bounded TomorrowDAO list/detail, and eForest TOKEN-01 quote flow through typed adapters.
- `TOKEN-01` may become read-only `PASS` with zero effect and Token budget `UNAPPROVED`.
- `TOKEN-02` and `TOKEN-03` remain blocked before prepare without separate MainChain funding/authorization.
- Missing DAO/NFT rights or assets produce exact prerequisites and zero prepare/approval/sign/broadcast.

## Controlled tDVV Execution

Execution is allowed only for a normal case that is currently `READY`, appears in the reviewed closed plan, and remains within both caps. Use the existing CLI acknowledgements for same-owner LOCAL approval and no-Mobile delivery. The runtime must persist the LOCAL decision through the authenticated approval endpoint before send.

After each attempted case verify:

1. Only that case's domain was temporarily enabled.
2. Send body was exactly `{prepareId}`.
3. Exactly one expected effect was confirmed or the run stopped for reconciliation.
4. Duplicate send caused zero additional signing/broadcast.
5. Public evidence includes the confirmed txId/AelfScan link when applicable.
6. Runtime returned to write-disabled and all domain flags false.

Do not execute `TOKEN-02` or `TOKEN-03` in this mission.

## Repository Gates

```bash
pnpm test
pnpm typecheck
pnpm build
pnpm test:contract
pnpm exec vitest run tests/architectural
pnpm test:security
pnpm docs:api:check
pnpm audit:dependencies
pnpm secret:scan
git diff --check
```

Run timing-sensitive full suites serially. Final closure also verifies no `unavailableTypedCaseFact` production call remains, evidence JSON/Markdown match, no private path appears in tracked files, and candidate configuration is safely disabled.
