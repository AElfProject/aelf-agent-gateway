# Quickstart: Mission 6 Local Approval and Audit Dashboard

## Local Approval Page

1. Start the Gateway in local test/dev mode.
2. Prepare a transfer or contract write.
3. Open the returned `approvalUrl` in a browser.
4. Confirm the page shows public transaction details only:
   - from / to or contract / method
   - chain
   - amount / symbol when applicable
   - risk
   - approval expiry
   - prepareId / approvalId
5. Click approve or deny.
6. Confirm `sendAelfTransfer` or `sendAelfContractWrite` follows the existing approval state machine.

## Audit Dashboard

1. Use an admin identity.
2. Open:

```text
http://localhost:8787/admin/audit-dashboard?limit=25
```

3. Confirm rows show:

```text
time, user, agent/session, operation, wallet, chain, risk, approval, txId, status, traceId
```

4. Confirm filters work for status, operationId and walletId.

## Safety Checks

Run:

```bash
pnpm test -- tests/integration/approval-ui.test.ts tests/integration/audit-dashboard.test.ts
pnpm test -- tests/security/local-ui-boundary.test.ts
pnpm test:contract
pnpm test:security
pnpm exec tsx scripts/verify-nyxid-catalog.ts
pnpm exec tsx scripts/audit-original-plan.ts
```

The page source must not contain private keys, mnemonic values, wallet passwords, bearer values, delegation tokens, DSN credentials, raw keystore, raw signed tx, manager keys, guardian secrets, or provider raw payloads.
