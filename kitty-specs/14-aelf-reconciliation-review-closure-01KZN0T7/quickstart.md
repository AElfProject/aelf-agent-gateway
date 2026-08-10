# Quickstart: Mission 14 Verification

All commands run from the repository root and use offline fixtures. They must not initiate NyxID login, Mobile approval, wallet access, transaction prepare/send, or remote push.

## Focused TDD

```bash
pnpm exec vitest run tests/unit/aelf-node-adapter.test.ts tests/integration/public-transaction-effect-route.test.ts
pnpm typecheck
```

Before the runtime fix, alias-conflict and query-identity cases must fail because the Gateway returns a confirmed/success response. After the fix, they must return the existing safe provider error with no partial effect.

## Repository Gates

```bash
pnpm test
pnpm build
pnpm test:contract
pnpm exec vitest run tests/architectural
pnpm test:security
pnpm docs:api:check
pnpm audit:dependencies
pnpm secret:scan
```

Run timing-sensitive full-suite verification serially.

## Mission 13 Evidence Checks

```bash
spec-kitty agent tasks status --mission 13-aelf-public-node-reconciliation-01KZMSBZ
test -f kitty-specs/13-aelf-public-node-reconciliation-01KZMSBZ/issue-matrix.md
git diff --check
pnpm secret:scan
```

Review the current acceptance matrix for eight concrete FR rows, verify T006-T010 are checked, and confirm `mission-review-report.md` still records the original FAIL verdict.
