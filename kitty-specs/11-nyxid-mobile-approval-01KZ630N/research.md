# Research: NyxID Mobile Approval Integration

**Mission**: `11-nyxid-mobile-approval-01KZ630N`  
**NyxID baseline**: `ChronoAIProject/NyxID@bf484f395c1d572546074d72003205b68400cbc7`  
**Gateway baseline**: `codex/11-nyxid-mobile-approval@c8e928f`  
**Research status**: Complete for planning

## Executive Finding / 核心结论

方案 2 可在只修改 Gateway 的前提下实现，但不能使用 NyxID delegation token、agent API key 或 service account 创建 Mobile approval。NyxID 当前把 `POST /api/v1/approvals/requests` 放在 human-only router；因此 Gateway 必须使用与 Mobile owner 同账号的专用 CLI human session。该 session 只负责创建和读取 Tool Approval，不参与 Gateway caller authentication、wallet signing 或 transaction dispatch。

Option 2 is feasible without modifying NyxID, but a delegation token, agent API key, or service account cannot create a Mobile approval. NyxID currently mounts `POST /api/v1/approvals/requests` on its human-only router. The Gateway therefore needs a dedicated CLI human session for the same owner as NyxID Mobile. That session creates and reads Tool Approvals only; it does not authenticate Gateway callers, sign wallets, or dispatch transactions.

## Evidence Summary / 证据摘要

| ID | Finding | Planning consequence |
| --- | --- | --- |
| E-001 | NyxID approval create/list/get/decide are human-only; the separate exact-status route requires delegated or service-account requester binding and rejects a session-authenticated caller. | Add a dedicated human-session adapter and poll the human request-detail route. Do not request NyxID changes or new delegated scopes. |
| E-002 | Tool create accepts `tool_name`, optional `tool_call_id`, serialized `arguments`, destructive flag, and optional mode. | Use curated operation as `tool_name`, exact persisted approval-subject ID as `tool_call_id`, and an allowlisted public projection as arguments. Current `TX_INTENT` subjects retain `subjectId=prepareId`. |
| E-003 | NyxID forces tool requests to `PerRequest` and generates a fresh UUID idempotency key. | Gateway cannot rely on create idempotency. It needs a durable claim plus recovery scan after uncertain create. |
| E-004 | Approval list returns paged rows including `tool_call_id`, but does not expose a `tool_call_id` query filter. | Recovery scans a bounded page count and requires exactly one owner-bound match; multiple matches become ambiguous. |
| E-005 | Human request detail returns the request ID, status, and expiry under the human-only router; the smaller exact-status response is unavailable to a human session. | Persist `nyxRequestId`; poll exact human detail, require the response ID to match, and project only status/expiry while retaining local owner/hash evidence. |
| E-006 | Nyx CLI named profiles live under `~/.nyxid/profiles/<name>/` with access, refresh, base URL, and user ID files; token files are written as `0600`. | Require an explicit dedicated profile directory, reject symlinks/weak permissions, and serialize refresh/file replacement. |
| E-007 | Refresh uses `POST /api/v1/auth/refresh` and rotates both access and refresh tokens. | Treat the token pair as one crash-sensitive secret update; never share the profile with concurrent interactive CLI use. |
| E-008 | `GET /api/v1/notifications/settings` exposes `push_enabled` and `push_device_count`; the audited router also exposes device-management routes. | Readiness verifies Mobile Push from the bounded settings response and deliberately does not call or model `/notifications/devices`, keeping device identifiers and tokens outside the Gateway. |
| E-009 | Gateway already creates intent plus approval atomically and enforces immutable payload before dispatch claim. | Extend the same transaction to provider binding and delivery outbox; inject decision refresh before claim, not into signer code. |
| E-010 | Gateway already has SQLite/Postgres repositories, background workers, readiness, Trace IDs, redaction, and exactly-once dispatch tests. | Reuse existing repository/UoW and worker lifecycle patterns; add focused contracts instead of a parallel subsystem. |
| E-011 | Current local approval service can approve through JSON or HTML and approval channel already admits NYXID/MOBILE values. | Gate local decision routes by persisted provider binding. Do not infer provider from a mutable global setting. |
| E-012 | Existing secret detector covers auth, delegation, wallet, proof, signature, and password-like fields. | Extend forbidden keys/patterns for access/refresh/device tokens and test captured outbound Nyx payloads. |

## Decisions / 技术决策

### D-001: Gateway-owned Approval Provider boundary

**Decision**: Introduce an `ApprovalProvider` port with `nyxid` and `local` implementations. Preparation persists the selected provider; approval reads and send enforcement dispatch through the bound provider.

**Rationale**: This keeps external delivery out of domain write services and preserves the current immutable prepare/send contract. It also makes provider fallback explicit and testable.

**Rejected**: Calling NyxID directly from every transfer/DAO/NFT service. That would duplicate auth, projection, recovery, and failure semantics across all write families.

### D-002: Dedicated human session profile

**Decision**: `NYXID_APPROVAL_PROFILE_DIR` points to a profile used only by Gateway approval delivery. Startup validates directory/file ownership, regular-file type, no symlinks, permissions, bounded content, HTTPS-or-loopback base URL, verified access-token claims, and profile owner equality.

**Rationale**: NyxID's create endpoint rejects delegated, API-key, service-account, and relay credentials. A dedicated profile reduces refresh-token races and makes the one-owner deployment boundary explicit.

**Rejected**: Reusing `NYXID_API_KEY`, Gateway delegation JWTs, or the default interactive CLI profile.

### D-003: Transactional outbox with durable external correlation

**Decision**: Add `external_approval_deliveries`. The intent, local approval, provider binding, and queued delivery are committed in one Gateway transaction. External HTTP runs only after commit under a database lease.

**Rationale**: An HTTP call cannot participate in the Gateway DB transaction. A durable outbox provides retry ownership and keeps prepare idempotency stable across restarts and multiple Gateway instances.

### D-004: Recovery by owner plus `prepareId`

**Decision**: Set Nyx `tool_call_id=ApprovalSubject.subjectId`; current `TX_INTENT` subjects therefore remain `tool_call_id=prepareId`. If create may have succeeded but its response was not persisted, scan a bounded owner-scoped list for exact `tool_call_id`, expected `tool_name`, authorization/projection binding, and compatible creation/expiry evidence. One match recovers, zero may retry after lease expiry, and more than one becomes `AMBIGUOUS`.

**Rationale**: Nyx tool create does not accept caller-controlled idempotency. Guessing after timeout could create duplicate mobile prompts; treating multiple matches as approved would be unsafe.

### D-005: Versioned public projection

**Decision**: A projector registry maps each governed operation to a bounded schema. It reads immutable stored intent/preview data and emits `projectionVersion`, canonical JSON, and SHA-256 digest. Memo, raw params, provider snapshots, auth material, CA proof fields, signed bytes, and arbitrary nested input are forbidden.

**Rationale**: NyxID stores and renders tool arguments. Generic serialization would expand the privacy and secret surface.

### D-006: Polling plus send-time refresh

**Decision**: A leased background worker updates pending decisions. Every Nyx-bound send also performs one bounded human request-detail refresh before `tx_dispatches` claim. The adapter requires the exact request ID and projects only status and expiry. Timeout, invalid response, owner mismatch, external expiry, and ambiguity all block the signer.

**Rationale**: Background polling gives responsive status while send-time refresh prevents stale local state from being the authorization boundary.

### D-007: Monotonic local decision is the dispatch gate

**Decision**: Nyx terminal status and the local approval/intent transition are committed atomically. Only local `APPROVED` reached through verified provider evidence can enter dispatch. External status never bypasses the local UoW.

**Rationale**: Existing dispatch already trusts local intent state. Keeping one durable gate avoids adding Nyx logic to the worker and preserves exactly-once semantics.

### D-008: Explicit fallback with immutable provider binding

**Decision**: `nyxid` is default. `local` is selected only by startup configuration and applies only to newly created approvals. Local decision routes reject Nyx-bound approvals, and Nyx outages never activate local behavior.

**Rationale**: Runtime fallback would turn availability failure into an authorization downgrade.

### D-009: Compatibility-preserving public API

**Decision**: Keep all prepare/send operation IDs and send bodies unchanged. Approval responses may add optional provider/delivery fields. No agent-facing Nyx token, approval-create, approval-decide, or generic tool operation is added.

**Rationale**: Nyx approval is internal orchestration. Agents should continue to hold only `approvalId` and `prepareId`.

### D-010: Mobile approval does not auto-send

**Decision**: Approve/Deny changes authorization state only. The agent must still call the existing send endpoint with the same `prepareId`.

**Rationale**: This retains agent intent, write-mode checks, CA session validation, exactly-once claim, and operator control at execution time.

## Current Gateway Fit / 当前架构适配

| Existing surface | Reuse | Required change |
| --- | --- | --- |
| `GatewayUnitOfWork.createIntentWithApproval` | Atomic intent/approval creation | Add provider binding and optional queued external delivery in the same transaction. |
| `ApprovalService` | Owner-scoped reads and monotonic expiry | Delegate refresh/decision behavior to provider coordinator; block local decisions for Nyx-bound rows. |
| `DispatchService.loadContext` | Owner/operation/expiry/payload integrity before claim | Call approval authorization guard before final sendability/dispatch claim. |
| `DispatchReconciler` worker pattern | Lifecycle, bounded batch, stop hook | Mirror for approval delivery/polling with repository leases and circuit state. |
| SQLite/Postgres repository bundle | Both persistence backends and live Postgres tests | Add equivalent delivery repository/UoW operations and expand-only migrations. |
| `OperatorReadinessService` | Aggregated degraded/ready reporting | Add approval provider/session/push/worker/ambiguity readiness. |
| `secret-redaction` | Recursive redaction and secret detection | Add Nyx session/device token terms and outbound request scans. |
| Existing domain summaries | Public intent evidence for all write families | Normalize through per-operation projector; never serialize `domainPayloadJson` directly. |

## Failure Matrix / 失败语义

| Failure | Local result | Retry behavior | Signer reachable? |
| --- | --- | --- | --- |
| Profile missing/unsafe | Write readiness degraded; prepare rejected before external work | Operator remediation | No |
| Access expired, refresh valid | Serialized refresh then retry once | Automatic, bounded | No until verified |
| Refresh invalid/reused | Session unavailable | Re-login required | No |
| Create timeout/5xx | Delivery remains uncertain/claimed | Recover by scan after lease | No |
| Create 4xx schema/auth | Terminal delivery error | Configuration/operator fix | No |
| Multiple recovery matches | `AMBIGUOUS` quarantine | Manual resolution only | No |
| Status timeout/unknown | Pending/unknown | Poll/send retry with circuit limits | No |
| Nyx approved after local expiry | Local expiry wins | None | No |
| Nyx rejected/expired | Atomic local terminal transition | None | No |
| Local decide call on Nyx row | Stable provider-managed error | None | No |
| Process crash during local terminal update | DB transaction rolls back or commits both states | Poll repeats safely | Only after committed approve |

## Security Notes / 安全说明

- The profile JWT must be cryptographically verified using the configured NyxID JWKS/issuer/audience policy or verified against NyxID's authenticated user endpoint; a decoded but unverified `sub` is not authorization evidence.
- Profile secrets remain filesystem-only and memory-resident for the duration of a request. They are forbidden from Gateway DB, audit metadata, logs, metrics labels, API responses, fixtures, and docs.
- Outbound `arguments` are treated as publicly disclosed to the selected Nyx account. The projector uses an allowlist and hard size/depth/string limits before the HTTP adapter sees data.
- `nyxRequestId` is owner-scoped metadata, not proof of approval. Every status transition requires the bound session, owner, `prepareId`, operation, digest, and expiry checks.
- The provider circuit breaker protects Nyx and the Gateway from retry storms but never changes an unknown decision into approval or local fallback.

## Verification Strategy / 验证策略

1. Unit tests for config, profile filesystem checks, JWT/session refresh, projection schemas, state transitions, redaction, and error mapping.
2. Provider-contract tests against a deterministic fake Nyx HTTP server matching commit `bf484f3`, revalidated against `31f7fc2`, including human-only auth assumptions, the settings-only Push check, and malformed responses.
3. SQLite and real Postgres repository/UoW tests for atomic creation, leases, terminal transitions, crash recovery, and multi-instance claims.
4. Integration tests for every governed write family, local/Nyx binding, owner mismatch, deny/expiry/outage, and send-time refresh before dispatch claim.
5. Security scans of captured HTTP, DB rows, logs, audits, docs, and API responses for all forbidden material.
6. Live acceptance with NyxID Mobile: one approve/send tDVV transfer, one denial, one duplicate send, and sanitized evidence.

## Open Risks / 剩余风险

- NyxID does not expose caller-provided create idempotency. The recovery scan lowers duplicate-prompt risk but cannot prove global exactly-once external notification in every network partition. The release gate therefore requires zero unresolved ambiguity and blocks signing whenever correlation is uncertain.
- A single rotating refresh-token profile is unsuitable for independent hosts. Multi-host deployments need an external single-writer secret broker and are out of scope.
- Hosted NyxID can evolve independently. Provider-contract fixtures are pinned to the researched commit and live doctor must fail clearly on incompatible response shapes.

There are no unresolved product decisions. These risks are implementation and release-gate inputs for `plan.md` and the work packages.
