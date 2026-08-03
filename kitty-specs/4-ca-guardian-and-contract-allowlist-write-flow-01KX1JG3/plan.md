# Implementation Plan: 4.CA Guardian and Contract Allowlist Write Flow

**Branch**: `feat/3-credential-node-live-integration` | **Date**: 2026-07-09 | **Spec**: `kitty-specs/4-ca-guardian-and-contract-allowlist-write-flow-01KX1JG3/spec.md`  
**Input**: Feature specification from `kitty-specs/4-ca-guardian-and-contract-allowlist-write-flow-01KX1JG3/spec.md`

## Summary

本 mission 把原始方案的 V1 高风险能力从 follow-up 推进到 Gateway-controlled implementation：CA public wallet profile readiness、guardian/recover policy boundary、contract view allowlist、contract write prepare/approval/send、approve cap、catalog verifier、docs/security/completion audit。

技术策略是继续保持单一 TypeScript/Fastify Gateway 架构。CA 和合约能力不直接暴露原始 Portkey/aelf tools，而是通过 Gateway adapter/provider 接口接入，并复用既有 identity、policy、tx intent、approval、audit、metrics、OpenAPI 和 secret-scan 边界。默认行为仍然 fail closed；只有 operator 显式配置 CA provider 和结构化 contract allowlist 后，高风险路径才可用。真实 CA recover/guardian mutation 和真实 mainnet contract write 仍是 operator-gated manual evidence，不进入 CI。

## Technical Context

**Language/Version**: TypeScript 5.9.3, Node.js >=20, ESM  
**Primary Dependencies**: Fastify 5.10, Zod 4.4, Drizzle ORM 0.45 over SQLite, Vitest 4.1, existing `@portkey/eoa-agent-skills@1.2.6`; planned CA/provider research references `@portkey/ca-agent-skills@2.3.0` and `@blockchain-forever/aelf-node-skill@0.1.3` as official maintained open-source sources, isolated behind Gateway adapters rather than direct agent tools.  
**Storage**: Existing SQLite schema already supports `wallet_profiles.wallet_type='CA'`, `ca_hash`, `ca_address`, `tx_intents.operation='CONTRACT_WRITE'`, and approval/audit rows. No destructive migration is expected; only repository/service use may expand.  
**Testing**: Vitest unit/integration/contract/security tests, existing `scripts/secret-scan.ts`, existing `scripts/verify-nyxid-catalog.ts`, and `scripts/audit-original-plan.ts`. High-risk provider calls use deterministic mocks/fixtures; live writes are manual checklist only.  
**Target Platform**: Local/private Fastify Gateway on macOS/Linux behind NyxID Credential Node, with CA/contract providers running locally or through an operator-provided bridge.  
**Project Type**: Single backend service with OpenAPI/MCP wrapping, docs, scripts, tests, and Spec Kitty artifacts.  
**Performance Goals**: Allowlist validation and payload hashing are O(number of configured entries) with small operator-controlled lists; no O(n^2) high-frequency path. Contract view/write prepare should add negligible overhead compared with external RPC/provider latency.  
**Constraints**: No private key, mnemonic, manager key, guardian secret, wallet password, raw keystore, raw signed tx, Authorization header value, NyxID delegation token, real registration token, or chain funds in repository/CI. `sendAelfContractWrite` must accept only `prepareId`.  
**Scale/Scope**: Adds CA public wallet readiness plus allowlisted contract view/write; excludes Postgres, audit UI, tx poller, portfolio, cross-chain/eBridge, DEX, hardware wallet, MPC, and signer daemon.

## Charter Check

GATE status: PASS.

- SOLID / layered architecture: CA and contract logic must live in config/domain/service/adapter layers; routes only validate schema and delegate.
- TDD: policy, allowlist, provider sanitization, approval gates and catalog drift checks need tests with failing cases before or alongside implementation.
- Security: high-risk writes default disabled, require allowlist + approval, and fail closed on missing provider/approval/cap/schema.
- Business decoupling: CA provider, contract allowlist, caps and chain settings come from config/provider interfaces, not hard-coded service names.
- Git/Spec Kitty: mission 4 has its own mission slug and branch metadata; every WP needs at least one implementation commit.

Re-check after Phase 1: PASS, because the design reuses the current Gateway boundary and does not widen raw agent-facing tool access.

## Project Structure

### Documentation (this mission)

```
kitty-specs/4-ca-guardian-and-contract-allowlist-write-flow-01KX1JG3/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   └── ca-contract-allowlist-contract.md
└── tasks.md
```

### Source Code (repository root)

```
docs/
├── completion-audit.md
├── nyxid-aelf-gateway-operator-guide.md
└── security-review.md

scripts/
├── audit-original-plan.ts
├── secret-scan.ts
└── verify-nyxid-catalog.ts

src/
├── adapters/
│   ├── portkey-ca-adapter.ts
│   └── contract-write-adapter.ts
├── config/
│   └── policy.ts
├── domain/
│   ├── contract-allowlist.ts
│   ├── nyxid-catalog-contract.ts
│   └── secret-redaction.ts
├── routes/
│   ├── contract-view.ts
│   ├── contract-write.ts
│   └── wallets.ts
├── schemas/
│   ├── contract-view.ts
│   └── contract-write.ts
└── services/
    ├── contract-view-service.ts
    ├── contract-write-service.ts
    ├── transfer-service.ts
    └── wallet-service.ts

tests/
├── contract/
├── integration/
├── ops/
├── security/
└── unit/
```

**Structure Decision**: Keep the existing single-service backend. Add a small contract allowlist domain module and contract route/service layer. Extend existing CA adapter and wallet service instead of adding a parallel wallet subsystem. Use provider interfaces/mocks for CA and contract execution so production package or bridge details do not leak into domain services.

## Complexity Tracking

No charter violations are planned.

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| None | N/A | N/A |

## Phase 0 Research Summary

Key decisions are captured in `research.md`.

- Prefer official/maintained aelf ecosystem sources. The aelf skills hub currently lists `@portkey/ca-agent-skills@2.3.0` for Portkey CA registration/auth/guardian/transfer operations and `@blockchain-forever/aelf-node-skill@0.1.3` for node query/contract execution.
- Portkey CA docs distinguish read-only `view-call` from state-changing `forward-call`; Gateway must encode that separation in schema/service boundaries.
- Portkey CA docs describe keystore encryption and private-key memory lifecycle, but also mention MCP conversation password handling. Gateway must not replicate raw MCP behavior; wallet/guardian secrets stay in local config/provider/bridge, never agent request bodies.
- Directly exposing Portkey CA raw tools is rejected because the product requires Gateway policy, approval, audit and secret redaction.
- Contract allowlist begins as structured env/config JSON; runtime policy mutation and UI are deferred to mission 5.

## Phase 1 Design Summary

Detailed models are captured in `data-model.md`; API/policy contract is captured in `contracts/ca-contract-allowlist-contract.md`.

- `CaWalletPublicMetadata` extends existing wallet profile public output with CA fields and `secretExported=false`.
- `ContractAllowlistEntry` contains chainId, contractAddress, methodName, methodType, params schema, riskLevel and optional approve cap.
- `ContractViewRequest` is read-only and never creates approval or tx intent.
- `ContractWritePrepareRequest` creates a `CONTRACT_WRITE` tx intent with payloadHash, risk summary and approval event.
- `ContractWriteSendRequest` contains only `prepareId`.
- `GuardianBoundary` is policy/readiness only in this mission: forbidden operationIds remain absent; recover/mutation require a future explicit mission.

## Implementation Concern Map

### IC-01 - CA Provider Boundary And Public Metadata

- **Purpose**: Turn existing default-off CA seam into a configured provider boundary that can create/register CA public profiles without secret exposure.
- **Relevant requirements**: FR-001, FR-002, FR-003, FR-011, NFR-001, NFR-006
- **Affected surfaces**: `src/adapters/portkey-ca-adapter.ts`, `src/services/wallet-service.ts`, `src/routes/wallets.ts`, `src/schemas/wallet.ts`, repository tests, wallet/security tests
- **Sequencing/depends-on**: none
- **Risks**: Provider may return manager/private material; normalization must reject secret-bearing payloads before persistence/response.

### IC-02 - Structured Contract Allowlist Policy

- **Purpose**: Replace the current string-only write allowlist seam with a structured view/write policy model that validates chain, contract, method, params and approve caps.
- **Relevant requirements**: FR-004, FR-005, FR-007, NFR-003, NFR-006
- **Affected surfaces**: `src/config/policy.ts`, `src/domain/contract-allowlist.ts`, `tests/unit/contract-allowlist.test.ts`, ops tests
- **Sequencing/depends-on**: none
- **Risks**: Wildcard or loose string matching would violate the security model; parser must reject ambiguous entries.

### IC-03 - Contract View Route And Read-Only Provider

- **Purpose**: Add allowlisted contract view without signer, approval, tx intent or write-side effects.
- **Relevant requirements**: FR-004, FR-009, SC-003
- **Affected surfaces**: `src/routes/contract-view.ts`, `src/schemas/contract-view.ts`, `src/services/contract-view-service.ts`, `src/adapters/contract-view-adapter.ts` or a new contract provider interface, integration tests
- **Sequencing/depends-on**: IC-02
- **Risks**: Read-only calls routed through write provider can produce receipts instead of decoded results; tests must assert no signer/write methods are called.

### IC-04 - Contract Write Prepare/Approval/Send

- **Purpose**: Add `prepareAelfContractWrite` and `sendAelfContractWrite` using existing tx intent, approval, idempotency, payloadHash and audit patterns.
- **Relevant requirements**: FR-005, FR-006, FR-007, FR-008, FR-009, SC-004, SC-005
- **Affected surfaces**: `src/services/contract-write-service.ts`, `src/routes/contract-write.ts`, `src/schemas/contract-write.ts`, `src/db/repositories/tx-intent-repository.ts`, `src/services/approval-service.ts`, integration tests
- **Sequencing/depends-on**: IC-02
- **Risks**: Duplicating transfer logic can drift; extract or reuse shared approval/intent helpers only when it reduces real duplication without broad refactor.

### IC-05 - Catalog, Security, Docs And Completion Audit

- **Purpose**: Keep NyxID-visible tool surface curated while updating operator/security/completion evidence for mission 4.
- **Relevant requirements**: FR-010, FR-011, FR-012, NFR-001
- **Affected surfaces**: `src/domain/nyxid-catalog-contract.ts`, `scripts/verify-nyxid-catalog.ts`, `scripts/secret-scan.ts`, `docs/nyxid-aelf-gateway-operator-guide.md`, `docs/security-review.md`, `docs/completion-audit.md`, `scripts/audit-original-plan.ts`, contract/security tests
- **Sequencing/depends-on**: IC-01 through IC-04
- **Risks**: Catalog expansion must include only safe Gateway-curated operations; forbidden raw CA/recover/guardian/raw contract operations must remain absent.

## Risk And Rollback

- If CA provider integration is unstable, keep provider behind default-off config and deterministic mock provider tests; production docs can mark live CA provider as operator-gated until sanitized evidence exists.
- If contract allowlist parsing risks false acceptance, reject config at startup/load time and keep all contract routes disabled until a valid allowlist is present.
- If contract write provider throws before txId is known, keep the intent approved/retriable without marking it sent, matching transfer behavior.
- Rollback is local to new routes/config/domain/docs; existing EOA transfer path must remain unchanged except for shared helpers with tests.

## Validation Plan

Run at minimum:

```bash
pnpm test
pnpm build
pnpm lint
pnpm test:contract
pnpm test:security
pnpm exec tsx scripts/verify-nyxid-catalog.ts
pnpm exec tsx scripts/audit-original-plan.ts
```

Targeted tests expected from this mission:

```bash
pnpm test -- tests/unit/contract-allowlist.test.ts
pnpm test -- tests/integration/contract-allowlist-flow.test.ts
pnpm test -- tests/security/wallet-response-redaction.test.ts tests/security/redaction.test.ts
```

Manual/operator-gated validation:

- Portkey CA provider live registration/recover readiness, with sanitized evidence only.
- Allowlisted tiny-value contract write, with local approval and no secret values in captured output.
