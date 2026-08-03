# Quickstart: 0.2.0 Production Closure

This document describes the expected operator flow after Mission 9 implementation. Do not place real bearer values, wallet passwords, OTPs, guardian proofs, DSNs or journal keys in shell history, screenshots or evidence files.

## Runtime Prerequisites

- Node.js >=20
- pnpm 11
- Bun >=1.1
- SQLite for local development or PostgreSQL for production validation
- Separate configured AELF and tDVV RPC endpoints
- NyxID hosted/self-hosted service with identity JWT and delegation injection
- Portkey EOA/CA operator credentials supplied through secret environment references

## Install and Build

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm worker:build
```

## Local Safe Mode

Local development uses loopback, trusted test headers, disabled writes and fake/injected providers.

```bash
GATEWAY_HOST=127.0.0.1 \
GATEWAY_BEARER_TOKEN=local-development-only \
NYXID_IDENTITY_MODE=trusted_headers \
GATEWAY_WRITE_MODE=disabled \
EOA_PROVIDER_MODE=mock \
pnpm dev
```

Verify:

```bash
curl -fsS http://127.0.0.1:8787/health
curl -fsS http://127.0.0.1:8787/openapi.json
pnpm exec tsx scripts/verify-nyxid-catalog.ts
```

The catalog verifier must report exactly 38 allowed operationIds and zero unknown/forbidden IDs.

## Production Configuration Preflight

Use a process manager or secret manager; values below are names, not example secrets.

```text
NODE_ENV=production
GATEWAY_HOST=127.0.0.1
GATEWAY_STORAGE_BACKEND=postgres
GATEWAY_WRITE_MODE=disabled
NYXID_IDENTITY_MODE=jwt
NYXID_JWKS_URL=<NyxID JWKS URL>
NYXID_ISSUER=<expected issuer>
NYXID_AUDIENCE=<expected audience>
NYXID_REQUIRED_DELEGATION_SCOPE=<configured Gateway scope>
GATEWAY_ADMIN_NYX_USER_IDS=<comma-separated verified subject IDs>
AELF_NODE_AELF_RPC_URL=<AELF RPC URL>
AELF_NODE_TDVV_RPC_URL=<tDVV RPC URL>
AELFSCAN_API_BASE_URL=<official API base URL>
PORTKEY_WORKER_MODE=managed
PORTKEY_WORKER_SOCKET_PATH=<private runtime socket path>
PORTKEY_WORKER_DATA_DIR=<private worker data directory>
PORTKEY_WORKER_JOURNAL_KEY_SOURCE=env:<journal-key-variable-name>
PORTKEY_EOA_WALLET_PASSWORD_SOURCE=env:<EOA-password-variable-name>
PORTKEY_CA_WALLET_PASSWORD_SOURCE=env:<CA-password-variable-name>
```

Startup must fail if production uses trusted headers, JWT metadata is incomplete, worker permissions are broad, or enabled dual-chain write capability lacks separate RPC URLs.

## Migration and Readiness

Run migrations while writes remain disabled:

```bash
pnpm db:migrate
pnpm start
```

Through the authenticated NyxID path, inspect `getAelfOperatorReadiness`. Required production-pilot capabilities must be ready individually:

- Postgres migration/connectivity
- worker socket/journal
- EOA provider
- CA provider
- AELF node
- tDVV node
- AelfScan
- identity/JWKS
- dispatch reconciler
- audit and approval repositories

Do not enable writes while any required capability is not ready.

## Wallet Provisioning Flow

1. Call `createAelfWallet` with wallet type and idempotency key.
2. If HTTP 201, use the returned active wallet metadata.
3. If HTTP 202, poll `getAelfWalletProvisioning` with the returned provisioning ID.
4. For CA `AUTH_REQUIRED`, use the returned/created CA authorization session.
5. Request guardian challenge, submit the short-lived proof through the writeOnly tool input, then poll session/provision status.
6. Confirm only public wallet metadata appears in Gateway response/audit.

Never paste a real code into docs, tickets, screenshots or stored evidence. NyxID request-body retention/redaction must be verified before live CA onboarding.

## Governed Write Flow

1. Call the relevant prepare operation with an idempotency key.
2. Review the immutable summary and payload hash in the local approval page.
3. Approve or deny as the verified owner.
4. For CA wallet writes, complete a CA authorization session bound to the prepare ID.
5. Call send with only the prepare ID.
6. If send returns 202, poll/retry the same send; do not create a new prepare or modify the payload.
7. Query transaction result until confirmed/failed.

## Release Gate

```bash
pnpm verify:release
```

The aggregate command must run tests, coverage, build/lint, contract/security/provider/Postgres suites, exact catalog, completion audit, load smoke and dependency audit. No Postgres test may be skipped.

## tDVV Live Pilot

With minimum limits and dedicated test assets:

1. Create and query an EOA wallet.
2. Create/register and query a CA wallet.
3. Execute EOA and CA tiny transfers through approval.
4. Execute allowlisted contract view and harmless tDVV contract write.
5. Exercise guardian mutation and recovery with dedicated disposable test setup.
6. Verify transaction results through node and AelfScan.
7. Run concurrency/retry checks without creating a new prepare.
8. Observe readiness, dispatch metrics and audit for 48 hours.

Evidence records only IDs/status/timestamps/trace IDs and masked public metadata.

## AELF Mainnet Pilot

- Run complete read-only catalog smoke.
- Perform one explicitly approved minimum-amount EOA transfer.
- Keep CA and contract write flags disabled.
- Record sanitized txId/status evidence only.

## Emergency Stop and Rollback

1. Set `GATEWAY_WRITE_MODE=disabled` and restart/reload configuration.
2. Confirm new provision/auth/prepare/approval/send mutations return `WRITES_DISABLED`.
3. Allow reconciliation and reads to continue.
4. Wait until no dispatch remains CLAIMED or SIGNED; UNKNOWN requires operator resolution.
5. Stop provider worker.
6. Roll back Gateway binary while retaining additive 0.2 tables.

Never roll back to 0.1 while an approved intent has an unresolved 0.2 dispatch record.
