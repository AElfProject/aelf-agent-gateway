# Completion Audit: Original Plan vs Mission Evidence

**Current mission**: `3-credential-node-live-integration-01KX1E8S`
**Previous runtime mission**: `2-portkey-sdk-keystore-hardening-01KX18R7`
**Baseline mission**: `1-nyxid-aelf-wallet-gateway-01KX0Q5W`
**Source**: `/Users/project-owner/Downloads/NyxID+本地aelfWalletGateway方案.md`
**Audit date**: 2026-07-09

## Summary

The product now covers the governed local NyxID aelf Wallet Gateway path, the real EOA signer/keystore boundary, and the Credential Node contract needed for hosted NyxID wrapping:

- Fastify/OpenAPI Gateway with stable NyxID operation IDs.
- NyxID-style bearer and identity header boundary.
- EOA wallet metadata, balance, Explorer, transaction result, transfer prepare/approval/send, audit, redaction, metrics, CI, and secret scan.
- Real Portkey SDK signer boundary through `PortkeyEoaRuntimeProvider`.
- Explicit local keystore configuration, password-source validation, provider sanitization, signer gate, duplicate-send idempotency, and operator rollback docs.
- Operator runbook now calls out the required `portkey-eoa-gateway-bridge` executable; raw upstream CLI bins are not treated as agent-facing tools.
- NyxID catalog verifier, Credential Node local routing harness, credential-boundary security tests, live checklist, and sanitized evidence template.
- Credential Node status is contract-ready and manual-live-verifiable. Hosted live proof remains operator-gated until an operator supplies sanitized evidence from a real NyxID deployment.
- Default-off seams for CA and arbitrary contract writes.

CA guardian flows, contract write allowlists, Postgres, audit UI, tx poller workers, mobile approval, cross-chain/eBridge, DEX, hardware wallet, MPC, and external signer daemon remain explicit follow-up missions.

## MVP Must-Have Audit

| Source item | Status | Evidence |
| --- | --- | --- |
| 1. NyxID service registration | Complete as contract-ready and operator-live-verifiable | `docs/nyxid-aelf-gateway-operator-guide.md`, `docs/nyxid-credential-node-live-checklist.md`, `/openapi.json`, `scripts/verify-nyxid-catalog.ts`, `tests/contract/nyxid-catalog.test.ts` |
| 2. Credential Node routing | Complete for local deterministic proof; hosted evidence remains operator-gated | `src/config/nyxid-credential-node.ts`, `tests/support/credential-node-harness.ts`, `tests/integration/credential-node-routing.test.ts`, `docs/nyxid-credential-node-live-checklist.md` |
| 3. aelf-wallet-gateway REST API | Complete | `src/app.ts`, `src/routes/*`, `src/server.ts`, integration tests |
| 4. OpenAPI spec | Complete | `src/plugins/openapi.ts`, `kitty-specs/1-nyxid-aelf-wallet-gateway-01KX0Q5W/contracts/aelf-wallet-gateway.openapi.yaml`, `tests/contract/openapi.test.ts` |
| 5. EOA wallet create/list/get | Complete with real runtime boundary | `src/adapters/portkey-eoa-runtime-provider.ts`, `src/config/eoa-runtime.ts`, `tests/integration/wallet-balance.test.ts` |
| 6. Balance query | Complete with real runtime boundary | `src/services/balance-service.ts`, `tests/integration/wallet-balance.test.ts` |
| 7. Transfer prepare | Complete with real fee-estimator seam | `src/services/transfer-service.ts`, `tests/integration/transfer-prepare-send.test.ts` |
| 8. Transfer send | Complete with Portkey SDK signer boundary | `src/adapters/portkey-eoa-runtime-provider.ts`, `src/app.ts`, `tests/integration/transfer-prepare-send.test.ts` |
| 9. Transaction result query | Complete | `src/services/chain-query-service.ts`, `src/adapters/aelf-node-adapter.ts`, `tests/integration/transaction-result.test.ts` |
| 10. AelfScan address/tx/search read-only query | Complete | `src/services/explorer-service.ts`, `src/adapters/aelfscan-adapter.ts`, `tests/integration/explorer-readonly.test.ts` |
| 11. Approval + audit | Complete | `src/services/approval-service.ts`, `src/domain/approval-state.ts`, `src/services/audit-service.ts`, `tests/integration/admin-audit.test.ts` |
| 12. Risk rules | Complete for MVP defaults | `src/domain/risk-policy.ts`, `tests/unit/risk-policy.test.ts`, transfer integration policy-denied coverage |

## MVP Non-Goals / Forbidden Tools Audit

| Source item | Status | Evidence |
| --- | --- | --- |
| Do not output mnemonic/privateKey | Complete | `src/adapters/portkey-eoa-adapter.ts`, `src/domain/secret-redaction.ts`, security tests |
| Do not expose backup/export wallet MCP tool | Complete | No route/OpenAPI operation exists; contract tests assert allowed operation IDs |
| Do not expose arbitrary contract send | Complete as default-off seam; route still absent | `src/adapters/contract-write-adapter.ts`, `tests/ops/graceful-degradation.test.ts` |
| Do not expose unlimited approve | Complete | No unlimited approve route/tool; local approval state is scoped and immutable |
| Do not expose cross-chain/eBridge | Deferred | Follow-up mission 6 |
| Do not default-enable CA register/recover | Complete as default-off seam | `src/adapters/portkey-ca-adapter.ts`, `tests/ops/graceful-degradation.test.ts` |
| Do not let agent pass private key/mnemonic/wallet password/raw keystore | Complete | OpenAPI schemas and security tests contain no agent-facing secret inputs |

## Security Audit

| Requirement | Status | Evidence |
| --- | --- | --- |
| Secret exposure count is 0 | Complete for automated and documented surfaces | `docs/security-review.md`, `pnpm test:security`, `scripts/secret-scan.ts` |
| Wallet secrets stay local/private | Complete for real EOA runtime boundary | `src/config/eoa-runtime.ts`, `src/adapters/portkey-eoa-runtime-provider.ts`, operator guide |
| Credential Node injects only Gateway bearer credential | Complete for contract/harness evidence | `src/config/nyxid-credential-node.ts`, `tests/security/credential-node-boundary.test.ts`, `docs/security-review.md` |
| NyxID catalog exposes only safe Gateway tools | Complete | `src/domain/nyxid-catalog-contract.ts`, `scripts/verify-nyxid-catalog.ts`, `tests/contract/nyxid-catalog.test.ts` |
| Portkey SDK signer is isolated | Complete | JSON process bridge, compatibility probe, provider response normalization tests |
| `sendAelfTransfer` accepts only `prepareId` | Complete | `src/schemas/transfer.ts`, `src/routes/transfers.ts`, OpenAPI contract test |
| Approval required before signer | Complete | `src/services/transfer-service.ts`, transfer integration tests |
| Payload mismatch and wrong-owner block signer | Complete | `src/domain/approval-state.ts`, transfer integration tests |
| Duplicate send does not rebroadcast | Complete | transfer integration tests assert one signer/broadcast operation |
| Ambiguous broadcast failure is safe | Complete | signer failure test keeps tx intent approved without txId and returns retriable error |
| Explorer read-only | Complete | Explorer/transaction tests assert signer methods are not called |
| Logs and audit are redacted | Complete | `src/config/policy.ts`, `src/services/audit-service.ts`, security review |

## Observability Audit

| Source item | Status | Evidence |
| --- | --- | --- |
| traceId on responses | Complete | `src/plugins/trace.ts`, health/chains and error envelope tests |
| Business audit events | Complete | `src/services/audit-service.ts`, admin audit integration tests |
| Metrics | Complete for in-memory Gateway metrics | `src/plugins/metrics.ts`, `tests/ops/metrics-logging.test.ts` |
| Logs redacted | Complete for configured Pino paths | `src/config/policy.ts`, `src/app.ts`, `docs/security-review.md` |
| EOA runtime diagnostics | Complete with non-sensitive fields only | `src/routes/health.ts`, `tests/integration/health-chains.test.ts` |

## Deployment / Production Hardening Audit

| Source item | Status | Evidence |
| --- | --- | --- |
| Local/private Gateway | Complete as default config | `.env.example`, `src/schemas/common.ts`, operator guide |
| Production token fail-fast | Complete | `src/config/env.ts`, `tests/ops/graceful-degradation.test.ts` |
| Real EOA config fail-closed | Complete | `src/config/eoa-runtime.ts`, `tests/unit/eoa-runtime-config.test.ts` |
| SQLite MVP | Complete | `src/db/*`, repository tests |
| Postgres production path | Deferred with boundary | Repository interfaces and follow-up mission 5 |
| CI | Complete | `.github/workflows/ci.yml` |
| Secret scanner | Complete and extended to mission 3 contracts/checklists/docs | `scripts/secret-scan.ts`, `docs/nyxid-credential-node-live-checklist.md`, `pnpm test:security` |
| Load/smoke tests | Complete for readonly smoke; load test deferred | `tests/e2e-readonly/smoke.test.ts`; follow-up mission 5 |
| Live tiny-amount write | Manual only | `tests/e2e-write-small-amount/manual-checklist.md`; not run in CI |

## V1/V2 Audit

| Source item | Status | Follow-up |
| --- | --- | --- |
| Live hosted Credential Node registration and NyxID catalog verification | Contract-ready/manual-live-verifiable; hosted proof operator-gated | `docs/nyxid-credential-node-live-checklist.md` evidence template |
| CA wallet registration / recover | Deferred | Mission 4 |
| CA guardian flow | Deferred | Mission 4 |
| Contract view/write allowlist | Deferred; default-off seam exists | Mission 4 |
| Postgres migration | Deferred | Mission 5 |
| Audit UI / mobile approval dashboard | Deferred | Mission 5 |
| Tx poller workers | Deferred | Mission 5 |
| Token/NFT portfolio | Deferred | Mission 5 |
| Daily/weekly spend limits and address book | Deferred beyond MVP single-transfer default | Mission 5 |
| eBridge / cross-chain | Deferred | Mission 6 |
| Awaken DEX quote/swap | Deferred | Mission 6 |
| DAO/governance operations | Deferred | Mission 6 |
| Hardware wallet / MPC / signer daemon | Deferred | Mission 6 |

## Verification Matrix

WP05 final verification:

```bash
pnpm test
pnpm build
pnpm lint
pnpm test:contract
pnpm test:security
pnpm exec tsx scripts/verify-nyxid-catalog.ts
pnpm exec tsx scripts/audit-original-plan.ts
```

Expected test evidence:

- Unit: amount, address, approval state, NyxID identity, risk policy, EOA runtime config, Portkey EOA adapter, runtime provider bridge.
- Integration: health/chains, admin audit, repositories, wallet/balance, explorer, transaction result, transfer prepare/send.
- Ops: graceful degradation, metrics/logging.
- E2E readonly: health, chains, wallet list, balance mock, Explorer mock, transaction result mock.
- Security: redaction, keystore boundary, wallet response secret checks, Credential Node boundary, docs/checklist secret scan.
- Contract: OpenAPI operation IDs, NyxID catalog operation IDs, and request bodies remain safe.
- Manual live: `docs/nyxid-credential-node-live-checklist.md` defines where sanitized hosted NyxID evidence belongs; no real hosted success is claimed without that evidence.

## Follow-Up Spec Kitty Missions

The source plan contains production and V1/V2 items intentionally outside this mission. They should be handled through separate governed missions:

1. Hosted NyxID Credential Node live evidence capture when operator credentials are available. Commit only sanitized evidence and re-run `pnpm test:security`.
2. `4.CA guardian and contract allowlist write flow`
3. `5.Postgres migration, audit UI, tx poller workers, load tests, portfolio, and advanced approvals`
4. `6.Cross-chain/eBridge, Awaken DEX, hardware wallet, MPC, and external signer daemon evaluation`

No untracked MVP code gap remains for the local/private Gateway path with real EOA runtime mode or for the Credential Node contract-ready integration. Live hosted NyxID deployment and real mainnet tiny-amount transfer are manual operational validation, not automated completion assumptions.
