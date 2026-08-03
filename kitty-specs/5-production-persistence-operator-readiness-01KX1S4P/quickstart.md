# Quickstart: Production Persistence and Operator Readiness

This quickstart is safe for local/private verification. Do not paste real DSN passwords, Gateway bearer values, wallet passwords, private keys, mnemonics, guardian secrets, raw keystores, or signed transactions into committed output.

## 1. Default SQLite Verification

```bash
pnpm install
pnpm db:migrate
pnpm test
pnpm test:security
```

Expected:

- SQLite remains the default backend.
- Existing Mission 1-4 tests still pass.
- Secret scan reports no forbidden fields or secret-looking values.

## 2. Postgres Config Fail-Closed Check

```bash
GATEWAY_STORAGE_BACKEND=postgres pnpm test -- tests/unit/postgres-config.test.ts
```

Expected:

- Missing Postgres connection config is rejected.
- Error output does not echo passwords or full DSNs.

Optional operator-gated live check:

```bash
GATEWAY_STORAGE_BACKEND=postgres \
GATEWAY_POSTGRES_CONNECTION_STRING="postgres://USER:REDACTED@HOST:5432/DB" \
GATEWAY_POSTGRES_TEST_DSN_AVAILABLE=true \
pnpm test -- tests/integration/postgres-repository.test.ts
```

Commit only sanitized evidence.

## 3. Poller One-Shot Check

```bash
pnpm test -- tests/integration/tx-poller.test.ts
```

Expected:

- Poller updates existing tx statuses from mocked node results.
- Poller does not call signer or broadcast.
- Repeated poll cycles are idempotent.

## 4. Operator Readiness Check

```bash
pnpm test -- tests/integration/operator-readiness.test.ts
```

Expected:

- Non-admin requests are denied.
- Admin response includes storage, poller, audit, approvals, and catalog status.
- Response contains no DSN, bearer value, wallet password source raw value, private key, mnemonic, raw keystore, manager key, guardian secret, or delegation token.

## 5. Portfolio Read-Only Check

```bash
pnpm test -- tests/integration/portfolio-readonly.test.ts
pnpm exec tsx scripts/verify-nyxid-catalog.ts
```

Expected:

- `getAelfPortfolio` is safe/read-only if exposed.
- Admin/operator operation IDs remain forbidden from the NyxID catalog.
- Portfolio provider unsafe payloads fail closed.

## 6. Advanced Approval Policy Check

```bash
pnpm test -- tests/unit/advanced-approval-policy.test.ts
pnpm test -- tests/integration/transfer-prepare-send.test.ts tests/integration/contract-write-prepare-send.test.ts
```

Expected:

- Address deny / allow miss blocks prepare before tx intent creation.
- Daily/weekly/operation cap overflow blocks prepare.
- Passing policy still requires approval before send.

## 7. Final Verification Matrix

```bash
pnpm test
pnpm build
pnpm lint
pnpm test:contract
pnpm test:security
pnpm exec tsx scripts/verify-nyxid-catalog.ts
pnpm exec tsx scripts/audit-original-plan.ts
```

## 8. Rollback

- Disable poller: `TX_POLLER_ENABLED=false`
- Return to SQLite: `GATEWAY_STORAGE_BACKEND=sqlite`
- Disable advanced policy: remove advanced policy JSON env/config and restart after tests pass
- Disable portfolio provider: unset provider config or keep portfolio route returning provider unavailable

Rollback must not delete wallet material. Wallet deletion, restore, or signer rotation is a separate human-approved recovery process.
