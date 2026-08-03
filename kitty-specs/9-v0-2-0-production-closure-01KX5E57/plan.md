# Implementation Plan: 9.v0.2.0 Production Closure and Security Hardening

**Branch**: `codex/9-v0-2-0-production-closure` | **Date**: 2026-07-10 | **Spec**: `kitty-specs/9-v0-2-0-production-closure-01KX5E57/spec.md`  
**Input**: Approved 0.2.0 plan plus the production review findings in `docs/project-review-2026-07-10.md`

## Summary

Mission 9 converts the existing local contract/security prototype into a production-pilot-capable Gateway. The implementation keeps the current Fastify/service/adapter/repository layering and adds four structural controls:

1. Database-owned unit-of-work operations for intent/approval and durable dispatch claims.
2. A long-running local provider worker that signs once, journals encrypted signed bytes before submit, and never exposes signer material to Gateway.
3. Concrete official-provider adapters for EOA, CA, AELF/tDVV node, AelfScan, portfolio and contract operations.
4. Verified NyxID JWT identity, exact OpenAPI catalog, capability readiness and mandatory release gates.

The design uses a Strangler-style transition: existing route paths and successful public DTOs remain, while old unavailable seams and per-request external bridge execution are replaced behind existing interfaces. Database migrations are additive. All chain writes preserve `prepare -> human approval -> send(prepareId only)`.

## Technical Context

**Language/Version**: TypeScript 5.9, Node.js >=20 for Gateway, Bun >=1.1 for provider worker, ESM modules  
**Primary Dependencies**: Fastify 5.10, Zod 4.4, Drizzle ORM 0.45, SQLite/Postgres, `jose`, `@portkey/eoa-agent-skills@1.2.6`, `@portkey/ca-agent-skills@2.3.0`, `@blockchain-forever/aelf-node-skill@0.1.3`, `@aelfscan/agent-skills@0.2.2`  
**Storage**: SQLite default and PostgreSQL production parity; additive `wallet_provisions`, `ca_auth_sessions`, `tx_dispatches`; separate encrypted worker SQLite journal  
**Testing**: Vitest unit/integration/contract/security/provider/failpoint suites, V8 coverage, live Postgres service, generated catalog/docs checks and manual hosted/live checklists  
**Target Platform**: macOS/Linux local/private Gateway behind NyxID Credential Node; Node Gateway plus owner-only Unix-domain-socket Bun worker  
**Project Type**: Single backend service with a companion local worker and server-rendered local approval/admin UI  
**Performance Goals**: O(1)/indexed idempotency and dispatch claim; 100 concurrent duplicate sends yield one signer preparation; provider timeout/circuit behavior is bounded  
**Constraints**: No private key/mnemonic/password/raw keystore/raw signed tx/provider token in Gateway output/persistence/logs; production identity is JWT-derived; writes can be globally disabled  
**Scale/Scope**: One private deployment with multiple owner-isolated NyxID users; two Gateway instances supported on Postgres; exact 38-operation agent catalog

## Charter Check

GATE status: PASS WITH DOCUMENTED EXCEPTION.

- Architectural integrity: routes stay thin; services own use cases; repositories own atomic state transitions; provider ACLs isolate external SDK models; worker owns signer material.
- Test-first: each WP starts from observable acceptance/failure tests; concurrency and crash paths use deterministic failpoints.
- Black-box integration: route-level tests assert public behavior and provider call counts; internal unit tests cover state machines and encryption boundaries.
- Living documentation: OpenAPI, README, operator guide, security review and completion audit change with runtime behavior.
- Branch/PR: mission remains on `codex/9-v0-2-0-production-closure`; no remote push occurs without explicit target confirmation.
- Secret boundary: signer material remains outside Gateway. The approved agent-driven CA flow introduces one constrained exception: a single-use verification code may transit a `writeOnly` request but may not be retained, echoed, logged, audited or persisted by Gateway/NyxID configuration.
- High-risk writes: all four send operations remain prepareId-only and require human approval; CA writes additionally require a target-bound READY auth session.

Post-design re-check: PASS. The worker and new tables are justified by the demonstrated duplicate-broadcast and orphan-state classes; an in-memory lock or another service-level check would not protect multiple processes or crash windows.

## Project Structure

### Mission Artifacts

```text
kitty-specs/9-v0-2-0-production-closure-01KX5E57/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   └── production-closure-contract.md
├── tasks.md
└── tasks/
```

### Source Layout

```text
src/
├── adapters/
│   ├── provider-worker-client.ts
│   ├── official-aelf-node-adapter.ts
│   ├── official-aelfscan-adapter.ts
│   └── portkey-provider-adapters.ts
├── config/
│   ├── identity.ts
│   ├── provider-worker.ts
│   └── write-mode.ts
├── db/
│   ├── repositories/
│   └── unit-of-work.ts
├── domain/
│   ├── ca-auth-session.ts
│   ├── tx-dispatch.ts
│   └── wallet-provision.ts
├── plugins/
│   └── auth.ts
├── routes/
├── schemas/
├── services/
│   ├── ca-auth-service.ts
│   ├── dispatch-service.ts
│   └── wallet-provision-service.ts
└── workers/
    └── dispatch-reconciler.ts

provider-worker/
├── rpc.ts
├── server.ts
├── journal.ts
├── crypto.ts
└── providers/

tests/
├── contract/
├── failpoint/
├── integration/
├── provider-contract/
├── security/
└── unit/
```

**Structure Decision**: Preserve one Gateway package and add one narrowly scoped `provider-worker/` runtime inside the same repository. Gateway services depend on worker interfaces, not SDK implementations. The worker may use official SDK and low-level aelf signing APIs but is not agent-facing.

## Complexity Tracking

| Added Complexity | Why Needed | Simpler Alternative Rejected Because |
| --- | --- | --- |
| Durable dispatch table plus worker journal | Close crash window around external blockchain side effect | In-memory mutex and intent status check fail across requests/processes/restarts |
| Long-running Bun worker | Keep signer secrets and CA unlocked state outside HTTP process while using official Bun-first packages | Per-request process bridge is missing, slow and cannot serialize/recover signed state |
| CA auth session model | Bind guardian proof to owner, purpose, target and TTL | Passing mutable proof fields to send would break prepareId-only invariant |
| Verified JWT plus local admin allowlist | Remove spoofable identity/role headers | Private networking alone does not authenticate direct requests holding bearer token |

## Implementation Concern Map

### IC-01 - Public Contract and Compatibility

- **Purpose**: Freeze the 0.2 API, exact 38-operation catalog, error/status additions and official dependency versions before implementation.
- **Relevant requirements**: FR-001, FR-002, FR-003, FR-011, FR-024
- **Affected surfaces**: route/schema modules, `src/domain/nyxid-catalog-contract.ts`, package manifests, mission contracts
- **Sequencing/depends-on**: none
- **Risks**: accidental agent surface widening; 0.1 clients missing required idempotency fields

### IC-02 - Atomic Persistence and Provisioning

- **Purpose**: Add additive tables and transactional repository methods that prevent orphan intent/approval/profile states.
- **Relevant requirements**: FR-004, FR-005, FR-006, FR-007
- **Affected surfaces**: `src/db/schema.ts`, migrations, SQLite/Postgres repository implementations, wallet/approval services
- **Sequencing/depends-on**: IC-01
- **Risks**: backend parity, nested transactions and rollback compatibility

### IC-03 - Durable Dispatch and Reconciliation

- **Purpose**: Guarantee one signed transaction per prepareId through DB claim, encrypted journal and two-phase worker submit.
- **Relevant requirements**: FR-008, FR-009, FR-010, FR-011, FR-022
- **Affected surfaces**: dispatch domain/repository/service, all four send services, reconciler, metrics
- **Sequencing/depends-on**: IC-01, IC-02
- **Risks**: uncertainty after node acceptance, payload drift, multi-instance races

### IC-04 - Provider Worker and EOA Runtime

- **Purpose**: Replace the external bridge placeholder with an in-repo long-running worker and real EOA wallet/read/write operations.
- **Relevant requirements**: FR-012, FR-013, FR-023
- **Affected surfaces**: `provider-worker/`, worker client/config, EOA adapters, health/readiness
- **Sequencing/depends-on**: IC-01; integrates with IC-03
- **Risks**: Bun/Node module compatibility, file permissions, secret-bearing SDK output

### IC-05 - Official Read Providers and Chain Routing

- **Purpose**: Wire independent AELF/tDVV nodes, AelfScan, portfolio/token and contract view concrete providers.
- **Relevant requirements**: FR-017, FR-018, FR-019, FR-023
- **Affected surfaces**: node/AelfScan/portfolio/contract adapters, app composition and config
- **Sequencing/depends-on**: IC-01; can proceed in parallel with IC-02
- **Risks**: provider response variance and third-party outages

### IC-06 - CA Authorization and Wallet-Type Writes

- **Purpose**: Deliver CA registration/recovery/guardian and route CA transfer/contract writes through manager-forward behavior.
- **Relevant requirements**: FR-014, FR-015, FR-016
- **Affected surfaces**: CA auth domain/repository/service/routes/schemas, worker CA provider, transfer/contract routers
- **Sequencing/depends-on**: IC-02, IC-03, IC-04
- **Risks**: OTP retention, proof expiry/replay, manager sync and SDK combined sign/send methods

### IC-07 - Verified Identity, Policy and Readiness

- **Purpose**: Enforce JWT/JWKS owner identity, delegation scope, admin allowlist, write kill switch and per-capability readiness.
- **Relevant requirements**: FR-020, FR-021, FR-022, FR-023
- **Affected surfaces**: auth/identity plugins, runtime config, routes and readiness service
- **Sequencing/depends-on**: IC-01; final readiness depends on IC-03 through IC-06
- **Risks**: token claim mismatch and development-mode compatibility

### IC-08 - Release Evidence and Operations

- **Purpose**: Add failpoint/Postgres/provider/coverage gates, generated docs, live checklists and rollback controls.
- **Relevant requirements**: FR-024, all NFRs, SC-001 through SC-007
- **Affected surfaces**: tests, CI, scripts, README, operator/security/completion docs
- **Sequencing/depends-on**: all prior concerns
- **Risks**: external credentials unavailable and false production-ready claims

## Data Flow

### Governed Write

1. Auth plugin verifies bearer plus NyxID assertions and derives owner from `sub`.
2. Prepare service validates input/policy/provider preview and calls `createIntentWithApproval` transaction.
3. Approval service calls `decideApprovalAndIntent` transaction.
4. Send service calls `claimDispatch`; only the inserted claim may contact worker.
5. Worker `prepareDispatch` signs once, encrypts/journals raw bytes, returns txId/public digest only.
6. Gateway records txId on dispatch, then calls `submitDispatch` for the same journal record.
7. Gateway transaction marks dispatch submitted and intent sent/pending.
8. Reconciler recovers in-flight records through `getDispatch`/`submitDispatch`; it never requests a new signature.

### CA Authorization

1. Wallet provision or approved intent becomes a CA auth target.
2. Start session persists owner/purpose/target/payload-hash metadata and asks worker for masked guardian/verifier options.
3. Challenge and proof requests are owner/session bound; request body redaction happens before any audit/log hook.
4. Worker verifies proof, stores only encrypted provider material and returns masked counters/status.
5. Final proof transitions session READY; registration finalizes provision, or send service consumes READY session atomically with dispatch claim.

## Error and Recovery Policy

- Input/policy/identity failures are non-retriable 4xx and occur before provider side effects.
- Provider read failures are retriable 503 with capability-specific code and Trace ID.
- Existing dispatch claim returns 202 while in progress; terminal submitted result is returned idempotently.
- Worker unavailable leaves claim recoverable and never resets it to permit a new signature.
- Journal mismatch/corruption transitions dispatch to `UNKNOWN`; new submission is blocked and operator readiness becomes not ready.
- Write-disable prevents new provisions, auth mutations, prepares, approvals and sends; reconciliation/read diagnostics remain available.

## Rollout and Rollback

1. Run additive migrations with writes disabled; verify schema/readiness.
2. Start worker with owner-only socket/journal permissions and fake/test providers.
3. Enable real read providers and live Postgres; run full automated matrix.
4. Enable tDVV EOA/CA/contract features with minimum caps and complete 48-hour observation.
5. Enable AELF read paths and one operator-approved tiny EOA transfer.
6. Mainnet CA and contract write stay disabled for this pilot.

Rollback requires `GATEWAY_WRITE_MODE=disabled`, zero unresolved CLAIMED/SIGNED dispatches, stopped worker, then prior binary. New tables/columns remain; no destructive down migration is required.

## Validation Strategy

Required aggregate gates:

```bash
pnpm install --frozen-lockfile
pnpm test
pnpm test:coverage
pnpm build
pnpm lint
pnpm test:contract
pnpm test:security
pnpm test:provider
pnpm test:postgres
pnpm exec tsx scripts/verify-nyxid-catalog.ts
pnpm exec tsx scripts/audit-original-plan.ts
pnpm exec tsx scripts/load-smoke.ts
pnpm audit --audit-level high --prod
```

Critical evidence:

- 100-way concurrent send and wallet-create black-box tests.
- Deterministic failpoints before/after claim, sign, journal, txId persistence, node acceptance and DB finalize.
- Two app instances sharing Postgres produce one dispatch.
- JWT signature/issuer/audience/expiry/scope/header-spoof matrix.
- CA owner/purpose/target/TTL/replay and secret-retention matrix.
- Exact catalog mutation test and generated README operation table.
- tDVV complete live checklist plus AELF read/tiny-transfer checklist, sanitized and operator-gated.

## Implementation Ordering

- IC-01 first freezes contracts.
- IC-02 and IC-05 can proceed in parallel after IC-01.
- IC-03 follows IC-02.
- IC-04 integrates with IC-03 after RPC is frozen.
- IC-06 follows IC-02/IC-03/IC-04.
- IC-07 can begin after IC-01 and finalizes after provider composition is known.
- IC-08 is final and may not mark live evidence complete without actual external proof.

## Resolved Decisions

| Decision | Resolution |
| --- | --- |
| Release bar | Small-amount production pilot |
| Functional scope | All existing 33 operations plus five curated support operations |
| Signer boundary | Repository-owned long-running local worker over Unix socket |
| Identity | Production JWT/JWKS; trusted headers only non-production loopback |
| CA onboarding | Agent-driven curated auth sessions with writeOnly single-use code input |
| Live matrix | Full tDVV writes; AELF reads plus one tiny EOA transfer |
| Compatibility | 0.2.0 preserves paths/operationIds and introduces explicit required safety fields/statuses |
| Rollback | Expand-only schema plus write-disable and dispatch drain |
