# Completion Audit: Original Plan vs Mission Evidence

**Current mission**: `11-nyxid-mobile-approval-01KZ630N`
**Previous CA mission**: `7-ca-recover-guardian-governed-flow-01KX2T93`
**Previous local UI mission**: `6-local-approval-audit-dashboard-01KX2MXG`
**Previous production mission**: `5-production-persistence-operator-readiness-01KX1S4P`
**Previous safety mission**: `4-ca-guardian-and-contract-allowlist-write-flow-01KX1JG3`
**Previous integration mission**: `3-credential-node-live-integration-01KX1E8S`
**Previous runtime mission**: `2-portkey-sdk-keystore-hardening-01KX18R7`
**Baseline mission**: `1-nyxid-aelf-wallet-gateway-01KX0Q5W`
**Source**: original private product plan; local path intentionally omitted
**Audit date**: 2026-08-06

## Summary

The product now covers the governed local aelf Agent Gateway path, the real EOA signer/keystore boundary, the Credential Node contract needed for hosted NyxID wrapping, Mission 4 CA/contract allowlist safety boundaries, Mission 5 production readiness foundations, Mission 6 local human approval/audit visibility, Mission 7 governed CA recover/guardian provider seams, and Mission 8 low-risk read-only/admin completion:

- Fastify/OpenAPI Gateway with stable NyxID operation IDs.
- NyxID-style bearer and identity header boundary.
- EOA wallet metadata, balance, Explorer, transaction result, transfer prepare/approval/send, audit, redaction, metrics, CI, and secret scan.
- Real Portkey SDK signer boundary through `PortkeyEoaRuntimeProvider`.
- Explicit local keystore configuration, password-source validation, provider sanitization, signer gate, duplicate-send idempotency, and operator rollback docs.
- Operator runbook now calls out the required `portkey-eoa-gateway-bridge` executable; raw upstream CLI bins are not treated as agent-facing tools.
- NyxID catalog verifier, Credential Node local routing harness, credential-boundary security tests, live checklist, and sanitized evidence template.
- Credential Node status is contract-ready and manual-live-verifiable. Hosted live proof remains operator-gated until an operator supplies sanitized evidence from a real NyxID deployment.
- CA public wallet profile readiness behind `PORTKEY_CA_ENABLED=true`, with provider secret rejection and public metadata only.
- Governed CA recover and guardian mutation behind `PORTKEY_CA_RECOVERY_ENABLED=true` and `PORTKEY_CA_GUARDIAN_MUTATION_ENABLED=true`, with CRITICAL prepare intents, local approval, prepareId-only send, provider result sanitization, audit/dashboard metadata, and raw CA tools still forbidden.
- Allowlisted `viewAelfContract`, `prepareAelfContractWrite`, and `sendAelfContractWrite`, with structured params schema, approve cap enforcement, approval gate, payloadHash, idempotency, audit, and provider failure mapping.
- Postgres production storage backend readiness behind `GATEWAY_STORAGE_BACKEND=postgres`, with SQLite default rollback and redacted operator diagnostics.
- Repository-backed audit plus admin-only operator readiness for storage, audit, approvals, poller, and catalog status.
- Tx poller workers behind `TX_POLLER_ENABLED=true`, reconciliation-only, idempotent, and non-broadcasting.
- Token/NFT portfolio read-only surface through `getAelfPortfolio`, with provider sanitization and no tx intent/approval side effects.
- Active wallet metadata switching through `setAelfActiveWallet`, scoped to the NyxID owner and not connected to signer/broadcast.
- Fungible token list read-only surface through `getAelfTokenList`, with provider sanitization and no tx intent/approval side effects.
- Extended AelfScan read-only surface through block detail, statistics, token detail, NFT detail, and bounded contract events.
- Daily/weekly spend limits and address book controls through `GATEWAY_ADVANCED_APPROVAL_POLICY_JSON`, enforced before intent creation and without bypassing human approval.
- Deterministic load/smoke evidence via `scripts/load-smoke.ts` and `tests/ops/load-smoke.test.ts`.
- Local approval browser page at `/approvals/{approvalId}` for transfer and contract write approvals, plus POST-only `/approvals/{approvalId}/decision` form decisions.
- Admin-only audit dashboard at `/admin/audit-dashboard`, with bounded filters/pagination, local HTML security headers, escaped output, and no agent-facing operationId.
- Admin-only bounded JSONL/CSV audit export through `exportAelfAuditEvents`, with curated public fields only.
- CA approval summaries render operation, chain, CA public metadata, action/target summary, risk, expiry, `prepareId`, `approvalId`, and `payloadHash` without secrets.
- Transfer, contract write and CA prepare/approval summaries include public `preview` evidence. The preview is review material only; send routes still accept only `prepareId`.

NyxID Mobile Approval is implemented for default provider binding, durable delivery/recovery, fail-closed decision mapping, and explicit send; its controlled tDVV approve/deny/duplicate/restart evidence remains `BLOCKED_EXTERNAL`. Live hosted/mainnet CA mutation evidence, real mainnet contract write evidence, public/operator SaaS dashboard, cross-chain/eBridge, hardware wallet, MPC, and external signer daemon remain explicit future/operator-gated work.

## MVP Must-Have Audit

| Source item | Status | Evidence |
| --- | --- | --- |
| 1. NyxID service registration | Complete as contract-ready and operator-live-verifiable | `docs/nyxid-aelf-gateway-operator-guide.md`, `docs/nyxid-credential-node-live-checklist.md`, `/openapi.json`, `scripts/verify-nyxid-catalog.ts`, `tests/contract/nyxid-catalog.test.ts` |
| 2. Credential Node routing | Complete for local deterministic proof; hosted evidence remains operator-gated | `src/config/nyxid-credential-node.ts`, `tests/support/credential-node-harness.ts`, `tests/integration/credential-node-routing.test.ts`, `docs/nyxid-credential-node-live-checklist.md` |
| 3. aelf-agent-gateway REST API | Complete | `src/app.ts`, `src/routes/*`, `src/server.ts`, integration tests |
| 4. OpenAPI spec | Complete | `src/plugins/openapi.ts`, `kitty-specs/1-nyxid-aelf-wallet-gateway-01KX0Q5W/contracts/aelf-wallet-gateway.openapi.yaml`, `tests/contract/openapi.test.ts` |
| 5. EOA wallet create/list/get | Complete with real runtime boundary | `src/adapters/portkey-eoa-runtime-provider.ts`, `src/config/eoa-runtime.ts`, `tests/integration/wallet-balance.test.ts` |
| 6. Balance query | Complete with real runtime boundary | `src/services/balance-service.ts`, `tests/integration/wallet-balance.test.ts` |
| 7. Transfer prepare | Complete with real fee-estimator seam | `src/services/transfer-service.ts`, `tests/integration/transfer-prepare-send.test.ts` |
| 8. Transfer send | Complete with Portkey SDK signer boundary | `src/adapters/portkey-eoa-runtime-provider.ts`, `src/app.ts`, `tests/integration/transfer-prepare-send.test.ts` |
| 9. Transaction result query | Complete | `src/services/chain-query-service.ts`, `src/adapters/aelf-node-adapter.ts`, `tests/integration/transaction-result.test.ts` |
| 10. AelfScan address/tx/search read-only query | Complete | `src/services/explorer-service.ts`, `src/adapters/aelfscan-adapter.ts`, `tests/integration/explorer-readonly.test.ts` |
| 11. Approval + audit | Complete, including local browser approval and admin audit UI | `src/services/approval-service.ts`, `src/domain/approval-state.ts`, `src/services/audit-service.ts`, `src/ui/approval-page.ts`, `src/ui/audit-dashboard.ts`, `tests/integration/admin-audit.test.ts`, `tests/integration/approval-ui.test.ts`, `tests/integration/audit-dashboard.test.ts` |
| 12. Risk rules | Complete for MVP defaults | `src/domain/risk-policy.ts`, `tests/unit/risk-policy.test.ts`, transfer integration policy-denied coverage |
| 13. CA public profile readiness | Complete as default-off configured capability | `src/adapters/portkey-ca-adapter.ts`, `src/services/wallet-service.ts`, `tests/integration/wallet-balance.test.ts`, `tests/security/wallet-response-redaction.test.ts` |
| 14. Contract view allowlist | Complete | `src/routes/contract-view.ts`, `src/services/contract-view-service.ts`, `tests/integration/contract-allowlist-flow.test.ts` |
| 15. Contract write allowlist prepare/approval/send | Complete | `src/routes/contract-write.ts`, `src/services/contract-write-service.ts`, `tests/integration/contract-write-prepare-send.test.ts`, `tests/unit/contract-allowlist.test.ts` |
| 16. Production persistence and readiness | Complete | `src/db/postgres-client.ts`, `src/services/operator-readiness-service.ts`, `src/services/tx-poller-service.ts`, `src/services/portfolio-service.ts`, `src/domain/advanced-approval-policy.ts`, `scripts/load-smoke.ts` |
| 17. Governed CA recover/guardian flow | Complete as default-off Gateway provider seam; live mutation evidence operator-gated | `src/services/ca-operation-service.ts`, `src/routes/ca-operations.ts`, `src/ui/approval-page.ts`, `src/domain/nyxid-catalog-contract.ts`, `tests/integration/ca-operation-prepare-send.test.ts`, `tests/security/ca-operation-redaction.test.ts` |
| 18. Low-risk read-only/admin completion | Complete | `setAelfActiveWallet`, `getAelfTokenList`, extended AelfScan read-only routes, `exportAelfAuditEvents`, preview evidence, catalog verifier and Mission 8 tests |

## MVP Non-Goals / Forbidden Tools Audit

| Source item | Status | Evidence |
| --- | --- | --- |
| Do not output mnemonic/privateKey | Complete | `src/adapters/portkey-eoa-adapter.ts`, `src/domain/secret-redaction.ts`, security tests |
| Do not expose backup/export wallet MCP tool | Complete | No route/OpenAPI operation exists; contract tests assert allowed operation IDs |
| Do not expose arbitrary contract send | Complete with allowlisted prepare/approval/send only | `viewAelfContract`, `prepareAelfContractWrite`, and `sendAelfContractWrite` are Gateway-curated; raw contract call/send operation IDs remain forbidden. |
| Do not expose unlimited approve | Complete | Approve-like contract methods require `approveCapRaw` or `approveCapHuman`; tests reject missing cap and cap overflow. |
| Do not expose cross-chain/eBridge | Deferred | Follow-up mission 6 |
| Do not default-enable CA register/recover | Complete as default-off governed seam | `src/config/policy.ts`, `src/services/ca-operation-service.ts`, `tests/unit/ca-operation-policy.test.ts`, `tests/integration/ca-operation-prepare-send.test.ts` |
| Do not let agent pass private key/mnemonic/wallet password/raw keystore | Complete | OpenAPI schemas and security tests contain no agent-facing secret inputs |
| Do not expose raw CA recover/guardian mutation | Complete; only Gateway-curated prepare/send operation IDs are exposed | `src/domain/nyxid-catalog-contract.ts`, `tests/contract/nyxid-catalog.test.ts`, `docs/security-review.md` |
| Do not expose bridge/swap/DAO/governance writes | Complete as forbidden catalog boundary | `bridgeAelfCrossChain`, `swapAelfDex`, and DAO/governance operation IDs remain forbidden and unimplemented. |
| Do not expose unbounded/raw audit export | Complete | `exportAelfAuditEvents` requires admin scope, bounded filters and JSONL/CSV public fields only. |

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
| CA provider public-only metadata | Complete | CA provider sanitizer rejects secret-bearing payloads and returns `secretExported:false`. |
| Governed CA recover/guardian policy and approval | Complete | Default-off gates, CRITICAL risk intents, approval events, prepareId-only send, terminal replay, provider missing/failure, and wrong-owner paths are covered in CA operation tests. |
| CA provider execution redaction | Complete | `src/adapters/portkey-ca-adapter.ts` rejects manager keys, guardian secrets, verification codes, provider tokens, raw signed transactions, bearer values, and secret-looking provider output. |
| CA catalog boundary | Complete | Curated CA operation IDs are required; raw recover/guardian/forward-call/import/export operation IDs remain forbidden; both CA send schemas are prepareId-only. |
| Contract view read-only | Complete | View route is allowlisted and does not create tx intent/approval or call signer/broadcast. |
| Contract write approval/idempotency | Complete | `sendAelfContractWrite` accepts only `prepareId`, rejects cross-operation prepare IDs, and duplicate send does not rebroadcast. |
| Logs and audit are redacted | Complete | `src/config/policy.ts`, `src/services/audit-service.ts`, security review |
| Postgres/operator readiness redaction | Complete | `tests/integration/operator-readiness.test.ts`, `tests/security/production-readiness-boundary.test.ts` |
| Portfolio read-only and sanitized | Complete | `tests/integration/portfolio-readonly.test.ts`, `src/services/portfolio-service.ts` |
| Active wallet owner isolation | Complete | `tests/integration/wallet-balance.test.ts`, `src/services/wallet-service.ts` |
| Token list read-only and sanitized | Complete | `tests/integration/portfolio-readonly.test.ts`, `src/services/portfolio-service.ts` |
| Extended AelfScan read-only and bounded | Complete | `tests/integration/explorer-readonly.test.ts`, `src/adapters/aelfscan-adapter.ts`, `src/services/explorer-service.ts` |
| Audit export redacted and bounded | Complete | `tests/integration/admin-audit.test.ts`, `src/services/audit-service.ts`, `src/routes/admin.ts` |
| Preview evidence cannot become send input | Complete | `tests/integration/transfer-prepare-send.test.ts`, `tests/integration/contract-write-prepare-send.test.ts`, `tests/integration/ca-operation-prepare-send.test.ts`, `tests/integration/approval-ui.test.ts` |
| Tx poller non-broadcasting | Complete | `tests/integration/tx-poller.test.ts`, `tests/ops/load-smoke.test.ts` |
| Advanced approval policy pre-intent denial | Complete | `tests/unit/advanced-approval-policy.test.ts`, transfer/contract integration tests |
| Local approval/audit UI secret-safe boundary | Complete | `src/ui/html.ts`, `tests/security/local-ui-boundary.test.ts`, `tests/security/ca-operation-redaction.test.ts`, `tests/contract/openapi.test.ts`, `tests/contract/nyxid-catalog.test.ts` |

## Observability Audit

| Source item | Status | Evidence |
| --- | --- | --- |
| traceId on responses | Complete | `src/plugins/trace.ts`, health/chains and error envelope tests |
| Business audit events | Complete | `src/services/audit-service.ts`, admin audit integration tests |
| Metrics | Complete for in-memory Gateway metrics | `src/plugins/metrics.ts`, `tests/ops/metrics-logging.test.ts` |
| Logs redacted | Complete for configured Pino paths | `src/config/policy.ts`, `src/app.ts`, `docs/security-review.md` |
| EOA runtime diagnostics | Complete with non-sensitive fields only | `src/routes/health.ts`, `tests/integration/health-chains.test.ts` |
| Operator readiness diagnostics | Complete with redacted admin-only status | `src/routes/admin.ts`, `src/services/operator-readiness-service.ts`, `tests/integration/operator-readiness.test.ts` |
| Local admin audit dashboard | Complete with redacted admin-only HTML | `src/routes/admin.ts`, `src/ui/audit-dashboard.ts`, `tests/integration/audit-dashboard.test.ts` |
| Tx lifecycle reconciliation | Complete for existing txIds | `src/services/tx-poller-service.ts`, `src/workers/tx-poller.ts`, `tests/integration/tx-poller.test.ts` |

## Deployment / Production Hardening Audit

| Source item | Status | Evidence |
| --- | --- | --- |
| Local/private Gateway | Complete as default config | `.env.example`, `src/schemas/common.ts`, operator guide |
| Production token fail-fast | Complete | `src/config/env.ts`, `tests/ops/graceful-degradation.test.ts` |
| Real EOA config fail-closed | Complete | `src/config/eoa-runtime.ts`, `tests/unit/eoa-runtime-config.test.ts` |
| SQLite MVP | Complete | `src/db/*`, repository tests |
| Postgres production path | Complete as config-gated readiness path | `GATEWAY_STORAGE_BACKEND=postgres`, `src/db/postgres-client.ts`, repository contract tests, operator rollback docs |
| CI | Complete | `.github/workflows/ci.yml` |
| Secret scanner | Complete and extended to mission 5 contracts/checklists/docs | `scripts/secret-scan.ts`, `tests/security/production-readiness-boundary.test.ts`, `pnpm test:security` |
| Load/smoke tests | Complete for deterministic local smoke/load | `scripts/load-smoke.ts`, `tests/ops/load-smoke.test.ts`, `tests/e2e-readonly/smoke.test.ts` |
| Live tiny-amount write | Manual only | `tests/e2e-write-small-amount/manual-checklist.md`; not run in CI |

## V1/V2 Audit

| Source item | Status | Follow-up |
| --- | --- | --- |
| Live hosted Credential Node registration and NyxID catalog verification | Contract-ready/manual-live-verifiable; hosted proof operator-gated | `docs/nyxid-credential-node-live-checklist.md` evidence template |
| CA wallet registration / recover | Governed CA recover provider seam complete; live mutation evidence operator-gated | Enable only with `PORTKEY_CA_RECOVERY_ENABLED=true` and sanitized operator evidence |
| CA guardian flow | Governed guardian mutation provider seam complete; live mutation evidence operator-gated | Enable only with `PORTKEY_CA_GUARDIAN_MUTATION_ENABLED=true` and sanitized operator evidence |
| Contract view/write allowlist | Complete for Gateway-curated allowlisted view and write prepare/approval/send | Future policy UI/store only if operators need mutable controls |
| Postgres migration | Complete as config-gated readiness path | External live Postgres staging remains operator-gated |
| Local web approval page | Complete | `/approvals/{approvalId}`, `/approvals/{approvalId}/decision`, `src/ui/approval-page.ts`, `tests/integration/approval-ui.test.ts` |
| Local admin audit UI | Complete | `/admin/audit-dashboard`, `src/ui/audit-dashboard.ts`, `tests/integration/audit-dashboard.test.ts` |
| Mobile push approval / public dashboard | Split status | Mobile approval is implemented with controlled live blocked; public/operator dashboard remains deferred |
| Tx poller workers | Complete | Optional default-off reconciliation worker |
| Token/NFT portfolio | Complete | Read-only `getAelfPortfolio`; no swap/bridge/NFT transfer |
| Active wallet switch | Complete | Owner-scoped `setAelfActiveWallet`; metadata only |
| Token list | Complete | Read-only `getAelfTokenList`; no swap/bridge/token transfer |
| Extended AelfScan explorer | Complete | Block/statistics/token/NFT/contract events are read-only and bounded |
| Audit export | Complete | Admin-only `exportAelfAuditEvents`; JSONL/CSV public fields only |
| Transaction preview evidence | Complete | Public `preview` objects on prepare/approval summaries; no raw signed tx/signature |
| Daily/weekly spend limits and address book | Complete | `GATEWAY_ADVANCED_APPROVAL_POLICY_JSON`, persisted spend history, pre-intent denial |
| eBridge / cross-chain | Deferred | Future/operator-gated mission |
| Awaken DEX quote/swap | Deferred | Future/operator-gated mission |
| DAO/governance operations | Deferred | Future/operator-gated mission |
| Hardware wallet / MPC / signer daemon | Deferred | Future/operator-gated mission |

## Mission 7 Acceptance Evidence

| FR | Status | Acceptance evidence |
| --- | --- | --- |
| FR-001 default-off CA recover policy gate | Complete | `src/config/policy.ts`, `src/domain/ca-operation.ts`, `tests/unit/ca-operation-policy.test.ts`, `tests/integration/ca-operation-prepare-send.test.ts` assert disabled recover returns `CA_RECOVERY_DISABLED` and creates no provider call. |
| FR-002 default-off guardian mutation policy gate | Complete | `PORTKEY_CA_GUARDIAN_MUTATION_ENABLED` defaults false; unit/integration tests assert disabled guardian prepare returns `CA_GUARDIAN_MUTATION_DISABLED`. |
| FR-003 CA recover prepare/approval/send | Complete | `src/services/ca-operation-service.ts`, `src/routes/ca-operations.ts`, and CA integration tests cover prepare response, local approval, send with only `prepareId`, txId persistence, and duplicate send without replay. |
| FR-004 guardian mutation prepare/approval/send | Complete | Guardian integration tests cover action validation, approval, prepareId-only send, provider result, and rejection of mutable send fields. |
| FR-005 CA persistence and audit | Complete | `tx_intents` supports `CA_RECOVER` and `CA_GUARDIAN_MUTATION`; audit metadata records wallet, chain, CRITICAL risk, approvalId, txId/status, operationId, and traceId without raw provider payload. |
| FR-006 approval UI CA summary | Complete | `src/ui/approval-page.ts` and `tests/integration/approval-ui.test.ts` render CA recover/guardian operation, chain, CA public metadata, action/target summary, risk, expiry, `prepareId`, `approvalId`, and `payloadHash`. |
| FR-007 curated CA catalog | Complete | `src/domain/nyxid-catalog-contract.ts`, `scripts/verify-nyxid-catalog.ts`, `tests/contract/openapi.test.ts`, and `tests/contract/nyxid-catalog.test.ts` require curated CA operation IDs, forbid raw CA IDs, and validate CA send schemas are `prepareId` only. |
| FR-008 provider redaction and public result normalization | Complete | `src/adapters/portkey-ca-adapter.ts`, CA integration tests, and `tests/security/ca-operation-redaction.test.ts` reject secret-bearing provider responses and normalize public tx results. |
| FR-009 backward compatibility | Complete | Full Vitest suite, contract tests, security tests, lint and build remain green for wallet, transfer, contract write, audit, approval UI and catalog surfaces. |
| FR-010 docs/security/original-plan sync | Complete | This completion audit, `docs/security-review.md`, `docs/nyxid-aelf-gateway-operator-guide.md`, and `scripts/audit-original-plan.ts` cite Mission 7 evidence while preserving live-provider caveats. |

## Mission 8 Acceptance Evidence

| FR | Status | Acceptance evidence |
| --- | --- | --- |
| FR-001 owner-scoped active wallet | Complete | `src/services/wallet-service.ts`, `src/routes/wallets.ts`, and `tests/integration/wallet-balance.test.ts` prove only the owner can set active wallet, exactly one owner-scoped active wallet remains active, and audit records `setAelfActiveWallet`. |
| FR-002 read-only token list | Complete | `src/services/portfolio-service.ts`, `src/routes/portfolio.ts`, and `tests/integration/portfolio-readonly.test.ts` expose `getAelfTokenList` with no tx intent, approval, signer or broadcast side effects. |
| FR-003 AelfScan block detail | Complete | `src/adapters/aelfscan-adapter.ts`, `src/services/explorer-service.ts`, `src/routes/explorer.ts`, and `tests/integration/explorer-readonly.test.ts` expose `getAelfscanBlockDetail` as read-only public chain data. |
| FR-004 AelfScan statistics | Complete | `getAelfscanStatistics` is covered by explorer route/service/schema tests and does not create write-side effects. |
| FR-005 AelfScan token/NFT detail | Complete | `getAelfscanTokenDetail` and `getAelfscanNftDetail` return normalized public data and reject unsafe provider payloads. |
| FR-006 AelfScan contract events | Complete | `listAelfscanContractEvents` supports bounded filters/ranges and rejects inverted or oversized block ranges. |
| FR-007 admin audit export | Complete | `exportAelfAuditEvents` supports JSONL/CSV, requires admin scope, uses bounded filters, exports curated public fields, and redacts unsafe error text. |
| FR-008 public preview evidence | Complete | Transfer, contract write and CA prepare/approval summaries include public `preview`; HTML approval pages render it with shared escaping/redaction; send schemas remain `prepareId` only. |
| FR-009 catalog sync and forbidden V2 IDs | Complete | `src/domain/nyxid-catalog-contract.ts`, `scripts/verify-nyxid-catalog.ts`, and contract tests require Mission 8 operation IDs and keep bridge/swap/DAO/raw signer/import/export/delete/unlimited approve operation IDs forbidden. |
| FR-010 docs/security/original-plan sync | Complete | This completion audit, `docs/security-review.md`, `docs/nyxid-aelf-gateway-operator-guide.md`, and `scripts/audit-original-plan.ts` cite Mission 8 evidence while preserving high-risk operator-gated caveats. |

## Verification Matrix

WP04 / Mission 8 final verification:

```bash
pnpm test
pnpm build
pnpm lint
pnpm test:contract
pnpm test:security
pnpm exec tsx scripts/load-smoke.ts
pnpm exec tsx scripts/verify-nyxid-catalog.ts
pnpm exec tsx scripts/audit-original-plan.ts
```

Expected test evidence:

- Unit: amount, address, approval state, NyxID identity, risk policy, EOA runtime config, Portkey EOA adapter, runtime provider bridge.
- Integration: health/chains, admin audit/export, repositories, operator readiness, tx poller, portfolio/token-list read-only, wallet/balance/active-wallet, extended explorer, transaction result, transfer prepare/send.
- Local UI integration: approval browser page, POST-only approval/deny forms, admin audit dashboard auth, bounded filters, pagination, escaping, and OpenAPI/catalog absence.
- CA integration: default-off recover/guardian gates, prepare/approval/send, provider unavailable/failure, provider secret response rejection, terminal replay, CA approval HTML, dashboard audit metadata, curated operation IDs, raw CA operation ID absence, and prepareId-only CA send schemas.
- Ops: graceful degradation, metrics/logging, deterministic load-smoke.
- E2E readonly: health, chains, wallet list, balance mock, Explorer mock, transaction result mock.
- Security: redaction, keystore boundary, wallet response secret checks, Credential Node boundary, production readiness boundary, local UI boundary, docs/checklist/mission artifact secret scan.
- Contract: OpenAPI operation IDs, Mission 8 required catalog operation IDs, forbidden V2/raw operation IDs, `sendAelfTransfer`, `sendAelfContractWrite`, `sendAelfCaRecover`, and `sendAelfGuardianMutation` request bodies remain safe; local browser UI routes stay out of the agent-facing catalog.
- Manual live: `docs/nyxid-credential-node-live-checklist.md` defines where sanitized hosted NyxID evidence belongs; Mission 7 quickstart and operator guide define sanitized CA recover/guardian evidence. No hosted NyxID, live CA recover/guardian mutation, bridge/swap/DAO execution, or real mainnet write success is claimed without operator evidence.

## Follow-Up Spec Kitty Missions

The source plan contains production and V1/V2 items intentionally outside this mission. They should be handled through separate governed missions:

1. Hosted NyxID Credential Node live evidence capture when operator credentials are available. Commit only sanitized evidence and re-run `pnpm test:security`.
2. Live CA recover/guardian mutation evidence capture and provider wiring hardening, if operators supply credentials and sanitized evidence.
3. Real mainnet tiny-amount transfer/contract write evidence capture, if operators need live funds proof beyond automated mocked/provider-seam evidence.
4. Public/operator dashboard, if operators need workflow beyond the local private Gateway and Mobile decision flow.
5. Cross-chain/eBridge, Awaken DEX, DAO/governance, hardware wallet, MPC, and external signer daemon evaluation.

No untracked MVP or Mission 8 low-risk automation gap remains for the local/private Gateway path with real EOA runtime mode, Credential Node contract-ready integration, CA public wallet profile readiness, governed CA recover/guardian prepare-approval-send provider seams, Gateway-curated contract view/write allowlist, Postgres readiness, operator readiness, tx poller workers, Token/NFT portfolio, active wallet metadata, token list, extended AelfScan read-only routes, bounded audit export, public preview evidence, Daily/weekly spend limits and address book, local web approval page, local admin audit dashboard, deterministic load-smoke, and completion/security/catalog checks. Mission 11 additionally implements NyxID Mobile as the default decision channel while preserving local signing and explicit send. Its exact candidate runtime and controlled live approve/deny/duplicate/restart evidence, plus live hosted/CA/mainnet/provider scenarios, remain external gates and are never inferred from automated tests.

## Mission 9 / v0.2.0 Production Closure Audit

This section supersedes the earlier implementation-status conclusions while preserving them as historical mission evidence.

| Closure requirement | Implementation status | Evidence |
| --- | --- | --- |
| Exact NyxID catalog | Complete | Runtime OpenAPI and `nyxIdRequiredCatalogOperations` contain exactly 38 operationIds; missing, duplicate, unexpected, and forbidden IDs fail closed. |
| Production NyxID identity | Complete, live proof blocked | JWT/JWKS verifies signature, issuer, audience, expiry, subject binding and required scope; admin uses verified `sub` allowlist. Hosted credentials are unavailable. |
| Atomic persistence | Complete | `wallet_provisions`, `ca_auth_sessions`, and `tx_dispatches`; transactional repository APIs; SQLite and real PostgreSQL 16.14 tests. |
| Exactly-once send | Complete | Atomic claim, one signature, encrypted signed-byte/txId journal, same-payload retry, 100-concurrency and five crash points, two-instance Postgres dispatch. |
| Concrete read providers | Complete, live proof blocked | Strict AELF/tDVV node adapter, AelfScan, portfolio/token, contract view, timeout and circuit breaker. Live endpoints are operator-owned. |
| EOA provisioning/write | Complete, live proof blocked | Repository-owned Bun worker over owner-only Unix socket; create, balance, fee, transfer and contract write dispatch. No funded pilot wallet is present. |
| CA provisioning/auth/write | Complete, live proof blocked | Provisioning status, four curated CA auth tools, READY session binding, CA transfer/recover/guardian/manager-forward worker support. No controlled guardian fixture is present. |
| Secret isolation | Complete | Verification code/proof are transient and `writeOnly`; private material and raw signed transactions are forbidden from API, Gateway DB, logs, audit and docs evidence. |
| Release automation | Complete | `pnpm verify:release` covers 17 gates including coverage, exact catalog, completion evidence, dependency policy, load smoke and mandatory real Postgres tests. |
| Live pilot | Blocked | Hosted NyxID, tDVV/AELF credentials/funds/contracts and the 48-hour observation are unavailable; see `docs/v0.2.0-release-evidence.md`. |

The completion checker validates release evidence semantics, not just file existence. Every live surface must have one of `not_run`, `blocked`, `failed`, or `passed` plus a non-placeholder evidence statement. `overall=passed` is rejected unless every local and external surface is `passed`.

Current conclusion: **implementation and local release automation complete; production pilot blocked by explicit external live gates**. This is not a production-ready claim.

## Mission 11 NyxID Mobile Approval Completion Audit

This section supersedes stale statements above that classified Mobile Push approval as an unimplemented future feature. Historical mission evidence remains useful only in its original version context.

### Requirement-To-Evidence Map

| Requirement group | Implementation status | Exact evidence |
| --- | --- | --- |
| FR-001/002 provider abstraction/default | Complete | `tests/contract/approval-provider-contract.test.ts`, `tests/unit/approval-provider-config.test.ts`, `src/config/approval-provider.ts` |
| FR-003/004/005 profile, refresh, owner | Complete; bounded read-only observation pass | `tests/unit/nyxid-approval-session.test.ts`, `tests/security/nyxid-approval-session-boundary.test.ts`, `tests/ops/nyxid-approval-doctor.test.ts`, live evidence |
| FR-006/011 atomic durable delivery | Complete | `tests/integration/approval-atomicity.test.ts`, `tests/integration/external-approval-repository.test.ts`, real-Postgres approval suites |
| FR-007/008 provider request/subject binding | Complete | `tests/provider-contract/nyxid-approval-client.test.ts`, `tests/contract/approval-provider-contract.test.ts` |
| FR-009/010/027 projection and secret boundary | Complete | `tests/unit/approval-projection.test.ts`, `tests/security/nyxid-approval-boundary.test.ts`, `tests/security/redaction.test.ts` |
| FR-012/013 recovery/correlation persistence | Complete | `tests/integration/nyxid-approval-recovery.test.ts`, `tests/integration/external-approval-repository.test.ts` |
| FR-014/015/016/017 decision/send/provider binding | Complete | `tests/integration/nyxid-approval-delivery.test.ts`, `tests/integration/approval-ui.test.ts`, dispatch exactly-once/crash suites |
| FR-018 public optional fields | Automated remediation complete; post-fix live GET not run | `tests/contract/openapi.test.ts`, `tests/integration/runtime-composition.test.ts`, `src/schemas/approval.ts`; production `buildApp` projects optional `provider`, delivery lifecycle status and `externalExpiresAt`; `approvalUrl` is omitted without a validated Web Console URL |
| FR-019/023/024 catalog/send compatibility | Complete | `tests/contract/nyxid-catalog.test.ts`, `pnpm verify:catalog`, `pnpm docs:api:check`; exact 65 operations and `{prepareId}`-only sends |
| FR-020 readiness/doctor | Complete, including authenticated exact-edge contract and sanitized 9/9 candidate-plus-proxy doctor pass | `tests/integration/operator-readiness.test.ts`, `tests/contract/operator-readiness-openapi.test.ts`, `tests/ops/nyxid-approval-doctor.test.ts`, live evidence |
| FR-021/022 stable errors/audit | Complete | provider/client contract tests, `tests/integration/admin-audit.test.ts`, redaction/security suites |
| FR-025/NFR-012 synchronized docs | Complete subject to final docs gates | bilingual READMEs, operator guide, `SECURITY.md`, security review, this audit, checklist/evidence/matrix |
| FR-026 emergency write guard | Complete | `tests/integration/write-mode-completeness.test.ts`; all current mutations fail `WRITES_DISABLED` while reads remain available |
| NFR-001/002/003/008/009 exactly-once/fail-closed/isolation | Complete in automation; controlled live blocked | dispatch concurrency/crash tests, Nyx recovery/delivery tests, security boundary tests, live evidence |
| NFR-004/C-003/C-012 secret and evidence hygiene | Complete | `pnpm secret:scan`, security tests, manual changed-doc review |
| NFR-005/007/011 bounded calls/token safety/load | Complete | provider/session tests, approval delivery/recovery tests, real-Postgres multi-instance and 1,000-row load gates |
| NFR-006 Mobile propagation | Automated complete; live measurement blocked | delivery/poller/send-refresh tests; no human Mobile decision completed during the controlled window |
| NFR-010 strict coverage | Complete | `pnpm test:coverage`, `pnpm verify:approval-coverage`; lines 86.39%, branches 80.63%, all 5 sensitive modules pass |
| C-001/004/005/006/007/008/009/010/011 | Complete | Gateway-only diff, human profile/per-request contracts, explicit fallback, persisted provider binding, expand-only rollback, exact catalog, unchanged mainnet/domain flags |

### Exit Criteria And Release Gates

| Exit criterion | Status | Evidence / blocker |
| --- | --- | --- |
| Bilingual setup/migration/safety equivalence | `PASS` | README semantic review and generated-block sync check |
| Operator setup/readiness/fallback/incident/rollback | `PASS` | Section 14 of the operator guide |
| Optional API fields, stable errors, exact 65 catalog, send compatibility | `PASS` | OpenAPI/catalog tests and synchronized README docs |
| Security/completion/evidence secret hygiene | `PASS` | Final tracked scan covered all 9 WP07-owned docs, including three new artifacts; zero forbidden or secret-looking values found |
| Full automated build/lint/test/contract/provider/security/coverage/catalog/docs/dependency/load/completion | `PASS` | 1316 tests passed/18 skipped; lines 86.39%, branches 80.63%; production projection regression and package gates passed |
| Real-Postgres and aggregate release gate | `PASS` | Repository 6 tests; approval multi-instance 1 test; approval parity/load 28 tests; 1,000-row load; all 20 aggregate stages passed |
| Read-only candidate doctor | `PASS` | Exact private candidate through hosted proxy/Credential Node: `ready`, exit `0`, 9/9 checks, catalog 65, ambiguity 0 |
| Expiry fail-closed | `PASS` | Two controlled Nyx-bound prepares expired without a Mobile decision; original send returned `APPROVAL_EXPIRED`, zero dispatch claims and no signer/broadcaster effect |
| Mobile approve/send, deny, duplicate, restart | `BLOCKED_EXTERNAL` | No human Mobile decision completed; no on-chain write success or duplicate/restart evidence exists |

Overall Mission 11 verdict: **`BLOCKED_EXTERNAL`**. Documentation, automated implementation, and the aggregate release gate pass independently, but the mission must not claim controlled Mobile approve/send, deny, duplicate, restart, or post-remediation live projection success while that evidence is blocked or absent. See `docs/nyxid-mobile-approval-acceptance-matrix.json` for the machine-readable criterion map.

## Mission 15 Production Live-Case Readiness Audit

This section supersedes stale blanket statements that Awaken, TomorrowDAO, or eForest production reads are unavailable. It records shipped implementation/readiness behavior only; it does not claim a production preflight or live write `PASS`.

### Implementation and provider closure

- Curated provider validation requires executable bundle smoke, not import-only checks. Built-runtime execution, URL composition, response normalization, and bounded timeout/abort behavior are implementation gates.
- Provider code defect is not an external prerequisite. Defects are fixed before a typed current-world prerequisite is recorded.
- The production composition exposes 14 explicit typed gates with zero fallback. Unknown case identity, missing typed facts, or provider failure closes the case rather than inventing `READY`.
- Current default typed readiness is `READY` for CORE-01, CORE-02, AWAKEN-01, NFT-02, NFT-03, NFT-05, TOKEN-01, and TOKEN-04. `READY` remains automated/readiness evidence, not live `PASS`.
- Specific current prerequisites are `HARMLESS_CONTRACT` for DAO-01, `ENDPOINT` for DAO-02, `DISPOSABLE_SYMBOL` for NFT-01, `STABLE_QUOTE` for NFT-04, `MAINCHAIN_FUNDING` for TOKEN-02, and `TOKEN_CREATE_SYNC` for TOKEN-03. Exact next actions remain in `docs/live-transaction-acceptance.md`.

### Execution and evidence closure

- Ordinary writes are tDVV-only. Each ordinary case is capped at `0.01 ELF` including fee and the normal aggregate is capped at `2 ELF` including fees.
- TOKEN-02 and TOKEN-03 MainChain purchase/create are excluded from Mission 15. Their visible blocked gates do not authorize funding, approval, prepare, or send.
- `--execute --ack-local-owner --ack-no-mobile` is an explicit decision source, but it still creates a durable same-owner `LOCAL` approval record. The invariant is `prepare -> authenticated same-owner LOCAL approval -> send(prepareId) -> reconciliation`.
- TOKEN-01 verifiedRead is zero-effect evidence: only symbol/status/price fields are public, `effectCount=0`, no transaction reference exists, and Token budget remains `UNAPPROVED`.
- A read `PASS` requires one matching allowlisted typed observation and zero effects. A write `PASS` requires exactly one confirmed effect plus a confirmed txId or AelfScan reference. NOT_RUN rows contain no false evidence.
- Public test wallet addresses are allowed only for an existing schema/verification purpose and are otherwise omitted. Public projection forbids credential/private-key/JWT material, unsigned or signed transaction data, provider raw payload, raw node response, wallet repository fields, private ledger/database values, and local/private absolute paths.

### Release gates and closeout

The Mission 15 release boundary requires focused publisher tests, all contract and security tests, full test/typecheck/build, docs API sync, dependency audit, secret scan, diff hygiene, and deletion-sensitive documentation checks. Public JSON and Markdown must preserve the canonical 14-case order and semantic parity while atomic replacement and owner-only external ledger protections remain intact.

Completion also requires the final write-disabled state: `GATEWAY_WRITE_MODE=disabled`, all domain write flags=false, `GATEWAY_APPROVAL_PROVIDER=nyxid`, and every in-flight result reconciled or quarantined. A stopped process alone is not closure.

Mission 15 audit verdict before controlled production evidence: **implementation/docs gates are reviewable; live outcomes remain whatever the separately published sanitized ledger proves**. No `PASS` is inferred here.
