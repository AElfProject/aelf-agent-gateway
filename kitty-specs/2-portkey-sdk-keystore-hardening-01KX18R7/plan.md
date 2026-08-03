# Implementation Plan: 2.Portkey SDK Keystore Hardening

**Branch**: `feat/2-portkey-sdk-keystore-hardening` | **Date**: 2026-07-09 | **Spec**: [spec.md](spec.md)
**Input**: Feature specification from `kitty-specs/2-portkey-sdk-keystore-hardening-01KX18R7/spec.md`

## Summary

This mission turns the first mission's mock/provider seam into a production-capable EOA signer boundary while preserving the existing NyxID-facing API contract. The design keeps Portkey/aelf package details behind an anti-corruption adapter, validates local keystore configuration before real signing can be enabled, and strengthens automated secret-exposure gates across API responses, persistence, logs, audit, and generated OpenAPI examples.

## Technical Context

**Language/Version**: TypeScript 5.9 on Node.js >=20 with NodeNext modules  
**Primary Dependencies**: Fastify 5, Zod 4, Drizzle/SQLite, `@portkey/eoa-agent-skills` 1.2.6, `@blockchain-forever/aelf-node-skill` 0.1.3 as an optional chain boundary reference  
**Storage**: Existing SQLite Gateway DB for public wallet metadata, tx intents, approvals, and audit; local filesystem/Portkey wallet directory for encrypted wallet material; no raw keystore in DB  
**Testing**: Acceptance-test-first for HTTP behaviors; unit tests for config validation/sanitization/idempotency; integration tests through Fastify HTTP surface; security scan for response/log/DB/doc fixtures  
**Target Platform**: Local/private Gateway host on macOS/Linux with localhost or Credential Node routing  
**Project Type**: Single Node.js backend service with REST/OpenAPI surface  
**Performance Goals**: Local config/health/wallet list p95 under 500ms; remote provider operations either complete under 5s or return traceable retryable errors  
**Constraints**: Production real signer mode fails closed when bearer auth, provider mode, wallet directory, password source, or storage rules are missing; no agent-facing operation accepts wallet secrets  
**Scale/Scope**: Single-user/local operator path first, with existing owner isolation retained for multi-user future work

## Charter Check

*GATE: Passed before Phase 0 research. Re-check after Phase 1 design.*

- **Architectural Integrity**: Pass. External EOA behavior remains behind adapter/provider interfaces; services keep depending on Gateway-owned abstractions.
- **Decision Documentation**: Pass. Research records package choice, direct SDK/CLI import risk, and fallback strategy.
- **Specification Fidelity**: Pass. Every implementation concern maps to FR/NFR/C IDs from `spec.md`.
- **Test/Typecheck Gate**: Pass by plan. Required validation: `pnpm test`, `pnpm build`, `pnpm lint`, `pnpm test:contract`, `pnpm test:security`.
- **Test-First Development**: Pass by plan. Security-sensitive work starts with failing tests for config guard, secret sanitizer, persistence scan, signer gate, and idempotency.
- **Black-Box Integration Testing**: Pass by plan. HTTP integration tests assert external behavior; adapter unit tests cover translation/sanitization.
- **Living Documentation Sync**: Pass by plan. Operator guide, security review, completion audit, and manual tiny-amount checklist are updated in the same mission.
- **PRs-Only / High-Risk Git**: Pass. Current branch is `feat/2-portkey-sdk-keystore-hardening`; no push or merge without explicit operator instruction.

## Project Structure

### Documentation (this mission)

```
kitty-specs/2-portkey-sdk-keystore-hardening-01KX18R7/
├── plan.md              # This file (/spec-kitty.plan command output)
├── research.md          # Phase 0 output (/spec-kitty.plan command)
├── data-model.md        # Phase 1 output (/spec-kitty.plan command)
├── quickstart.md        # Phase 1 output (/spec-kitty.plan command)
├── contracts/           # Phase 1 output (/spec-kitty.plan command)
└── tasks.md             # Phase 2 output (/spec-kitty.tasks command - NOT created by /spec-kitty.plan)
```

### Source Code (repository root)

```
src/
├── adapters/
│   ├── portkey-eoa-adapter.ts       # Existing sanitizer and provider adapter boundary
│   └── portkey-eoa-runtime-provider.ts  # New real provider bridge, if runtime verification passes
├── config/
│   ├── env.ts                       # Runtime config composition
│   ├── policy.ts                    # Existing feature flags and production gates
│   └── eoa-runtime.ts               # New local signer/keystore config validation boundary
├── domain/
│   └── secret-redaction.ts          # Existing secret detection/redaction helpers extended as needed
├── routes/
│   └── health.ts                    # Non-sensitive provider diagnostics
├── services/
│   ├── wallet-service.ts            # Existing wallet orchestration, no provider internals
│   ├── balance-service.ts           # Existing balance orchestration
│   └── transfer-service.ts          # Existing approval/idempotency signer gate
└── app.ts                           # Wiring only

tests/
├── contract/openapi.test.ts
├── integration/
│   ├── health-chains.test.ts
│   ├── wallet-balance.test.ts
│   └── transfer-prepare-send.test.ts
├── security/
│   ├── wallet-response-redaction.test.ts
│   └── eoa-keystore-boundary.test.ts
└── unit/
    ├── eoa-runtime-config.test.ts
    └── portkey-eoa-adapter.test.ts
```

**Structure Decision**: Keep the repository as a single backend service. Add only narrow runtime/config/provider files beside existing adapter boundaries so Portkey/aelf package semantics cannot leak into wallet, transfer, route, or DB layers.

## Complexity Tracking

No charter violations are planned.

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| None | N/A | N/A |

## Implementation Concern Map

### IC-01 — Provider Selection and Runtime Compatibility

- **Purpose**: Select and verify the official open-source EOA package path without binding business code to package internals.
- **Relevant requirements**: FR-001, FR-003, FR-005, FR-006, NFR-003, NFR-007, C-006
- **Affected surfaces**: `package.json`, `pnpm-lock.yaml`, `src/adapters/`, `kitty-specs/2-portkey-sdk-keystore-hardening-01KX18R7/research.md`
- **Sequencing/depends-on**: none
- **Risks**: `@portkey/eoa-agent-skills` exposes TypeScript entrypoints in npm metadata; implementation must prove runtime/build compatibility or isolate the package behind a CLI/process bridge.

### IC-02 — Keystore Configuration Guard

- **Purpose**: Add a fail-closed local signer configuration boundary before real wallet creation or signing can run.
- **Relevant requirements**: FR-001, FR-002, NFR-006, C-001, C-002, C-003
- **Affected surfaces**: `src/config/env.ts`, `src/config/policy.ts`, `src/config/eoa-runtime.ts`, `.env.example`, `tests/unit/eoa-runtime-config.test.ts`
- **Sequencing/depends-on**: IC-01
- **Risks**: Overly strict local filesystem checks can block development; overly loose checks can enable unsafe production signer behavior.

### IC-03 — Public Metadata Sanitization and Persistence Safety

- **Purpose**: Ensure provider wallet responses and stored wallet profiles cannot contain private key, mnemonic, password, raw keystore, auth, delegation token, or secret-like values.
- **Relevant requirements**: FR-003, FR-004, FR-009, NFR-001, NFR-003, C-003
- **Affected surfaces**: `src/adapters/portkey-eoa-adapter.ts`, `src/domain/secret-redaction.ts`, `tests/security/`, `tests/integration/repositories.test.ts`
- **Sequencing/depends-on**: IC-01
- **Risks**: Provider error objects may carry sensitive nested payloads; tests must scan nested response, DB, and audit content rather than top-level fields only.

### IC-04 — Real Signer Behind Existing Approval Gate

- **Purpose**: Connect real sign+broadcast capability without changing `sendAelfTransfer({ prepareId })` or weakening approval/idempotency behavior.
- **Relevant requirements**: FR-006, FR-007, FR-008, NFR-002, NFR-004, C-004
- **Affected surfaces**: `src/services/transfer-service.ts`, `src/app.ts`, `src/adapters/portkey-eoa-runtime-provider.ts`, `tests/integration/transfer-prepare-send.test.ts`
- **Sequencing/depends-on**: IC-02, IC-03
- **Risks**: Broadcast failures after signing may not return txId; implementation must not mark SENT without txId and must provide manual verification guidance for ambiguous states.

### IC-05 — Observability, Docs, and Completion Audit

- **Purpose**: Keep operator-facing behavior, safety review, and original-plan audit aligned with the new real EOA capability.
- **Relevant requirements**: FR-010, FR-011, FR-012, NFR-001
- **Affected surfaces**: `docs/nyxid-aelf-gateway-operator-guide.md`, `docs/security-review.md`, `docs/completion-audit.md`, `tests/contract/openapi.test.ts`, `tests/e2e-write-small-amount/manual-checklist.md`
- **Sequencing/depends-on**: IC-02, IC-03, IC-04
- **Risks**: Documentation can accidentally include real secret-looking examples; docs must use safe placeholders and pass secret scan.

## Phase 0 Research Output

Research is captured in [research.md](research.md).

## Phase 1 Design Output

- Data model: [data-model.md](data-model.md)
- Runtime contract: [contracts/eoa-runtime-contract.md](contracts/eoa-runtime-contract.md)
- Quickstart: [quickstart.md](quickstart.md)

## Post-Design Charter Check

- **Architectural Integrity**: Pass. The design adds an ACL around EOA provider behavior and keeps services on existing interfaces.
- **Decision Documentation**: Pass. Dependency and runtime-shape tradeoffs are recorded in `research.md`.
- **Specification Fidelity**: Pass. IC map covers FR-001 through FR-012.
- **Test/Typecheck Gate**: Pass by plan with explicit validation commands.
- **Test-First Development**: Pass by plan; security-sensitive WPs must start red-first.
- **Black-Box Integration Testing**: Pass by plan; HTTP tests cover external behavior.
- **Living Documentation Sync**: Pass by plan; docs and completion audit are explicit implementation concerns.
- **PRs-Only / High-Risk Git**: Pass. No push/merge is planned in the plan phase.
