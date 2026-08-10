# Quickstart: Verify Public-Node Reconciliation

## Preconditions

- Node.js >=20 and pnpm 11 are available.
- No wallet credential, node credential, Mobile session, or chain funding is required.
- Tests use an offline sanitized fixture and perform zero chain writes.

## Focused Verification

```bash
pnpm exec vitest run tests/unit/aelf-node-adapter.test.ts tests/integration/transaction-result.test.ts
pnpm typecheck
pnpm secret:scan
```

Expected result: production-shaped and legacy fixtures both return the exact typed effect; malformed/conflicting variants fail closed; secret scan reports zero findings.

## Broader Verification

```bash
pnpm test
pnpm test:contract
pnpm test:security
pnpm docs:api:check
pnpm audit:dependencies
```

`pnpm verify:release` additionally requires the repository's existing PostgreSQL and NyxID runtime prerequisites. Missing NyxID login is external readiness, not authorization to trigger Mobile approval in this Mission.

## Safety Check

本流程只运行 automated read/projection tests，不启动 live acceptance window，不执行 prepare/send，不触发 Mobile Approve，也不消耗 ELF。
