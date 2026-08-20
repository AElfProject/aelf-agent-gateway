# Security Review: aelf Agent Gateway

**Mission**: missions 2 through 8 plus `9-v0-2-0-production-closure-01KX5E57`
**Scope**: production NyxID JWT/JWKS identity, repository-owned Bun worker, EOA/CA provisioning, CA authorization sessions, NyxID Mobile Approval decision delivery, exactly-once dispatch, atomic SQLite/Postgres persistence, concrete read providers, strict dual-chain routing, emergency write-disable, secret redaction, operator recovery, and the existing governed wallet/read/admin surfaces.

## Verdict

The current implementation is acceptable for a controlled live pilot after its external gates pass. The repository now has a governed Portkey SDK signer boundary through a long-running isolated worker, exact 65-operation catalog, verified production identity, atomic state transitions, durable single-dispatch recovery, concrete providers, and emergency write-disable. The original 38-operation v0.2.0 catalog remains a compatibility subset rather than the current catalog size. Automated security, provider, coverage, concurrency, crash-recovery, and real Postgres tests pass.

No wallet-secret blocker is known in the implemented path. Production release is nevertheless `blocked`, not `passed`: the Mission 11 candidate runtime, controlled Mobile approve/deny/duplicate/restart drills, funded tDVV EOA/CA/guardian/recover/contract drills, one controlled AELF EOA transfer, and the observation windows have not all run. CI does not claim those external outcomes. NyxID Mobile Approval is implemented and automated-testable, but its controlled live write remains `BLOCKED_EXTERNAL`. Public/operator SaaS dashboard, cross-chain/eBridge, hardware wallet, MPC, and external signer daemon remain non-goals or separately governed work.

## Secret Exposure Review

| Surface | Verdict | Evidence |
| --- | --- | --- |
| Agent / prompt surface | Pass | OpenAPI request schemas expose no private key, mnemonic, wallet password, raw keystore, keystore, raw Portkey backup/import, or raw contract send fields. |
| NyxID | Pass with live dependency | NyxID forwards Gateway bearer plus signed identity/delegation JWTs. Production verifies signature, issuer, audience, scope, expiry, and subject binding; wallet signing credentials stay local/private. |
| API responses | Pass | `tests/security/wallet-response-redaction.test.ts`, `tests/security/eoa-keystore-boundary.test.ts`, wallet/balance tests, and OpenAPI contract tests assert public-only responses. |
| Database | Pass | Gateway stores public wallet/provision/auth metadata, intents, dispatch state, and non-sensitive references only. Verification code, guardian proof, private material, raw signed transaction, and worker journal bytes are forbidden. |
| Logs | Pass | `buildLoggerOptions` uses centralized Pino redaction paths from `src/config/policy.ts`, including Authorization, NyxID delegation headers, keystore fields, password source, wallet directory, wallet context path, and secret-like keys. |
| Audit | Pass | `src/services/audit-service.ts` stores redacted hashes and public audit fields. Audit listing/export evidence includes trace IDs and operation status without raw provider payloads. |
| OpenAPI examples / contract | Pass | `tests/contract/openapi.test.ts` and `tests/contract/nyxid-catalog.test.ts` assert forbidden operation IDs are absent, Mission 8 curated operation IDs are present, and `sendAelfTransfer`, `sendAelfContractWrite`, `sendAelfCaRecover`, and `sendAelfGuardianMutation` bodies remain `prepareId` only. |
| Docs and fixtures | Pass | `scripts/secret-scan.ts` scans `.env.example`, docs, manual write checklist, mission 2/3/4/5/6 contracts and mission quickstart/research/data model artifacts, and fixtures, with one named negative fixture allowed. |
| Local HTML UI | Pass | `src/ui/html.ts`, `src/ui/approval-page.ts`, `src/ui/audit-dashboard.ts`, `tests/integration/approval-ui.test.ts`, `tests/integration/audit-dashboard.test.ts`, and `tests/security/local-ui-boundary.test.ts` prove dynamic values are escaped/redacted, external assets are absent, and UI routes do not sign or broadcast. |
| Preview evidence | Pass | Transfer, contract write and CA prepare/approval summaries include public `preview` objects with payload hashes and bounded summaries only; send routes still accept only `prepareId`. |

### Fixture fee-fact boundary

Mission 18 production preflight accepts per-step fee reserves only through `FIXTURE_FEE_FACTS_FILE`. The path must be absolute and outside the repository; the target must be owner-owned, non-symlink, single-link, regular, exact `0600`, and at most 65,536 bytes. Inline content aliases are forbidden. Parsing is closed-schema and requires exactly the 18 reviewed steps, with run/step/chain/request/contract bindings, canonical validity timestamps, signed-int64 raw reserves, and mutually exclusive `BOUNDED_RESERVE`/`ZERO_FEE` proof semantics. The file is reopened for every decision, and typed failures expose neither its private path nor file contents. Missing or drifted facts become `ENDPOINT` before prepare; tests keep prepare, sign, send, and broadcast counts at zero.

Mission 18 production preflight 只通过 `FIXTURE_FEE_FACTS_FILE` 接受逐 step fee reserve。Path 必须是 repository 外的 absolute path；目标必须由当前 owner 持有、非 symlink、single-link、regular、权限精确 `0600`，且不超过 65,536 bytes。禁止 inline content alias。Closed-schema parser 要求精确覆盖 18 个 reviewed step，绑定 run/step/chain/request/contract，使用 canonical validity timestamp、signed-int64 raw reserve，并强制 `BOUNDED_RESERVE`/`ZERO_FEE` 互斥语义。每次决策都重新打开文件；typed failure 不暴露 private path 或内容。缺失或漂移 fact 在 prepare 前映射为 `ENDPOINT`，测试中的 prepare、sign、send、broadcast 计数均保持为零。

## Credential Node Credential Boundary

Credential Node may forward the Gateway HTTP bearer credential plus signed NyxID identity and delegation JWTs. These authenticate the private route and user delegation; none is a wallet signing credential and none may be confused with `PORTKEY_EOA_WALLET_PASSWORD_SOURCE` or worker journal secrets.

Required boundary:

- Gateway bearer credential value stays in the Credential Node local credential store and is injected only into Gateway HTTP requests.
- Production identity/delegation JWTs are verified against configured JWKS, issuer, audience, expiry, subject binding, and required delegation scope. Forged `X-NyxID-User-Id`, role, or scope headers grant no authority.
- Admin authority is derived only from a verified JWT `sub` in `GATEWAY_ADMIN_NYX_USER_IDS`.
- NyxID service configuration records the credential name, such as `GATEWAY_TOKEN_NAME`, not the credential value.
- Wallet signing credentials stay local to the Gateway runtime: wallet password values, private keys, mnemonic material, raw keystore data, signer environment values, backup/import material, and signer internals must not enter NyxID service credentials, MCP client config, evidence, logs, or docs.
- Gateway stays bound to localhost or a private network for live Credential Node mode unless a separate human-approved exception documents the public binding risk.
- Hosted live success must be recorded only through sanitized evidence in `docs/nyxid-credential-node-live-checklist.md`.

Automated evidence:

- WP01 added `src/domain/nyxid-catalog-contract.ts`, `scripts/verify-nyxid-catalog.ts`, and contract tests so the NyxID-visible OpenAPI catalog exposes only approved operation IDs and fails on forbidden signer, backup, import, delete, raw transfer, arbitrary contract, CA recover, or guardian operations.
- WP02 added `src/config/nyxid-credential-node.ts` and `tests/support/credential-node-harness.ts` so local/private Gateway binding, credential-name policy, node-routed requests, missing auth, Gateway unavailable, and bad path failures are deterministic and secret-free.
- WP03 extended `scripts/secret-scan.ts` and added `tests/security/credential-node-boundary.test.ts` so mission 3 docs/contracts, node registration token shapes, node auth token shapes, bearer values, delegation header values, forbidden credential names, and harness evidence are covered.
- WP04 documents the manual live path in `docs/nyxid-aelf-gateway-operator-guide.md` and `docs/nyxid-credential-node-live-checklist.md` without claiming hosted success before evidence exists.
- Mission 4 extends the catalog to `viewAelfContract`, `prepareAelfContractWrite`, and `sendAelfContractWrite`; forbidden raw CA recover, guardian mutation, raw contract call/send, and Portkey CA forward-call operation IDs remain absent.
- Mission 7 extends the catalog to `prepareAelfCaRecover`, `sendAelfCaRecover`, `prepareAelfGuardianMutation`, and `sendAelfGuardianMutation`; raw CA recover/guardian/forward-call/import/export operation IDs remain absent.
- Mission 8 extends the catalog to `setAelfActiveWallet`, `getAelfTokenList`, `getAelfscanBlockDetail`, `getAelfscanStatistics`, `getAelfscanTokenDetail`, `getAelfscanNftDetail`, `listAelfscanContractEvents`, and `exportAelfAuditEvents`; bridge, swap, DAO/governance, unbounded audit export, raw signer, import/export, and delete operation IDs remain absent.

Verdict: Pass for contract-ready and manual-live-verifiable status. Hosted live validation remains pending until an operator records sanitized evidence.

## Portkey SDK Signer Boundary

The real Portkey SDK signer path is implemented in the repository-owned Bun worker behind `src/workers/provider-worker-supervisor.ts` and the owner-only Unix socket protocol.

Evidence:

- `@portkey/eoa-agent-skills` is pinned in `package.json`.
- `@portkey/eoa-agent-skills@1.2.6` and `@portkey/ca-agent-skills@2.3.0` are pinned and bundled through the provider-skills build.
- `PORTKEY_WORKER_MODE=managed|external` uses an absolute local socket and data directory; production fails closed on missing paths or a non-`env:<NAME>` journal key source.
- The socket is owner-only (`0600`). The worker resolves wallet password/journal key sources locally and never returns raw secret or signed transaction bytes.
- Encrypted worker journal records support exact signed-byte retry and transient CA proof recovery. They are excluded from Gateway DB, logs, audit, HTTP, and public worker responses.
- `normalizeWalletResponse`, `normalizeBalanceResponse`, `normalizeFeeResponse`, and `normalizeSignerResponse` reject secret-bearing or malformed provider output before it reaches services, DB, logs, audit, or responses.
- Signer tx IDs must be 64-byte hex transaction IDs. Public tx IDs are allowlisted separately from secret-looking provider output.

Verdict: Pass.

## Local Keystore Review

Evidence:

- `src/config/eoa-runtime.ts` supports explicit `EOA_PROVIDER_MODE=mock|real`.
- Real mode requires absolute `PORTKEY_EOA_WALLET_DIR`, absolute `PORTKEY_EOA_WALLET_CONTEXT_PATH`, and `PORTKEY_EOA_WALLET_PASSWORD_SOURCE=env:<ENV_NAME>`.
- Mock mode remains default for CI and local-safe testing.
- Real mode fails closed when required config or the local password source is missing.
- Health diagnostics show non-sensitive mode/network/configured state only.

Operational requirements:

- Wallet directory should be owner-only, for example permission `700`.
- Wallet context should be owner-only, for example permission `600`.
- The named password env var must come from local secret management and must not be checked into `.env`, docs, NyxID credentials, prompts, or screenshots.
- Backups must be encrypted and operator-controlled.

Verdict: Pass with operator-runbook dependency.

## Write-Path Review

### `prepareAelfTransfer`

Evidence:

- `src/services/transfer-service.ts` validates owner, wallet, chain, address, symbol, amount, risk policy, balance, fee estimate, payload hash, idempotency, and expiration before creating an intent.
- `tests/integration/transfer-prepare-send.test.ts` covers real runtime fee estimation through the app wiring, policy denial, insufficient balance, malformed fee estimate, and idempotency mismatch.

Verdict: Pass.

### `sendAelfTransfer`

Evidence:

- `src/schemas/transfer.ts` and `tests/contract/openapi.test.ts` keep the send body strict and `prepareId` only.
- `src/services/dispatch-service.ts` rejects missing approval, denied approval, expired approval, payload mismatch, wrong owner, and terminal intents before worker dispatch.
- Every send first atomically claims the prepare ID. The worker then prepares/signs once, persists encrypted signed bytes and txId, and submits only that payload.
- Duplicate or concurrent send returns the existing result or `202 SEND_IN_PROGRESS` without a second signature.
- Concurrency, restart, and multi-instance tests prove one txId and one submitted signed transaction.

Verdict: Pass.

### Ambiguous Broadcast Failure

Claim, sign, journal, node acceptance, and DB finalize each have crash-injection coverage. A retry may resubmit only the same encrypted-journal payload; it must never create replacement signed bytes. If node acceptance cannot be determined, the dispatch becomes `UNKNOWN`, `GATEWAY_WRITE_MODE=disabled` is the incident response, and reconciliation is mandatory before further writes.

Verdict: Pass for automated exactly-once behavior; live node-accept crash evidence remains part of the controlled tDVV pilot.

### `prepareAelfContractWrite`

Evidence:

- `src/services/contract-write-service.ts` validates owner, wallet, chain, contract address, method, params, structured allowlist entry, params schema, risk level, approve cap, provider prepare boundary, idempotency, and payload hash before creating a `CONTRACT_WRITE` intent.
- `src/domain/contract-allowlist.ts` rejects wildcard/ambiguous entries, missing approve caps, cap overflow, and params that do not match the allowlist schema.
- `tests/unit/contract-allowlist.test.ts` and `tests/integration/contract-write-prepare-send.test.ts` cover exact allowlist matching, params schema failure before provider calls, approve cap enforcement, and no intent/approval creation for invalid params.

Verdict: Pass.

### `sendAelfContractWrite`

Evidence:

- `src/schemas/contract-write.ts`, `tests/contract/openapi.test.ts`, and `tests/contract/nyxid-catalog.test.ts` keep the send body strict and `prepareId` only.
- `src/services/contract-write-service.ts` rejects missing approval, denied approval, expired approval, wrong owner, payload mismatch, unsupported non-contract operations, terminal non-contract duplicates, and unapproved intents before contract provider invocation.
- `tests/integration/contract-write-prepare-send.test.ts` covers approved send, duplicate send without rebroadcast, pending/denied/expired/wrong-owner/payload-mismatch failures, cross-operation transfer prepareId rejection, provider failure before txId, and no internal provider leakage.

Verdict: Pass.

## Read-Only Boundary Review

Explorer and transaction result paths are read-only:

- `src/services/explorer-service.ts` wraps AelfScan reads and redacts provider payloads.
- `src/services/chain-query-service.ts` wraps aelf node transaction result reads.
- `tests/integration/explorer-readonly.test.ts`, `tests/integration/transaction-result.test.ts`, and `tests/e2e-readonly/smoke.test.ts` assert signer methods are not called for read-only paths.

Verdict: Pass.

## Mission 5 Production Readiness Review

### Postgres Storage Backend

Evidence:

- `src/db/client.ts` selects SQLite by default and requires explicit `GATEWAY_STORAGE_BACKEND=postgres` for Postgres mode.
- Postgres connection string and tuple config are parsed in the storage layer; missing config fails closed.
- Operator readiness redacts Postgres host/database/user values into configured booleans and safe knobs.
- `src/db/migrate.ts` and `src/db/schema.ts` run forbidden secret-column checks for SQLite and Postgres definitions.
- Prepare+approval and approval+intent state changes use one repository transaction. Dispatch claims use DB uniqueness/locking rather than process-local coordination.
- `tests/integration/postgres-repository-contract.test.ts` and `tests/integration/postgres-multi-instance-dispatch.test.ts` passed against PostgreSQL 16.14, including two Gateway instances claiming one dispatch.

Verdict: Pass for production storage readiness. Release CI must provide real Postgres and may not skip these tests.

### Tx Poller

Evidence:

- `src/services/tx-poller-service.ts` reads only existing `SENT` / `TX_PENDING` intents with `txId`.
- `src/workers/tx-poller.ts` is default-off through `TX_POLLER_ENABLED=false`.
- Poller updates status only to `TX_PENDING`, `CONFIRMED`, or `FAILED`; it has no signer, approval, or broadcast dependency.
- `tests/integration/tx-poller.test.ts` and `tests/ops/load-smoke.test.ts` cover idempotency and non-broadcasting.

Verdict: Pass.

### Operator Readiness

Evidence:

- `GET /admin/operator-readiness` requires a verified JWT subject in the local admin allowlist.
- Response covers storage, audit, approvals, poller, and catalog status with redacted values only.
- `src/domain/nyxid-catalog-contract.ts` keeps operator mutation/config operation IDs such as `runAelfTxPoller`, `configureAelfPolicy`, and `configureAelfStorage` forbidden from the agent-facing catalog.
- `tests/integration/operator-readiness.test.ts` covers auth, redaction, and status shape.

Verdict: Pass.

### Portfolio Read-Only

Evidence:

- `getAelfPortfolio` remains an owner-scoped read operation in the exact catalog.
- `src/services/portfolio-service.ts` returns public token/NFT holdings through a concrete Portkey asset provider with timeout and circuit breaker.
- Portfolio calls do not create tx intents or approvals and do not call signer/broadcast providers.
- Unsafe provider payloads fail closed.
- `tests/integration/portfolio-readonly.test.ts` and `tests/security/production-readiness-boundary.test.ts` cover read-only behavior, catalog boundaries, and raw portfolio forbidden operation IDs.

Verdict: Pass.

### Mission 8 Read-Only, Export And Preview Boundary

Evidence:

- `setAelfActiveWallet` mutates only owner-scoped Gateway wallet metadata and does not create tx intents, approvals, signatures, broadcasts, or on-chain state changes.
- `getAelfTokenList` is owner-scoped and read-only. It shares provider sanitization with portfolio and does not call signer/broadcast paths.
- `getAelfscanBlockDetail`, `getAelfscanStatistics`, `getAelfscanTokenDetail`, `getAelfscanNftDetail`, and `listAelfscanContractEvents` are read-only AelfScan adapter calls. Contract event query limits and block ranges are bounded, and provider unavailable/unsafe payloads fail closed.
- `exportAelfAuditEvents` is admin-only, requires bounded filters, supports JSONL/CSV, and emits curated public fields only. It does not export request/response hashes, NyxID delegation tokens, bearer values, DSNs, wallet signing credentials, provider internals, or raw signed transactions.
- Transfer, contract write and CA prepare/approval responses include `preview` evidence with operation, chain, payload hash, risk, expiry and public summary. The preview is review evidence only and is never accepted by send routes.
- `tests/integration/wallet-balance.test.ts`, `tests/integration/portfolio-readonly.test.ts`, `tests/integration/explorer-readonly.test.ts`, `tests/integration/admin-audit.test.ts`, `tests/integration/approval-ui.test.ts`, `tests/security/local-ui-boundary.test.ts`, `tests/security/ca-operation-redaction.test.ts`, `tests/contract/openapi.test.ts`, and `tests/contract/nyxid-catalog.test.ts` cover the Mission 8 boundary.

Verdict: Pass for low-risk active-wallet metadata, read-only explorer/token surfaces, bounded admin export, and approval preview evidence. High-risk funds paths remain operator-gated and still require explicit prepare/approve/send controls.

### Advanced Approval Policy

Evidence:

- `GATEWAY_ADVANCED_APPROVAL_POLICY_JSON` config parses address book, spend caps, and operation caps.
- Deny list wins; allow list rejects unknown targets; invalid policy fails closed.
- Transfer and contract write prepare evaluate policy before tx intent and approval creation.
- Spend history uses repository-backed tx intent sums with UTC day/week windows.
- `tests/unit/advanced-approval-policy.test.ts`, transfer/contract integration tests, and `tests/ops/load-smoke.test.ts` cover policy denial, cap enforcement, and no intent/approval creation.

Verdict: Pass. Passing advanced approval policy does not bypass human approval.

## Mission 7 CA Recover And Guardian Boundary Review

CA recover and guardian mutation are implemented only as Gateway-curated, default-off, human-approved operations:

- `src/adapters/portkey-ca-adapter.ts` throws `CA_WALLET_DISABLED` unless `PORTKEY_CA_ENABLED=true`.
- CA wallet creation returns public metadata only and rejects provider responses containing manager keys, guardian secrets, wallet passwords, private keys, mnemonic material, raw keystore data, bearer values, delegation tokens, or secret-looking values.
- `PORTKEY_CA_RECOVERY_ENABLED=false` and `PORTKEY_CA_GUARDIAN_MUTATION_ENABLED=false` keep recover and guardian mutation disabled by default.
- `prepareAelfCaRecover` and `prepareAelfGuardianMutation` create CRITICAL tx intents, immutable public payload hashes, local approval events, and public summaries only.
- `sendAelfCaRecover` and `sendAelfGuardianMutation` accept only `prepareId`, require approved non-expired approval events, and do not let agents replace manager, guardian, CA, raw signed transaction, or provider payload fields after approval.
- `src/ui/approval-page.ts` renders CA recover/guardian summaries through the same escape/redaction helpers as transfer and contract write approvals.
- `src/services/audit-service.ts` and admin dashboard rows carry wallet, chain, risk, approvalId, txId/status, operationId, and traceId without raw request/response payload.
- `tests/integration/ca-operation-prepare-send.test.ts`, `tests/integration/approval-ui.test.ts`, `tests/security/ca-operation-redaction.test.ts`, and `tests/contract/nyxid-catalog.test.ts` cover disabled gates, provider missing/failure, approval, send, terminal replay, UI redaction, provider secret rejection, curated IDs, and prepareId-only send schemas.

Verdict: Pass for governed CA recover/guardian Gateway support. Live hosted/mainnet CA mutation evidence remains operator-gated and must be recorded only as sanitized public evidence.

## Contract View Boundary Review

Evidence:

- `viewAelfContract` is read-only and allowlisted through exact chain/contract/method/methodType checks.
- `tests/integration/contract-allowlist-flow.test.ts` asserts view calls do not create tx intents or approval events and do not call signer/write provider paths.
- Provider output is redacted before returning to the agent.

Verdict: Pass.

## Mission 6 Local UI Boundary Review

### Local Approval Browser Page

Evidence:

- `GET /approvals/{approvalId}` preserves JSON compatibility by default and renders HTML only for explicit `Accept: text/html`.
- `src/ui/approval-page.ts` renders transfer, contract write and CA approval summaries plus Mission 8 preview evidence through shared escaping/redaction helpers from `src/ui/html.ts`.
- Browser decisions use POST-only `/approvals/{approvalId}/decision?decision=approve|deny` and delegate to the existing `ApprovalService` state machine.
- The approval page does not invoke signer or broadcast providers; send still requires the existing `sendAelfTransfer` or `sendAelfContractWrite` route with `prepareId`.
- `tests/integration/approval-ui.test.ts` covers JSON compatibility, owner auth, escaping, transfer page fields, contract write evidence, terminal approval form removal, and no signing during form decisions.

Verdict: Pass.

### Admin Audit Dashboard

Evidence:

- `GET /admin/audit-dashboard` requires a verified admin subject and is read-only.
- Dashboard query accepts only bounded `limit`, `offset`, `status`, `operationId`, and `walletId`; malformed or unknown query keys fail closed.
- `src/ui/audit-dashboard.ts` renders the original-plan audit columns: time, user, agent/session, operation, wallet, chain, amount, risk, approval, tx ID, status, and trace ID.
- Amount and approval cells render safe placeholders until the audit event schema carries those fields; raw request/response hashes and provider internals are not rendered.
- `tests/integration/audit-dashboard.test.ts` covers auth, escaping, defensive local HTML headers, filters, pagination, invalid query rejection, and no OpenAPI operationId.

Verdict: Pass.

### Agent Catalog And UI Boundary

Evidence:

- `src/domain/nyxid-catalog-contract.ts` forbids local UI operation IDs including `getAelfApprovalPage`, `decideAelfApprovalFromPage`, `getAelfAuditDashboard`, `renderAelfApprovalUi`, and `renderAelfAuditUi`.
- `tests/contract/openapi.test.ts`, `tests/contract/nyxid-catalog.test.ts`, and `scripts/verify-nyxid-catalog.ts` verify local browser UI routes stay out of the NyxID agent-facing catalog.
- `tests/security/local-ui-boundary.test.ts` injects secret-looking approval/audit values and verifies HTML redaction, escaping, offline/no external asset behavior, and no signer/broadcast side effects.

Verdict: Pass.

## Mission 9 Production Closure Threat Review

| Threat | Control | Evidence |
| --- | --- | --- |
| Forged NyxID identity/admin | JWT/JWKS verification of signature, issuer, audience, expiry, subject binding and delegation scope; admin uses verified `sub` allowlist only | `tests/security/nyxid-jwt-boundary.test.ts`, identity config/unit tests |
| Duplicate on-chain effect | Atomic dispatch claim, deterministic txId, encrypted signed-byte journal, same-payload retry, `UNKNOWN` reconciliation | dispatch concurrency/crash tests and real Postgres multi-instance test |
| CA code/proof disclosure | `verificationCode` is `writeOnly`; code/proof are transient worker inputs and forbidden from Gateway DB/log/audit/response | CA auth integration, repository contract and redaction tests |
| Worker compromise expansion | Long-running Bun process isolated behind absolute owner-only Unix socket; journal key comes from local env source | provider-worker config, protocol and security tests |
| AELF/tDVV wrong-chain routing | Distinct URLs and `AELF_NODE_ROUTING_MODE=strict`; deprecated single URL requires explicit legacy proxy mode | chain routing config and provider contract tests |
| Provider outage or malicious payload | Concrete read adapters apply timeout, circuit breaker, schema normalization and secret rejection | provider contract tests and redaction suite |
| Emergency unsafe writes | `GATEWAY_WRITE_MODE=disabled` blocks new write work; rollback drains `tx_dispatches` and preserves expand-only DB state | write-mode tests and Operator Guide |
| Catalog privilege expansion | Exact allowlist of 65 operationIds, prepareId-only sends, and forbidden Nyx management/token/generic/signer tools | OpenAPI and exact catalog contract tests |

North Star is `duplicate_onchain_effect_total = 0`. Release guardrails are `dispatch_unknown_total = 0`, exact catalog readiness `65/65`, approval ambiguity `0`, unauthorized signer/broadcaster calls `0`, and secret findings `0`. Automated evidence and live evidence are independent; a file, fixture, or screenshot cannot promote an unexecuted live surface to `PASS`.

## Mission 11 NyxID Mobile Approval Security Review

### Boundary Verdict

| Evidence class | Status | Security conclusion |
| --- | --- | --- |
| Provider/config/session/delivery/send automated contracts | `PASS` | Approved WP01-WP06 implementation keeps Nyx outside signer/dispatch internals, defaults new approvals to `NYXID`, preserves stored provider binding, and fails closed |
| Doctor authenticated-edge boundary | `PASS` | Exact fixed-suffix or legacy root source is mutually exclusive and validation rejects redirects/credentials/query/fragment/templates; tests prove direct bearer-only JWT/trusted-header access fails while an identity-injecting proxy succeeds |
| Read-only profile/session/owner/Push observation | `PASS` | Dedicated profile safety, refreshable human session, same-owner binding, and required Push were operator-verified with bounded sanitized results |
| Candidate worker/poller/catalog/ambiguity doctor checks | `PASS` | Exact private candidate reached through hosted proxy/Credential Node routing; read-only doctor returned `ready`/exit `0`, all 9 checks passed, catalog was 65 and ambiguity was 0 |
| Production approval projection remediation | `PASS` automated / live rerun `NOT_RUN` | Acceptance found the live candidate omitted optional delivery fields; approved `buildApp` composition and deletion-test regression now cover provider/status/expiry, private-correlation omission, and absent `approvalUrl` without a configured Web Console URL |
| Controlled expiry fail-closed | `PASS` | Two delivered Nyx-bound prepares expired without a Mobile decision; original send returned `APPROVAL_EXPIRED`, no tx result, zero dispatch claims, and no signer/broadcaster effect |
| Mobile approve/deny/duplicate/restart write scenarios | `BLOCKED_EXTERNAL` | No human decision completed and no on-chain tDVV write occurred; no signer/broadcaster success is claimed |
| Mainnet and multi-host shared-profile scenarios | `NOT_RUN` | Forbidden/out of scope for this mission, not remediation paths |

Overall Mission 11 security verdict: **automated boundary implemented; controlled live release remains `BLOCKED_EXTERNAL`**. This is not a production-ready or live-write pass.

Compatibility audit label: `Mobile push approval`. It is implemented in Mission 11; only the controlled live acceptance is blocked.

### Decision Channel And Signer Isolation

- NyxID receives only a versioned, size-bounded, operation-specific public projection and returns a sanitized decision. It receives no wallet secret, signer input, raw transaction, signature, or signed bytes.
- Mobile Approve changes authorization state only. The same verified owner must send the original `{prepareId}`; Gateway refreshes status before the durable dispatch claim, and only the local signer may sign.
- Local HTML/JSON decisions return `APPROVAL_EXTERNALLY_MANAGED` for Nyx-bound approvals. Provider outage, invalid session, owner mismatch, missing Push, unknown/malformed status, expiry, and `AMBIGUOUS` never fall back to local.
- Existing approvals retain persisted provider binding. An explicit switch to `local` applies only to approvals created afterward and cannot reinterpret a Nyx-bound row.

### Sensitive Human Profile And Evidence

- The dedicated human profile is owner-only local state. Directory and token/metadata file ownership, regular-file/no-symlink shape, and `0700`/`0600` permission bounds are verified before use.
- Token values and profile contents are forbidden in environment aliases. Public responses may expose optional `provider`, delivery lifecycle status, and external expiry. A sanitized `approvalUrl` is exposed only when a validated Web Console URL is configured; otherwise it is omitted.
- Evidence forbids personal paths, owner/approval/prepare/external-request IDs, addresses, DSNs, tokens, Authorization headers, device metadata, raw JSON, provider payloads/projections, signatures, and signed bytes.
- Stable errors use the existing Trace ID envelope and omit raw upstream body, request URL/query, credentials, owner, and external request identifiers.

### Fail-Closed Incident And Rollback

Any uncertainty disables writes while preserving read-only health/docs/catalog access. Operators preserve database, audit, Trace, delivery leases, dispatch claims, and encrypted journal evidence; they never guess a correlation, create a replacement intent, or locally approve a Nyx-bound row. Rollback preserves expand-only data and the dedicated profile. A previous binary may start only in explicit local plus read-only/disabled-write mode and must never run concurrently after Nyx-bound rows exist.

## Mission 15 Production Live-Case Security Review

### Provider trust boundary

Provider code defect is not an external prerequisite. Executable-bundle, URL composition, response-shape, or adapter normalization defects fail the implementation gate and are fixed before a typed current-world prerequisite can be recorded. Provider responses are normalized through closed facts and public DTOs; provider raw payload is never published, logged as evidence, or copied into operator documentation.

Only curated production provider reads are used for readiness. Secret-shaped or unknown provider fields fail closed. No credential, Authorization/JWT value, private key, mnemonic, signer input, unsigned or signed transaction, raw node response, wallet repository field, private ledger/database value, or local/private absolute path crosses the public evidence boundary.

### Decision, signer, and chain isolation

The acknowledged CLI is a same-owner LOCAL decision source: `--execute --ack-local-owner --ack-no-mobile` still creates a durable same-owner `LOCAL` approval record for the immutable prepared projection. The enforced sequence is `prepare -> authenticated same-owner LOCAL approval -> send(prepareId) -> reconciliation`. No Mobile delivery or extra local UI action participates, and the local signer remains isolated behind the approved dispatch.

Ordinary writes are tDVV-only, use at most `0.01 ELF` per case including fees, and share the `2 ELF` normal aggregate cap. TOKEN-02 and TOKEN-03 MainChain purchase/create are excluded from Mission 15. MainChain funding, quote availability, or runtime capability never widens the mission scope.

The runtime permits one enabled domain at a time. A second domain, degraded readiness, cap drift, contract/provider drift, unexpected allowance, `UNKNOWN`, or a sanitizer finding stops new writes. Dispatch ownership and idempotency ensure duplicate send does not create a second effect; unresolved outcomes are reconciled or quarantined rather than replaced.

### Public evidence minimization

TOKEN-01 verifiedRead is zero-effect evidence and exposes only allowlisted quote symbol/status/price fields. A write `PASS` requires exactly one confirmed effect and a confirmed txId or AelfScan reference. Public test wallet addresses are allowed only when an existing schema and verification purpose require one; the current evidence schema omits them by minimization. Automated, provider-contract, readiness, build, doctor, or preflight results cannot establish live `PASS`.

Final closure requires the final write-disabled state: `GATEWAY_WRITE_MODE=disabled`, all domain write flags=false, `GATEWAY_APPROVAL_PROVIDER=nyxid`, no unresolved dispatch outside quarantine, and security/publication gates passing.

## Operational Security Gates

Required verification matrix:

```bash
pnpm test
pnpm build
pnpm lint
pnpm test:contract
pnpm test:security
pnpm test:provider
pnpm test:coverage
pnpm verify:completion
pnpm verify:catalog
pnpm audit:dependencies
GATEWAY_POSTGRES_TEST_DSN=postgresql://... pnpm verify:release
```

`pnpm test:security` includes:

- `scripts/secret-scan.ts`
- `tests/security/redaction.test.ts`
- `tests/security/wallet-response-redaction.test.ts`
- `tests/security/credential-node-boundary.test.ts`
- `tests/security/production-readiness-boundary.test.ts`
- `tests/security/local-ui-boundary.test.ts`
- `tests/security/ca-operation-redaction.test.ts`
- secret hygiene checks in `tests/integration/health-chains.test.ts`

## Follow-Up Security Work

The following must be separate governed missions before broader production use:

1. Complete hosted NyxID JWT/delegation evidence when an operator account and Credential Node credentials are available.
2. Complete funded tDVV EOA, CA, guardian, recover, contract, crash-injection, and 48-hour observation evidence.
3. Complete AELF read coverage and one approved EOA tiny transfer. Mainnet CA/contract write is not a v0.2.0 pilot gate.
4. Public/operator dashboard, if needed beyond the local private Gateway and Mobile decision flow.
5. Operator-gated cross-chain/eBridge, Awaken DEX, DAO/governance, hardware wallet, MPC, and external signer daemon evaluation.
