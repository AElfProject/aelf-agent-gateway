# Quickstart: 2.Portkey SDK Keystore Hardening

## Local Safe Mode

```bash
pnpm install --frozen-lockfile
pnpm test
pnpm build
pnpm lint
pnpm test:contract
pnpm test:security
```

Expected result:

- Gateway tests pass in mock/local-safe mode.
- No real wallet secret is required.
- No real transaction is broadcast.

## Real EOA Mode Operator Checklist

1. Configure Gateway bearer authentication.
2. Configure explicit EOA provider mode as real.
3. Configure local wallet directory under operator control.
4. Configure shared wallet context path.
5. Provide wallet password through local environment or secret source, not through agent input.
6. Start Gateway bound to localhost/private interface.
7. Verify health/diagnostics show non-sensitive provider mode only.
8. Create wallet through `createAelfWallet`.
9. Inspect API response and DB rows for public metadata only.
10. Run security scan before any live write.

## Manual Tiny-Amount Write Verification

Use only an allowlisted wallet and an amount the operator is willing to spend.

1. Create or select an EOA wallet with tiny ELF balance.
2. Prepare transfer with `prepareAelfTransfer`.
3. Verify from/to/chain/symbol/amount/fee/risk/expiresAt manually.
4. Approve locally.
5. Send only with `sendAelfTransfer({ prepareId })`.
6. Verify txId through `getAelfTransactionResult`.
7. Confirm audit contains traceId, operation, wallet, risk, approval status, txId/status, and no secret payload.

## Failure Verification

Run these before enabling real write use:

- Missing password source fails closed.
- Missing wallet directory or invalid path fails closed.
- Provider unavailable returns traceable retryable error.
- Provider response containing secret-looking fields is rejected.
- Send without approval does not call signer.
- Duplicate send does not rebroadcast.

## Completion Audit Update

At mission end, update:

- `docs/nyxid-aelf-gateway-operator-guide.md`
- `docs/security-review.md`
- `docs/completion-audit.md`
- `tests/e2e-write-small-amount/manual-checklist.md`
