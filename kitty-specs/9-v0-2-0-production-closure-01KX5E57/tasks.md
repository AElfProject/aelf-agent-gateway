# Tasks: 9.v0.2.0 Production Closure and Security Hardening

## Branch Contract

- Planning/base branch: `codex/9-v0-2-0-production-closure`
- Final merge target: `codex/9-v0-2-0-production-closure`
- Execution worktrees are allocated by `lanes.json` after task finalization.
- No remote push is permitted until the operator confirms a remote and destination branch.

## Subtask Index

| ID | Description | WP | Parallel |
| --- | --- | --- | --- |
| T001 | Pin 0.2.0 runtime/provider/security dependencies | WP01 | No |
| T002 | Add worker/identity/write-mode configuration models | WP01 | Yes |
| T003 | Define provider worker RPC and public provisioning/auth types | WP01 | Yes |
| T004 | Add configuration and contract unit tests | WP01 | Yes |
| T005 | Add wallet provision, CA session and dispatch tables/migrations | WP02 | No |
| T006 | Implement SQLite/Postgres repository parity for new aggregates | WP02 | No |
| T007 | Implement atomic intent+approval and approval+intent unit of work | WP02 | No |
| T008 | Implement atomic provision finalization and dispatch claim operations | WP02 | No |
| T009 | Add repository transaction/failure/concurrency tests | WP02 | Yes |
| T010 | Add dispatch domain state machine and public in-progress result | WP03 | No |
| T011 | Add dispatch coordinator and bounded reconciliation | WP03 | No |
| T012 | Route all four send services through atomic dispatch | WP03 | No |
| T013 | Make approval and prepare services use atomic unit of work | WP03 | No |
| T014 | Add duplicate-send and failpoint tests for service layer | WP03 | Yes |
| T015 | Implement worker socket server/client and strict RPC envelopes | WP04 | No |
| T016 | Implement encrypted worker journal and owner-only permissions | WP04 | No |
| T017 | Implement EOA provisioning/read/fee and two-phase dispatch methods | WP04 | No |
| T018 | Add managed worker lifecycle/health configuration | WP04 | No |
| T019 | Add worker protocol/journal/provider tests | WP04 | Yes |
| T020 | Implement strict AELF/tDVV RPC routing | WP05 | No |
| T021 | Integrate official AelfScan adapter and normalize responses | WP05 | Yes |
| T022 | Implement concrete portfolio/token and contract-view providers | WP05 | Yes |
| T023 | Add timeout/circuit-breaker failure isolation | WP05 | No |
| T024 | Add provider contract and chain-routing tests | WP05 | Yes |
| T025 | Implement idempotent wallet provisioning service/routes | WP06 | No |
| T026 | Implement CA auth session domain/service/routes | WP06 | No |
| T027 | Implement CA worker registration/challenge/proof/recovery/guardian operations | WP06 | No |
| T028 | Implement wallet-type signer routing for CA transfer/contract writes | WP06 | No |
| T029 | Add CA owner/purpose/TTL/replay/redaction tests | WP06 | Yes |
| T030 | Implement NyxID JWT/JWKS/delegation verification | WP07 | No |
| T031 | Implement verified-subject admin allowlist and trusted-header dev guard | WP07 | No |
| T032 | Integrate all concrete providers/services/routes in app/server composition | WP07 | No |
| T033 | Add write-disable enforcement and capability readiness | WP07 | No |
| T034 | Freeze exact 38-operation catalog and OpenAPI security | WP07 | No |
| T035 | Add auth, spoofing, catalog and runtime-composition tests | WP07 | Yes |
| T036 | Configure V8 global and critical-module coverage gates | WP08 | No |
| T037 | Make live Postgres and two-instance dispatch mandatory in CI | WP08 | No |
| T038 | Add end-to-end crash-window failpoint matrix | WP08 | No |
| T039 | Add dependency audit/known-low policy and aggregate release command | WP08 | Yes |
| T040 | Add CI provider/catalog/docs/load gates | WP08 | No |
| T041 | Update README generated 38-operation list and runtime status | WP09 | No |
| T042 | Update operator/security/completion/rollback documentation | WP09 | Yes |
| T043 | Add sanitized tDVV/AELF live evidence templates | WP09 | Yes |
| T044 | Update original-plan audit and release evidence checker | WP09 | No |
| T045 | Run full release matrix and record actual external blockers/results | WP09 | No |

## WP01 - Runtime Contracts and Dependency Baseline

**Priority**: P0  
**Dependencies**: none  
**Prompt**: `tasks/WP01-runtime-contracts-dependencies.md`  
**Independent Test**: Configuration/RPC types parse valid inputs, reject secret values and production-invalid combinations; default test suite remains green.

- [x] T001 Pin 0.2.0 runtime/provider/security dependencies (WP01)
- [x] T002 Add worker/identity/write-mode configuration models (WP01)
- [x] T003 Define provider worker RPC and public provisioning/auth types (WP01)
- [x] T004 Add configuration and contract unit tests (WP01)

Implementation sketch: establish compile-time contracts and dependency pins without changing route behavior. Production validation must fail closed but test/local defaults preserve existing behavior.

Risks: Bun-first package imports must not be evaluated in the Node HTTP process; secret source config stores only `env:<name>`.

## WP02 - Atomic Persistence and Unit of Work

**Priority**: P0  
**Dependencies**: WP01  
**Prompt**: `tasks/WP02-atomic-persistence-unit-of-work.md`  
**Independent Test**: Injected failures leave no orphan intent/approval/profile, and concurrent claims produce one dispatch on SQLite and Postgres repository contracts.

- [x] T005 Add wallet provision, CA session and dispatch tables/migrations (WP02)
- [x] T006 Implement SQLite/Postgres repository parity for new aggregates (WP02)
- [x] T007 Implement atomic intent+approval and approval+intent unit of work (WP02)
- [x] T008 Implement atomic provision finalization and dispatch claim operations (WP02)
- [x] T009 Add repository transaction/failure/concurrency tests (WP02)

Implementation sketch: add expand-only schema, repository interfaces and backend-specific transactions. Keep services unchanged until WP03/WP06 consume the new unit of work.

Risks: SQLite transaction nesting and Postgres conditional insert behavior must have identical observable outcomes.

## WP03 - Exactly-once Dispatch Coordinator

**Priority**: P0  
**Dependencies**: WP02  
**Prompt**: `tasks/WP03-exactly-once-dispatch.md`  
**Independent Test**: 100 concurrent send requests call prepare/submit once and return one txId or 202 in-progress; failpoints never re-sign.

- [x] T010 Add dispatch domain state machine and public in-progress result (WP03)
- [x] T011 Add dispatch coordinator and bounded reconciliation (WP03)
- [x] T012 Route all four send services through atomic dispatch (WP03)
- [x] T013 Make approval and prepare services use atomic unit of work (WP03)
- [x] T014 Add duplicate-send and failpoint tests for service layer (WP03)

Implementation sketch: service layer claims before side effect, records worker-prepared tx metadata, submits and finalizes atomically. Existing terminal idempotency remains compatible.

Risks: a signer implementation that cannot prepare and submit separately must fail readiness; no fallback to old sign-and-send is allowed in production.

## WP04 - Isolated Worker and EOA Runtime

**Priority**: P0  
**Dependencies**: WP01, WP03  
**Prompt**: `tasks/WP04-provider-worker-eoa.md`  
**Independent Test**: Managed worker provisions/query EOA and prepares/submits one journaled transaction while RPC output and Gateway surfaces contain no signer material.

- [x] T015 Implement worker socket server/client and strict RPC envelopes (WP04)
- [x] T016 Implement encrypted worker journal and owner-only permissions (WP04)
- [x] T017 Implement EOA provisioning/read/fee and two-phase dispatch methods (WP04)
- [x] T018 Add managed worker lifecycle/health configuration (WP04)
- [x] T019 Add worker protocol/journal/provider tests (WP04)

Implementation sketch: build a long-running Bun worker with explicit method allowlist. Journal before returning prepared result; submit only stored bytes. Node Gateway client receives public normalized values.

Risks: SDK methods that emit mnemonic/privateKey must be consumed and zero-exposure tested inside worker.

## WP05 - Dual-chain and Read Providers

**Priority**: P1  
**Dependencies**: WP01  
**Prompt**: `tasks/WP05-dual-chain-read-providers.md`  
**Independent Test**: AELF and tDVV calls reach their own URLs; healthy official providers power Explorer, portfolio/token and contract view; one outage does not break unrelated routes.

- [x] T020 Implement strict AELF/tDVV RPC routing (WP05)
- [x] T021 Integrate official AelfScan adapter and normalize responses (WP05)
- [x] T022 Implement concrete portfolio/token and contract-view providers (WP05)
- [x] T023 Add timeout/circuit-breaker failure isolation (WP05)
- [x] T024 Add provider contract and chain-routing tests (WP05)

Implementation sketch: preserve stable Gateway adapter interfaces, add official SDK-backed factories and map only public bounded fields.

Risks: upstream response drift; adapters must reject invalid/secret-bearing shapes instead of returning rawDetails unbounded.

## WP06 - CA Provisioning, Authorization and Write Routing

**Priority**: P0  
**Dependencies**: WP02, WP03, WP04  
**Prompt**: `tasks/WP06-ca-auth-wallet-routing.md`  
**Independent Test**: Agent-driven CA registration reaches ACTIVE and CA transfer/contract/recover/guardian use CA worker only, with proof/session replay and leakage blocked.

- [x] T025 Implement idempotent wallet provisioning service/routes (WP06)
- [x] T026 Implement CA auth session domain/service/routes (WP06)
- [x] T027 Implement CA worker registration/challenge/proof/recovery/guardian operations (WP06)
- [x] T028 Implement wallet-type signer routing for CA transfer/contract writes (WP06)
- [x] T029 Add CA owner/purpose/TTL/replay/redaction tests (WP06)

Implementation sketch: create provision before provider action, store only masked/opaque CA status in Gateway, and consume READY session with dispatch claim. Proof code is writeOnly and redacted before hooks.

Risks: this WP carries the approved verification-code exception and requires explicit security-review attention.

## WP07 - Verified Identity, Composition and Exact Catalog

**Priority**: P0  
**Dependencies**: WP03, WP04, WP05, WP06  
**Prompt**: `tasks/WP07-identity-composition-catalog.md`  
**Independent Test**: Production app starts with concrete providers and verified JWT config; spoofed headers fail; runtime OpenAPI has exactly 38 allowed operations.

- [x] T030 Implement NyxID JWT/JWKS/delegation verification (WP07)
- [x] T031 Implement verified-subject admin allowlist and trusted-header dev guard (WP07)
- [x] T032 Integrate all concrete providers/services/routes in app/server composition (WP07)
- [x] T033 Add write-disable enforcement and capability readiness (WP07)
- [x] T034 Freeze exact 38-operation catalog and OpenAPI security (WP07)
- [x] T035 Add auth, spoofing, catalog and runtime-composition tests (WP07)

Implementation sketch: centralize runtime factories in composition, derive identity only from verified claims in production, enforce mutation guard, and make catalog unknown-ID validation fail closed.

Risks: local approval/admin UI must retain a workable authenticated path without re-enabling production header trust.

## WP08 - Release Gates, Coverage and Failure Matrix

**Priority**: P0  
**Dependencies**: WP07  
**Prompt**: `tasks/WP08-release-gates-failpoints.md`  
**Independent Test**: One aggregate command executes coverage, real Postgres, two-instance concurrency, crash matrix, provider/security/catalog/audit and load gates without skipped mandatory checks.

- [x] T036 Configure V8 global and critical-module coverage gates (WP08)
- [x] T037 Make live Postgres and two-instance dispatch mandatory in CI (WP08)
- [x] T038 Add end-to-end crash-window failpoint matrix (WP08)
- [x] T039 Add dependency audit/known-low policy and aggregate release command (WP08)
- [x] T040 Add CI provider/catalog/docs/load gates (WP08)

Implementation sketch: extend CI with Postgres service and Bun setup, add deterministic failpoint harness, and fail on unapproved vulnerabilities or documentation/catalog drift.

Risks: keep external funded-chain tests manual; CI provider tests use controlled HTTP/worker fixtures, not fabricated live evidence.

## WP09 - Documentation, Live Evidence and Release Closeout

**Priority**: P1  
**Dependencies**: WP08  
**Prompt**: `tasks/WP09-docs-live-release.md`  
**Independent Test**: Generated README catalog equals runtime OpenAPI; docs accurately distinguish automated completion from operator-gated hosted/tDVV/AELF evidence.

- [ ] T041 Update README generated 38-operation list and runtime status (WP09)
- [ ] T042 Update operator/security/completion/rollback documentation (WP09)
- [ ] T043 Add sanitized tDVV/AELF live evidence templates (WP09)
- [ ] T044 Update original-plan audit and release evidence checker (WP09)
- [ ] T045 Run full release matrix and record actual external blockers/results (WP09)

Implementation sketch: generate interface docs from OpenAPI, update security/readiness/rollback procedures, run every local gate and record live evidence only when real external assets exist.

Risks: do not mark hosted NyxID, live CA or mainnet proof complete from mocks or empty templates.

## Dependency Summary

```text
WP01 -> WP02 -> WP03 -> WP04 -> WP06 -> WP07 -> WP08 -> WP09
  |                         ^
  +---------> WP05 ---------+
```

WP02 and WP05 are parallel-safe after WP01. All remaining work is dependency-sensitive because exactly-once and composition are release blockers.
