# Quickstart: Mission 16 Verification

Run commands from the repository root. Use only synthetic fixtures in automated tests. The live observation step is read-only and must not use `--execute`.

## RED Baseline

Add regression assertions through the existing service and CLI/runtime entry points before changing production code:

```bash
pnpm exec vitest run tests/unit/live-case-readiness-service.test.ts
pnpm exec vitest run tests/ops/live-acceptance-runner.test.ts tests/ops/live-acceptance-production-composition.test.ts
pnpm exec vitest run tests/unit/live-evidence-sanitizer.test.ts tests/security/live-evidence-boundary.test.ts
```

Required RED symptoms:

- Injected exceptions from the fourteen reader bindings currently resolve as `BLOCKED_EXTERNAL/ENDPOINT` instead of internal `DEFECT`.
- A public row derived from the affected private state currently claims an external prerequisite instead of `NOT_RUN` defect observation.
- Restoring any case-specific `caseId + ENDPOINT` rewrite changes public text to an unproved liquidity, authority, asset, or fixture conclusion.

Record the failing assertion output in the WP implementation evidence before modifying production code.

## Focused GREEN Gates

```bash
pnpm exec vitest run tests/unit/live-case-readiness-service.test.ts
pnpm exec vitest run tests/ops/live-acceptance-runner.test.ts tests/ops/live-acceptance-production-composition.test.ts
pnpm exec vitest run tests/unit/live-evidence-sanitizer.test.ts tests/security/live-evidence-boundary.test.ts
pnpm exec vitest run tests/contract/live-read-evidence-contract.test.ts tests/contract/completion-audit.test.ts
pnpm typecheck
```

Required results:

- Each reader exception and timeout yields `DEFECT(READ_FACT_UNAVAILABLE)` with bounded safe trace identity.
- Successfully returned typed facts still yield exact `READY` or `BLOCKED_EXTERNAL(code)` results.
- Read-only runner persists `NOT_RUN/GATE_DEFECT/NOT_STARTED`, continues all fourteen cases, and performs zero write-capable call.
- Execution mode fails before reservation, domain enable, prepare, approval, signing, send, or broadcast.
- Public JSON/Markdown defect rows contain no prerequisite, raw error, URL, payload, stack, secret, or private path.

## Deletion Sensitivity

Temporarily remove or bypass the defect catch/projection branch and rerun the focused service, runner, and evidence tests. At least one stable-entry-point test must fail for the original false-blocker behavior. Restore the implementation before committing review fixes.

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

Run timing-sensitive suites serially. Do not suppress or reclassify a failure as an external prerequisite.

## Read-Only Production Preflight

Prerequisites:

1. Candidate configuration is `GATEWAY_WRITE_MODE=disabled` with all domain write flags false.
2. Reviewed plan contains the exact fourteen canonical cases and keeps Token budget `UNAPPROVED`.
3. Owner-only ledger and reviewed plan paths remain outside tracked repository output.
4. No `--execute`, execution acknowledgement, Mobile approval, or Token authorization is supplied.

Run the existing live CLI with explicit private ledger and reviewed case-plan paths, omitting `--execute`. Then publish evidence through the existing publisher.

Expected result:

- Exactly fourteen unique rows appear in canonical order in private and public artifacts.
- Every `BLOCKED_EXTERNAL` row traces to a successfully evaluated typed prerequisite.
- Every reader/composition failure appears as public `NOT_RUN` without a prerequisite.
- JSON and Markdown have field parity and contain no private material.
- There are zero prepare, approval, signing, send, broadcast, replacement, Mobile request, and new chain effects.
- Final configuration remains write-disabled with all domain flags false and Token budget `UNAPPROVED`.
