# Implementation Plan: 3.Credential Node Live Integration and NyxID Catalog Verification

**Branch**: `feat/3-credential-node-live-integration` | **Date**: 2026-07-09 | **Spec**: `kitty-specs/3-credential-node-live-integration-01KX1E8S/spec.md`
**Input**: Feature specification from `kitty-specs/3-credential-node-live-integration-01KX1E8S/spec.md`

## Summary

本 mission 将 NyxID Credential Node 集成从 operator docs 推进到可验证契约：提供 custom service / node routing 命令模板、catalog operationId drift verifier、本地确定性 node-routed harness、安全 credential injection 边界测试、live hosted checklist/evidence 模板，并同步 completion audit 与 security review。

技术策略是保持 Gateway 当前 TypeScript/Fastify 单服务结构，不引入真实 NyxID hosted 依赖到 CI。自动化只验证仓库内可确定的事实：OpenAPI catalog 安全、模拟 Credential Node 能把 localhost Gateway 请求路由成功、Gateway bearer credential 与 wallet signing credential 完全分离、公共/错误路径不泄漏 secrets。真实 NyxID node registration 和 hosted catalog evidence 由 operator 手工执行并提交脱敏证据。

## Technical Context

**Language/Version**: TypeScript 5.9.3, Node.js >=20, ESM  
**Primary Dependencies**: Fastify 5.10, `@fastify/swagger`, `@fastify/swagger-ui`, Zod 4.4, Vitest 4.1, YAML parser, current NyxID CLI/docs as operator contract rather than runtime dependency  
**Storage**: Existing SQLite repositories only; this mission should not add production tables. Live evidence is a sanitized markdown/json-like checklist artifact, not application state.  
**Testing**: Vitest unit/contract/integration/security tests, existing `scripts/secret-scan.ts`, new catalog verifier script exercised by `pnpm test:contract` or a dedicated command  
**Target Platform**: Local/private Gateway process on macOS/Linux behind NyxID Credential Node outbound WebSocket route  
**Project Type**: Single Fastify backend service with docs, scripts, tests, and Spec Kitty contract artifacts  
**Performance Goals**: Local routing harness adds negligible overhead; catalog verifier should complete in under one second on generated OpenAPI in normal CI conditions  
**Constraints**: No real NyxID registration token, node auth token, Gateway bearer value, wallet password, private key, mnemonic, raw keystore, signer env value, or chain funds in CI/repo. Gateway remains localhost/private by default.  
**Scale/Scope**: 16 existing safe Gateway operations; one Credential Node custom-service route; no CA guardian, contract write allowlist, Postgres, UI, cross-chain, DEX, hardware wallet, MPC, or external signer daemon work in this mission.

## Charter Check

GATE status: PASS.

- SOLID / layered architecture: new production code should stay in config/domain/script/test-support boundaries and avoid mixing route logic with verification policy.
- TDD: implement catalog verifier, credential boundary, and routing harness tests before or alongside code.
- Security: fail closed on catalog drift, public bind risk, missing Gateway bearer injection, or forbidden credential names.
- Business decoupling: NyxID host, service slug, node id, Gateway URL, and credential names are configuration/templates, not hard-coded production values.
- Git/Spec Kitty: one mission branch exists; each WP needs at least one implementation commit.

Re-check after Phase 1: PASS, because the selected design keeps real hosted NyxID credentials manual/operator-gated and avoids new signer surface.

## Project Structure

### Documentation (this mission)

```
kitty-specs/3-credential-node-live-integration-01KX1E8S/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   └── nyxid-credential-node-contract.md
└── tasks.md
```

### Source Code (repository root)

```
docs/
├── nyxid-aelf-gateway-operator-guide.md
├── security-review.md
└── completion-audit.md

scripts/
├── audit-original-plan.ts
├── secret-scan.ts
└── verify-nyxid-catalog.ts

src/
├── config/
│   └── nyxid-credential-node.ts
├── domain/
│   ├── nyxid-catalog-contract.ts
│   └── secret-redaction.ts
└── plugins/
    ├── auth.ts
    ├── openapi.ts
    └── trace.ts

tests/
├── contract/
│   ├── openapi.test.ts
│   └── nyxid-catalog.test.ts
├── integration/
│   └── credential-node-routing.test.ts
├── security/
│   └── credential-node-boundary.test.ts
└── support/
    └── credential-node-harness.ts
```

**Structure Decision**: Keep the existing single-service backend structure. Add small domain/config helpers and test support only where implementation needs reusable validation. Operator artifacts live in `docs/` and mission `contracts/`; scripts remain in `scripts/`.

## Complexity Tracking

No charter violations are planned.

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| None | N/A | N/A |

## Phase 0 Research Summary

Key decisions are captured in `research.md`.

- Use official NyxID docs as the source for node routing semantics: Credential Node keeps credentials local, receives request metadata over WebSocket, and injects credentials locally.
- Treat fallback from node route to standard hosted proxy as unsafe for wallet signing context; docs/checks must require node-bound routed evidence before declaring live.
- Keep CI deterministic with a local harness instead of real NyxID hosted calls.
- Extend catalog checks around existing Gateway OpenAPI operationIds rather than adding MCP-specific routes.

## Phase 1 Design Summary

Detailed models are captured in `data-model.md`; operator contract is captured in `contracts/nyxid-credential-node-contract.md`.

- `NyxidCredentialNodeProfile` describes local/private host, service slug, node id, and Gateway bearer credential source name.
- `NyxidCatalogContract` defines safe and forbidden operationIds and drift behavior.
- `NodeRoutedRequestEvidence` captures sanitized routing proof with traceId and node route metadata.
- `LiveVerificationEvidence` captures manual hosted proof without credential values.

## Implementation Concern Map

### IC-01 - NyxID Operator Contract And Live Evidence

- **Purpose**: Give operators exact registration, node binding, daemon lifecycle, MCP config, evidence, and troubleshooting steps without committing secrets.
- **Relevant requirements**: FR-001, FR-002, FR-006, FR-007, FR-008, FR-010
- **Affected surfaces**: `docs/nyxid-aelf-gateway-operator-guide.md`, `docs/security-review.md`, `docs/completion-audit.md`, `kitty-specs/3-credential-node-live-integration-01KX1E8S/contracts/nyxid-credential-node-contract.md`, `kitty-specs/3-credential-node-live-integration-01KX1E8S/quickstart.md`
- **Sequencing/depends-on**: none
- **Risks**: Current NyxID CLI syntax may differ by release; phrase commands as templates and require operator confirmation from installed CLI help during live run.

### IC-02 - Catalog Drift Verifier

- **Purpose**: Fail loudly when the Gateway OpenAPI catalog no longer matches the approved NyxID-safe tool surface.
- **Relevant requirements**: FR-004, FR-009, NFR-004
- **Affected surfaces**: `src/domain/nyxid-catalog-contract.ts`, `scripts/verify-nyxid-catalog.ts`, `tests/contract/nyxid-catalog.test.ts`, `tests/contract/openapi.test.ts`, `package.json`
- **Sequencing/depends-on**: none
- **Risks**: Duplicating operationId lists can drift; use a shared domain contract and make tests/scripts consume the same source of truth.

### IC-03 - Local Credential Node Routing Harness

- **Purpose**: Prove node-routed localhost access and Gateway bearer injection without a real NyxID account or hosted node token.
- **Relevant requirements**: FR-003, FR-005, FR-007, NFR-002, NFR-006
- **Affected surfaces**: `tests/support/credential-node-harness.ts`, `tests/integration/credential-node-routing.test.ts`, `src/config/nyxid-credential-node.ts` if reusable validation is needed
- **Sequencing/depends-on**: IC-02 for shared safe operation expectations where applicable
- **Risks**: Harness must not accidentally simulate wallet signer credentials; keep fixture credential names limited to Gateway bearer and identity headers.

### IC-04 - Credential Boundary And Secret Scan Hardening

- **Purpose**: Ensure docs, fixtures, evidence, headers, and automated output do not expose wallet signing material or NyxID delegation values.
- **Relevant requirements**: FR-005, FR-008, NFR-001, NFR-005
- **Affected surfaces**: `scripts/secret-scan.ts`, `tests/security/credential-node-boundary.test.ts`, `src/domain/secret-redaction.ts`, docs and mission contracts
- **Sequencing/depends-on**: IC-01 because newly added docs/checklists must be included in scanning; IC-03 because harness output needs boundary assertions
- **Risks**: Existing scanner patterns are intentionally strict; templates must use safe placeholders and avoid secret-looking values.

## Risk And Rollback

- If verifier or harness causes false positives, rollback is limited to tests/scripts/docs; no production signer behavior changes are required.
- If a production helper is added for Credential Node bind checks, default behavior must be warn/fail-safe and configurable through env.
- If live hosted NyxID evidence cannot be produced during development, completion status must remain `contract-ready / operator-live pending`, not falsely marked as fully live-verified.

## Validation Plan

Run at minimum:

```bash
pnpm test
pnpm build
pnpm lint
pnpm test:contract
pnpm test:security
pnpm exec tsx scripts/audit-original-plan.ts
```

Additional expected command after implementation:

```bash
pnpm exec tsx scripts/verify-nyxid-catalog.ts
```

Manual live validation is documented in `quickstart.md` and the operator guide. It must not be required for CI and must never record real secrets.
