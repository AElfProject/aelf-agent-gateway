# Implementation Plan: NyxID Mobile Approval Integration

**Branch**: `codex/11-nyxid-mobile-approval`  
**Date**: 2026-08-04  
**Spec**: `kitty-specs/11-nyxid-mobile-approval-01KZ630N/spec.md`  
**Input**: Confirmed option 2, Gateway-only implementation, and NyxID source audit at `bf484f3`, revalidated against `31f7fc2` on 2026-08-05

## Summary / 摘要

Implement a Gateway-owned Approval Provider layer that makes NyxID Tool Approval and Mobile Push the default human decision channel for every governed write. Preparation stores a versioned, allowlisted projection and a durable external-delivery outbox in the same transaction as the immutable intent and local approval. A dedicated NyxID human CLI profile creates and polls the external request; a verified terminal decision updates local approval state atomically. Send remains `{prepareId}` only, refreshes Nyx status before dispatch claim, and reuses the existing signer, encrypted journal, and exactly-once dispatch unchanged.

实现 Gateway-owned Approval Provider：默认通过 NyxID Tool Approval + Mobile Push 获得人工决定。Prepare 在同一 transaction 中保存 immutable intent、local approval、脱敏 projection 和 durable delivery outbox；专用 NyxID human CLI profile 负责 create/poll；外部 terminal decision 原子映射回本地 approval。Send 仍只接受 `{prepareId}`，在 dispatch claim 前刷新状态，原有 signer、加密 journal 与 exactly-once dispatch 不变。

## Engineering Alignment / 工程对齐

- **Invariant**: NyxID only records a human decision. It never receives a wallet secret, signer input, raw provider payload, or signed transaction.
- **Authorization**: A decision is valid only for the persisted provider, verified owner, local approval, typed `ApprovalSubject`, projection/authorization digest, and effective expiry. Current writes use `TX_INTENT(subjectId=prepareId)` plus a canonical approval binding hash over subject, operation, immutable payload hash, projection version, and projection hash.
- **Atomicity**: Local intent + approval + delivery are created together; external decision + local approval + intent are finalized together.
- **Execution**: Mobile Approve does not broadcast. The owner-scoped agent still calls the original send route.
- **Failure posture**: Unavailable, unauthorized, expired, malformed, or ambiguous Nyx state blocks signing and never silently enables local approval.
- **Compatibility**: Existing prepare/send paths and exact 65-operation catalog stay unchanged; approval responses receive optional fields only.

## Technical Context

**Language/Version**: TypeScript 5.9 on Node.js 20+; Bun 1.x remains limited to the existing signer worker  
**Primary Dependencies**: Fastify 5, Zod 4, Drizzle ORM 0.45, `jose` 6, Node `fetch`/AbortSignal, existing SQLite/Postgres clients; no Nyx SDK dependency  
**Storage**: Existing SQLite and PostgreSQL repositories plus expand-only `approval_events.provider` and `external_approval_deliveries`  
**Testing**: Vitest ATDD/TDD, fake Nyx HTTP provider contracts, SQLite/real-Postgres repository tests, multi-instance leases, crash failpoints, security scans, exact catalog/docs checks, and controlled Nyx Mobile live acceptance  
**Target Platform**: Local/private Linux or macOS host with outbound HTTPS to hosted/self-hosted NyxID  
**Project Type**: Single Fastify TypeScript service with existing isolated local signer worker  
**Performance Goals**: Healthy external decision propagation p95 <=10s; bounded 5s external calls; at most one leased attempt per delivery; 1,000 pending rows processed without unbounded concurrency  
**Constraints**: Gateway repo only; one Nyx owner/session per deployment; no automatic fallback; no create idempotency from Nyx; no signer/worker protocol change; no token material in DB/log/audit/API/docs  
**Scale/Scope**: All existing governed writes across transfer, contract, CA, Awaken, DAO, and NFT; existing 65-operation agent catalog remains exact

## Architecture Decisions / 架构决策

### ADR-01: Approval Provider Strategy

Routes and write services depend on a provider-independent approval coordinator. `LocalApprovalProvider` preserves the existing browser/JSON decision path. `NyxIdApprovalProvider` owns projection delivery and decision refresh. Persisted provider binding, not current environment configuration, selects behavior for an existing approval.

**Reason**: Strategy plus dependency inversion keeps Nyx integration out of domain writes and avoids an authorization downgrade when configuration changes.

### ADR-02: Transactional Outbox and Leased Worker

`external_approval_deliveries` is inserted with the intent and approval. A background worker claims rows through the repository, commits the lease, then performs create/recovery/poll HTTP outside the transaction. Leases and retry scheduling work identically on SQLite and Postgres.

**Reason**: Gateway DB and Nyx HTTP cannot be one transaction. A durable outbox gives restartability and cross-instance single ownership.

### ADR-03: Dedicated Human Session Adapter

The Nyx provider reads a dedicated named CLI profile. It validates regular files, ownership, permissions, limits, and base URL policy; refreshes the rotating token pair under a profile lock; then calls Nyx's authenticated current-user endpoint to prove the session owner. The result must equal the incoming verified Nyx identity `sub`.

**Reason**: Nyx approval create is human-only. The current-user call avoids trusting a stale profile `user_id` or assuming human and delegation JWT audiences are identical.

### ADR-04: Versioned Allowlisted Projection

An operation projector registry creates `ApprovalProjectionV1` from stored immutable data. Each projector declares allowed public fields and limits. The provider receives only canonical serialized projection, never a generic intent/request/provider dump.

**Reason**: Nyx persists and renders tool arguments, so outbound payload is a disclosure boundary.

### ADR-05: Deterministic Correlation and Ambiguity Quarantine

Nyx receives curated `tool_name` and exact `tool_call_id=ApprovalSubject.subjectId`. Current governed writes therefore remain `tool_call_id=prepareId`; the provider boundary does not assume that every future approval subject is a transaction intent. When create outcome is uncertain, recovery scans bounded owner history. A unique compatible match is adopted; no match may retry after lease/backoff; multiple matches become terminal `AMBIGUOUS` for operator action.

**Reason**: Current Nyx tool create generates its own unique idempotency key. A typed subject prevents future bounded workflows from impersonating a transaction intent or requiring a second approval pipeline, while exact correlation still prevents inference from uncertain evidence.

### ADR-06: Local Approval Remains the Dispatch Gate

The Nyx poller/send guard converts a verified terminal external status through a UoW operation that updates delivery, approval, and intent together. Dispatch still checks the local immutable intent and claims `tx_dispatches` exactly once. The signer worker is unaware of NyxID.

**Reason**: One durable authorization gate preserves current recovery and exactly-once guarantees.

### ADR-07: Poller Plus Send-Time Refresh

The worker provides normal propagation. Every Nyx-bound send performs one bounded human-detail decision refresh before dispatch claim. Circuit-open or timeout responses remain retriable approval errors and cannot call the signer.

**Reason**: A poller alone can lag; direct refresh alone gives poor UX and load spikes. Both paths share one coordinator and transition logic.

## Component Boundaries / 组件边界

```text
Fastify routes / governed write services
                  |
                  v
       ApprovalCoordinator (application)
          |                    |
          v                    v
 ApprovalProvider port    ApprovalProjectionRegistry
    |           |                    |
    v           v                    v
 local        nyxid              domain policies
                 |
                 v
 NyxApprovalSession + NyxApprovalHttpClient (infrastructure)
                 |
                 v
       NyxID existing HTTP API

Repositories/UoW <-> external_approval_deliveries
       |
       +-> ApprovalDeliveryWorker / recovery / poll
       |
       +-> DispatchService authorization guard -> existing signer worker
```

Boundary rules:

- Domain projector/state modules do not import Fastify, filesystem, HTTP, or database clients.
- The HTTP adapter receives a fully validated projection; it cannot read wallet/intent repositories.
- Session adapter owns profile secrets; callers receive verified subject and sanitized capability results only.
- Repositories do not call Nyx. Workers commit claims before any external call.
- Signer/worker modules do not import approval provider, Nyx adapter, profile, or token modules.
- Local and Nyx providers share status/error contracts but not mutable state.

## Outbound Nyx Contract / Nyx 出站契约

Pinned provider contract: `ChronoAIProject/NyxID@bf484f3`, with no relevant approval/session/notification/users API diff through `31f7fc2`.

| Purpose | Method and path | Request/response use |
| --- | --- | --- |
| Prove session owner | `GET /api/v1/users/me` | Use server-verified user ID; do not trust profile cache alone |
| Refresh session | `POST /api/v1/auth/refresh` | Send refresh token in body; atomically replace returned access/refresh pair |
| Check Push readiness | `GET /api/v1/notifications/settings` | Require `push_enabled=true` and `push_device_count>0` by default |
| Create Tool Approval | `POST /api/v1/approvals/requests` | Per-request, destructive, curated tool name, `tool_call_id=subjectId` (`prepareId` for current `TX_INTENT`), canonical arguments |
| Recover correlation | `GET /api/v1/approvals/requests?status=...&page=...&per_page=...` | Bounded page scan; exact owner/session plus tool call/name match |
| Poll decision with human session | `GET /api/v1/approvals/requests/{id}` | Validate exact response ID, known status, and valid expiry; discard unrelated detail fields |

The separate `GET /api/v1/approvals/requests/{id}/status` route is delegated/service-account only and rejects a session-authenticated caller. No Gateway feature requires a new Nyx endpoint, callback, delegated create scope, caller-supplied Nyx idempotency key, or Nyx code change.

## Internal and Public API Contract / 内部与公共接口

- Existing write prepare requests, responses, paths, and operation IDs remain compatible.
- Existing send body remains exactly `{prepareId}` with `additionalProperties:false`.
- Approval summary adds optional `provider`, `deliveryStatus`, `externalExpiresAt`, and safe `approvalUrl` fields.
- `POST /approvals/{approvalId}` and the local HTML form return `APPROVAL_EXTERNALLY_MANAGED` for a Nyx-bound approval.
- No API accepts `nyxRequestId`, external status, approval projection, decision channel, token, or mutable send payload from an agent.
- No Nyx session/admin operation is added to the agent-facing catalog.

The detailed port, status, error, and schema contract is frozen in `contracts/nyxid-approval-adapter-contract.md`.

## Persistence and State / 持久化与状态

1. Add `approval_events.provider` with `LOCAL` as the migration value for existing rows.
2. Add `external_approval_deliveries` using the fields, indexes, checks, and lifecycles in `data-model.md`, including immutable `subject_type`, `subject_id`, and `authorization_hash` correlation. Mission 11 creates only `TX_INTENT` rows.
3. Extend SQLite/Postgres UoW to create intent + approval + optional delivery atomically.
4. Add atomic lease claim, delivery result, retry, ambiguity, and terminal external-decision operations.
5. Send authorization loads owner-scoped approval/delivery evidence before `tx_dispatches` claim.

The effective expiry is `min(local approval expiry, Nyx expiry)`. `PENDING` is the only non-terminal external decision. Unknown/malformed/network states are retry evidence, not approval states.

## Configuration / 配置

| Variable | Default | Validation and behavior |
| --- | --- | --- |
| `GATEWAY_APPROVAL_PROVIDER` | `nyxid` | Exact `nyxid|local`; invalid value fails startup |
| `NYXID_APPROVAL_BASE_URL` | profile `base_url` | HTTPS required except loopback development; credentials/query/fragment rejected |
| `NYXID_APPROVAL_PROFILE_DIR` | `~/.nyxid/profiles/aelf-gateway-approval` | Dedicated owner-only directory; no symlink or weak-permission token files |
| `NYXID_APPROVAL_REQUIRE_PUSH` | `true` | Missing Push/device degrades write readiness and blocks Nyx prepare |
| `NYXID_APPROVAL_TIMEOUT_MS` | `5000` | Bounded `1000..15000` |
| `NYXID_APPROVAL_POLL_INTERVAL_MS` | `5000` | Bounded `1000..60000` |
| `NYXID_APPROVAL_POLL_BATCH_SIZE` | `50` | Bounded `1..100` |
| `NYXID_APPROVAL_RECOVERY_PAGE_LIMIT` | `5` | Bounded `1..20` |
| `NYXID_APPROVAL_CIRCUIT_FAILURE_THRESHOLD` | `5` | Bounded `1..50` |
| `NYXID_APPROVAL_CIRCUIT_OPEN_MS` | `30000` | Bounded `1000..300000` |

No access token, refresh token, device token, or profile file content is accepted through env beyond the profile directory selector.

## Project Structure

```text
src/
├── adapters/
│   ├── nyxid-approval-client.ts
│   └── nyxid-approval-session.ts
├── config/
│   └── approval-provider.ts
├── db/
│   ├── repositories/external-approval-delivery-repository.ts
│   ├── schema.ts
│   ├── migrate.ts
│   ├── postgres-client.ts
│   └── unit-of-work.ts
├── domain/
│   ├── approval-provider.ts
│   ├── approval-projection.ts
│   └── external-approval.ts
├── services/
│   ├── approval-coordinator.ts
│   ├── approval-delivery-service.ts
│   ├── approval-service.ts
│   └── dispatch-service.ts
├── workers/
│   └── approval-delivery-worker.ts
└── app.ts

scripts/
└── nyxid-approval-doctor.ts

tests/
├── contract/
├── integration/
├── ops/
├── provider-contract/
├── security/
└── unit/
```

**Structure Decision**: Retain the current service and repository/UoW layout. Add one narrow outbound adapter group, one domain policy group, one repository, and one background worker. The signer worker and provider skill packages remain untouched.

## Charter Check

| Gate | Result | Evidence / action |
| --- | --- | --- |
| Explicit component boundaries | PASS | Provider port, session adapter, projection registry, repository, coordinator, and worker responsibilities are separate |
| No shared mutable state/cycles | PASS | Token mutation is session-owned; DB state crosses boundaries only through repositories/UoW |
| Material decisions recorded | PASS | ADR-01..07 plus research decisions D-001..D-010 |
| Test-first implementation | REQUIRED | Every WP starts with stable-entry-point RED tests before production changes |
| Black-box integration | REQUIRED | Prepare/approval/send tests use Fastify routes and captured fake-Nyx HTTP |
| Living documentation | REQUIRED | OpenAPI, generated catalog, bilingual README/operator guide, doctor, security review, and live evidence ship together |
| Secret boundary | PASS BY DESIGN | Projector allowlist plus session ownership and repository schema prohibit tokens/wallet material |
| PR-only protected branch | PASS | Work stays on `codex/11-nyxid-mobile-approval`; no direct main push |

No charter exception is requested. A missing provider projector or unavailable/ambiguous session reports not-ready and cannot be bypassed.

## Implementation Concern Map

### IC-00 - Emergency Write Guard Baseline

- **Purpose**: Close the current global kill-switch gap before any new approval provider can be enabled.
- **Relevant requirements**: FR-026, NFR-001, NFR-008, C-011.
- **Affected surfaces**: centralized write-mode route inventory and dedicated integration tests.
- **Sequencing/depends-on**: none; this is the first implementation package.
- **Risks**: a newly exposed DApp mutation bypassing emergency shutdown or a read-only POST being blocked incorrectly.

### IC-01 - Provider Contracts, Config, and Projection

- **Purpose**: Define typed approval-subject/provider/status/error contracts, validated config, and public projection registry for every governed operation.
- **Relevant requirements**: FR-001, FR-002, FR-008, FR-009, FR-010, FR-019, FR-023, FR-024.
- **Affected surfaces**: `src/domain/`, `src/config/`, schemas, fixtures, unit/contract tests.
- **Sequencing/depends-on**: IC-00.
- **Risks**: incomplete write-family inventory, generic field copy-through, or a projection hash that is not cryptographically bound to the immutable payload authorization.
- **Foundational coordination**: WP01 intentionally freezes pure contracts before composition. WP02 and WP03 are the first production importers; WP05 makes every governed prepare use the projector. WP01 review may record this scoped dependency exception, but mission readiness remains blocked until WP05 proves live all-family use and no WP01 module is dead.

### IC-02 - Atomic Persistence and Leases

- **Purpose**: Persist immutable provider/subject binding and external outbox/correlation on SQLite and Postgres without changing current intent-bound public behavior.
- **Relevant requirements**: FR-006, FR-011, FR-012, FR-013, FR-014, FR-017.
- **Affected surfaces**: schema, migrations, repository, UoW, repository tests.
- **Sequencing/depends-on**: IC-01 types.
- **Risks**: cross-backend SQL drift, stale lease races, rollback incompatibility.

### IC-03 - Nyx Human Session and HTTP Adapter

- **Purpose**: Safely consume a dedicated CLI profile, refresh it, prove owner, check Push, and implement the pinned Nyx API contract.
- **Relevant requirements**: FR-003, FR-004, FR-005, FR-007, FR-020, FR-021.
- **Affected surfaces**: adapters, config, fake server contracts, filesystem/security tests.
- **Sequencing/depends-on**: IC-01.
- **Risks**: refresh pair corruption, profile races, upstream response drift, accidental token logging.

### IC-04 - Delivery, Recovery, and Decision Worker

- **Purpose**: Deliver one external request, recover uncertain creates, poll terminal decisions, and quarantine ambiguity.
- **Relevant requirements**: FR-006, FR-008, FR-011, FR-012, FR-013, FR-014, FR-021, FR-022.
- **Affected surfaces**: delivery service, worker, repository operations, app lifecycle, audit/metrics.
- **Sequencing/depends-on**: IC-02 and IC-03.
- **Risks**: duplicate push requests after partitions, tight retry loops, state regression.

### IC-05 - Prepare, Approval, and Send Enforcement

- **Purpose**: Apply persisted provider behavior to all prepare paths, approval routes, and send-time authorization.
- **Relevant requirements**: FR-001, FR-005, FR-015, FR-016, FR-017, FR-018, FR-019, FR-023, FR-027.
- **Affected surfaces**: approval/domain-intent/transfer/contract/CA/domain write services, routes, dispatch service, app composition.
- **Sequencing/depends-on**: IC-01..IC-04.
- **Risks**: one write path bypassing provider binding, refresh occurring after dispatch claim, or local approval reads retaining a transfer-shaped DApp fallback.

### IC-06 - Readiness, Security, and Operational Gates

- **Purpose**: Make configuration/session/push/worker/ambiguity observable and enforce secret/architecture/coverage gates.
- **Relevant requirements**: FR-020, FR-021, FR-022, FR-024, NFR-001..NFR-012.
- **Affected surfaces**: readiness, doctor, metrics, redaction, secret scan, CI/release checks.
- **Sequencing/depends-on**: IC-03..IC-05.
- **Risks**: health exposing secrets or reporting ready with missing operation coverage.

### IC-07 - Documentation and Live Acceptance

- **Purpose**: Publish setup/fallback/incident/rollback instructions and capture sanitized Mobile approve/deny evidence.
- **Relevant requirements**: FR-025 and Definition of Done.
- **Affected surfaces**: README, README_EN, operator guide, quickstart, security/completion reviews, live checklist/evidence.
- **Sequencing/depends-on**: IC-01..IC-06.
- **Risks**: real IDs/tokens entering artifacts or irreversible live action.

## Test-First Verification Matrix / 测试矩阵

1. **Contract RED**: provider enum/default, optional approval response fields, unchanged send schemas, exact 65-operation catalog, no Nyx management operation.
2. **Projection RED**: one fixture for each operation kind; allowlisted output snapshots; unknown fields, overlong content, memo/raw params/provider payload/proof/token/signed bytes rejected.
3. **Session RED**: missing/symlink/weak mode/wrong owner/expired token/valid refresh/invalid refresh/concurrent refresh/crash during pair replacement.
4. **Nyx adapter RED**: create/list/human-detail/notification-settings/current-user success and malformed/401/403/404/409/429/5xx/timeout responses; the delegated-only exact-status and existing device-list endpoints remain explicitly out of scope and are never called.
5. **Persistence RED**: all-or-nothing create, unique correlation, lease reclaim, terminal monotonicity, earlier expiry, SQLite/Postgres parity.
6. **Crash RED**: fail after local commit, lease claim, Nyx accept, correlation persist, external decision read, and local terminal commit.
7. **Multi-instance RED**: two Gateway instances with real Postgres claim one delivery and never produce an approved local row from ambiguous evidence.
8. **Workflow RED**: transfer, contract, CA, Awaken, DAO, and NFT prepare all bind provider; local decide is blocked in Nyx mode; local fallback remains compatible.
9. **Send RED**: status refresh occurs before dispatch claim; deny/expiry/outage/owner mismatch/ambiguity produce zero signer and broadcaster calls.
10. **Exactly-once regression**: existing 100 concurrent send and five dispatch crash-stage suites remain green.
11. **Security gate**: captured Nyx HTTP, DB, logs, audit, API, docs and fixtures have zero forbidden secret findings.
12. **Live gate**: Mobile approve then 0.01 ELF tDVV send, Mobile deny, duplicate send, restart recovery, and sanitized transaction evidence.

Required commands include `pnpm build`, `pnpm lint`, `pnpm test`, contract/provider/security/coverage suites, real Postgres tests, exact catalog, docs sync, dependency audit, load smoke, and release gate.

## Observability / 可观测性

Add bounded, non-secret metrics and readiness fields:

- `approval_delivery_attempt_total{outcome}`
- `approval_decision_sync_total{status}`
- `approval_ambiguous_total`
- `approval_session_refresh_total{outcome}`
- `approval_provider_error_total{class}`
- `approval_decision_propagation_ms`
- readiness: provider, session, owner match, Push/device, delivery worker, poller, queued/retry/ambiguous counts, last successful sync

Metrics labels never contain owner ID, approval ID, prepare ID, request ID, URL, token, address, memo, or raw error text. Logs use Trace ID plus stable sanitized codes.

## Rollout / 上线顺序

1. Merge migrations, provider contracts, fake adapter tests, and local-provider compatibility with writes disabled.
2. Configure a dedicated Nyx profile on a local/private host; run read-only approval doctor and verify Push readiness.
3. Enable `nyxid` on SQLite development with fake Nyx, then real hosted Nyx without sending a transaction.
4. Run real Postgres, multi-instance delivery/recovery tests, and a live Mobile approve/deny dry run.
5. Enable controlled tDVV write and send one 0.01 ELF transfer after Mobile approval.
6. Exercise each write-family prepare/projection without irreversible mainnet execution; keep existing domain feature flags authoritative.
7. Observe at least 24 hours for pilot approval delivery; release requires zero unresolved ambiguity, unauthorized signs, duplicate effects, and secret findings.

## Rollback / 回滚

1. Set `GATEWAY_WRITE_MODE=disabled` and stop accepting new prepares.
2. Wait until no approval delivery lease and no `tx_dispatches` claim is in progress.
3. Stop Gateway workers cleanly and preserve the dedicated Nyx profile.
4. Start the previous application only in local/read-only mode. Do not reinterpret Nyx-bound approvals as local approvals.
5. Keep expand-only columns/table. Do not drop or rewrite external correlation during rollback.
6. Restore the new version before resuming any Nyx-bound pending operation, or let it expire.

## Milestones and Rough Cost / 里程碑与成本

| Milestone | Deliverable | Cost |
| --- | --- | --- |
| M0 | Exact global mutation guard and regression matrix | 0.5 engineer-day |
| M1 | Provider contract, config, projection inventory and fake Nyx contract | 1 engineer-day |
| M2 | SQLite/Postgres migration, outbox, session lifecycle, token refresh and crash recovery | 2 engineer-days |
| M3 | Poller, send-time decision enforcement, audit and readiness | 1.5 engineer-days |
| M4 | Security/concurrency/Postgres tests, doctors and bilingual docs | 1.5 engineer-days |
| M5 | Mobile approve/deny and controlled tDVV transfer evidence | 0.5-1 engineer-day |

Total: 6.5-7.5 engineer-days for one engineer, plus external Nyx login/device or outage wait time. Persistence and session work can proceed in parallel after the contract/projection package is reviewed; enforcement waits for both.

## Exit Criteria / 退出标准

- Every governed prepare path binds one provider and every send path enforces it before dispatch claim.
- Mobile approve/deny/expiry/outage/owner mismatch/ambiguous cases have black-box tests and zero unauthorized signer calls.
- SQLite and real Postgres prove atomic creation, monotonic terminal decisions, lease ownership, and restart recovery.
- Existing exactly-once dispatch, CA authorization, write mode, feature flags, and exact 65-operation catalog remain green.
- Nyx access/refresh/device tokens, wallet secrets, proofs, raw provider payloads, and signed bytes have zero findings.
- Readiness/doctor accurately report provider/session/Push/worker/ambiguity without exposing identifiers or secrets.
- Bilingual docs explain dedicated profile setup, default Nyx behavior, explicit local fallback, incident response, and rollback.
- Sanitized live evidence proves one Mobile-approved tDVV transfer, one denied request, and a duplicate-send check.

**Branch contract**: all planning and future implementation commits land on `codex/11-nyxid-mobile-approval`; the eventual PR targets `main`, and no direct push to `main` is permitted.
