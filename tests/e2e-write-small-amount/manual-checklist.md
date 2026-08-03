# Manual E2E Checklist: Tiny Amount aelf Write

This checklist is intentionally manual. Run it only in an approved change window with an allowlisted source, controlled destination, and tiny amount acceptable to lose. Automated CI must never send live funds.

## Status Contract

Record one result: `not_run`, `blocked`, `failed`, or `passed`. Empty evidence is not success. Copy only sanitized public identifiers into `docs/v0.2.0-release-evidence.md`.

## Preconditions

- Record the exact release revision and require `GATEWAY_POSTGRES_TEST_DSN=... pnpm verify:release` to pass on it.
- Confirm `EOA_PROVIDER_MODE=real`, `PORTKEY_WORKER_MODE=managed|external`, Bun availability, absolute worker paths, `0600` socket, and local `env:<NAME>` password/journal sources.
- Confirm `AELF_NODE_ROUTING_MODE=strict`; AELF and tDVV RPC URLs must be present, distinct, and mapped to the selected chain.
- Confirm production NyxID JWT/JWKS signature, issuer, audience, expiry and delegation scope verification. Do not use trusted identity/role headers.
- Confirm the source belongs to the verified NyxID subject and source/destination/amount are approved. Use `0.01 ELF` or the lower policy cap.
- Start with `GATEWAY_WRITE_MODE=disabled`. Confirm `tx_dispatches` has no `CLAIMED`, `SIGNED`, or `UNKNOWN` row.
- Confirm a human approver and rollback operator are present.

## Authentication

Every protected request needs all three headers below. Values come from operator-controlled runtime variables and must never enter shell history, tickets, screenshots, logs, or this repository.

```text
Authorization: Bearer <gateway-token>
X-NyxID-Identity-Token: <signed-identity-jwt>
X-NyxID-Delegation-Token header carrying the signed delegation JWT
```

Before enabling writes, prove wrong signature, expired token, wrong issuer/audience/scope, and forged `X-NyxID-User-Id`/roles/scopes all fail closed.

## Readiness

1. Start the Gateway/worker against the production-like Postgres and selected node endpoints.
2. Check `/health`, `/chains`, `/wallets`, source `/balances`, `/admin/operator-readiness`, and `/admin/metrics` with verified JWT headers.
3. Confirm provider/worker/Postgres/catalog readiness, `38/38` operationIds, source ownership, expected balance, and zero unknown dispatches.
4. Stop on any wrong chain, degraded write provider, mismatched owner, insufficient balance, or unexpected response field.

## Prepare

Enable the bounded window with `GATEWAY_WRITE_MODE=enabled`, then prepare exactly one transfer:

```bash
curl -sS http://127.0.0.1:8787/transfers/prepare \
  -H "Authorization: Bearer <gateway-token>" \
  -H "X-NyxID-Identity-Token: <signed-identity-jwt>" \
  -H "${NYXID_DELEGATION_HEADER}" \
  -H "Content-Type: application/json" \
  -d '{"fromWalletId":"<wallet-id>","to":"<destination>","symbol":"ELF","amount":"0.01","chainId":"<AELF-or-tDVV>","idempotencyKey":"<unique-run-id>"}'
```

Record `prepareId`, `approvalId`, risk, fee, payload hash and Trace ID. Repeating the same idempotency key must return the same logical preparation; a changed payload must fail.

## Approve

The human approver compares wallet, chain, destination, amount, fee, risk and payload hash, then approves exactly that preparation through the local approval page or curated JSON approval API. Approval never signs or broadcasts. Stop if any displayed value differs.

## Send

Send accepts only `prepareId`:

```bash
curl -sS http://127.0.0.1:8787/transfers/send \
  -H "Authorization: Bearer <gateway-token>" \
  -H "X-NyxID-Identity-Token: <signed-identity-jwt>" \
  -H "${NYXID_DELEGATION_HEADER}" \
  -H "Content-Type: application/json" \
  -d '{"prepareId":"<prepare-id>"}'
```

Record public `txId`, status and Trace ID. A concurrent send may return `202 SEND_IN_PROGRESS`. Every retry uses the same `prepareId`; it must return the same txId and submit the same signed bytes. Never create another prepare/send to recover an ambiguous dispatch.

## Verify And Close

1. Query `GET /transactions/<tx-id>?chainId=<chain-id>` and verify the same txId/final status in AelfScan.
2. Check source/destination balances, audit events and metrics. Require one on-chain effect, one txId, `duplicate_onchain_effect_total=0`, and `dispatch_unknown_total=0`.
3. Immediately set `GATEWAY_WRITE_MODE=disabled`.
4. Wait for no in-flight `tx_dispatches`. If any row is `UNKNOWN`, preserve DB/journal and reconcile it against the node before shutdown or retry.
5. Run the secret scan against sanitized evidence; never publish JWTs, verification codes, guardian proofs, wallet material, raw provider payloads, or signed transaction bytes.

## Abort And Rollback

Abort on wrong chain/owner/address/amount, provider drift, secret exposure, approval mismatch, txId mismatch, unknown dispatch, missing audit, or nonzero duplicate metric. Disable writes first, drain/reconcile `tx_dispatches`, stop worker, then roll back the application. Database migration is expand-only and wallet/journal material is preserved for investigation.

## Completion Record

```text
status: not_run|blocked|failed|passed
releaseRevision:
chainId:
txId:
finalStatus:
prepareTraceId:
approvalTraceId:
sendTraceId:
verifyTraceId:
duplicateOnchainEffectTotal:
dispatchUnknownTotal:
writeDisabledAt:
sanitizedEvidenceLocation:
blockerOrFailure:
```
