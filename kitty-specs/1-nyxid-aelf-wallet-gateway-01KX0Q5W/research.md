# Research: 1.NyxID aelf Wallet Gateway

**Date**: 2026-07-08  
**Mission**: `1-nyxid-aelf-wallet-gateway-01KX0Q5W`

## Decision: Use NyxID OpenAPI wrapping instead of writing a custom MCP server

- **Chosen**: Publish a stable OpenAPI 3.1 contract from the Gateway and register it as a custom NyxID service.
- **Rationale**: NyxID official docs state that REST APIs with OpenAPI 3.0/3.1 specs are exposed as typed MCP tools, one tool per operation, and tool names come from `operationId`. This matches the product requirement to keep the agent-facing surface small and stable.
- **Alternatives considered**:
  - Custom MCP server in Gateway: rejected because NyxID already provides MCP wrapping and credential injection, and duplicating MCP logic increases attack surface.
  - Directly expose raw Portkey/aelf skills to agent: rejected because raw skills include high-risk wallet/contract operations that Gateway must filter and approve.
- **Evidence**: `https://raw.githubusercontent.com/ChronoAIProject/NyxID/main/docs/quickstarts/mcp-wrapping.md`

## Decision: Use NyxID Credential Node for localhost/private routing

- **Chosen**: Gateway listens on localhost/private network by default; NyxID routes requests through Credential Node.
- **Rationale**: NyxID Node Proxy docs describe outbound WebSocket routing from private host to NyxID, local credential injection by the node, and no inbound port requirement. This satisfies the requirement that wallet signing credentials stay local.
- **Alternatives considered**:
  - Public Gateway endpoint: rejected for MVP because it expands the exposed attack surface.
  - Generic tunnel service: rejected because NyxID Credential Node already integrates with audit and service routing.
- **Evidence**: `https://raw.githubusercontent.com/ChronoAIProject/NyxID/main/docs/quickstarts/node-proxy.md`

## Decision: Build Gateway as TypeScript Fastify service

- **Chosen**: TypeScript + Fastify + Zod + `@fastify/swagger`.
- **Rationale**: The Gateway is contract-heavy and security-sensitive. TypeScript gives compile-time schema discipline, Fastify is a long-running open-source HTTP framework, Zod centralizes input validation, and `@fastify/swagger` supports OpenAPI generation for NyxID.
- **Current package evidence**:
  - `fastify` 5.10.0, MIT, `git+https://github.com/fastify/fastify.git`
  - `zod` 4.4.3, MIT, `git+https://github.com/colinhacks/zod.git`
  - `@fastify/swagger` 9.7.0, MIT, `git+https://github.com/fastify/fastify-swagger.git`
  - `@fastify/swagger-ui` 6.0.0, MIT, `git+https://github.com/fastify/fastify-swagger-ui.git`
- **Alternatives considered**:
  - Bun-first service: acceptable later, but Node 20+ is more conservative for long-term server deployment and CI portability.
  - Express: rejected because Fastify's schema-first plugin ecosystem aligns better with OpenAPI and typed validation.

## Decision: Use SQLite through repository interfaces for MVP, keep Postgres-ready boundary

- **Chosen**: SQLite MVP schema with Drizzle ORM and repository interfaces.
- **Rationale**: The source方案 calls for SQLite in MVP and Postgres in production. Drizzle provides typed SQL modeling without hiding too much database behavior; repository interfaces keep production storage migration localized.
- **Current package evidence**:
  - `drizzle-orm` 0.45.2, Apache-2.0, `git+https://github.com/drizzle-team/drizzle-orm.git`
- **Alternatives considered**:
  - Raw SQL only: viable but less type-safe and easier to drift from schema.
  - Postgres from day one: deferred to production hardening because MVP is local-first and should minimize setup.

## Decision: Use official aelf skill ecosystem packages behind adapters

- **Chosen**:
  - `@portkey/eoa-agent-skills` for MVP EOA wallet capabilities.
  - `@portkey/ca-agent-skills` as V1/V2 extension seam.
  - `@blockchain-forever/aelf-node-skill` for node reads and transaction result.
  - `@aelfscan/agent-skills` for Explorer read-only data.
- **Rationale**: The user explicitly provided the aelf repos, and the aelf skill hub catalog routes wallet, CA, node, and explorer concerns to these packages. Wrapping them behind Gateway adapters lets us use maintained open-source packages without exposing their entire raw tool surface to agents.
- **Current package evidence**:
  - `@portkey/eoa-agent-skills` 1.2.6, MIT, `git+https://github.com/Portkey-Wallet/eoa-agent-skills.git`
  - `@portkey/ca-agent-skills` 2.3.0, MIT, `git+https://github.com/Portkey-Wallet/ca-agent-skills.git`
  - `@blockchain-forever/aelf-node-skill` 0.1.3, MIT, `git+https://github.com/AElfProject/aelf-node-skill.git`
  - `@aelfscan/agent-skills` 0.2.2, MIT, `git+https://github.com/AelfScanProject/aelfscan-skill.git`
  - `AElfProject/aelf-skills` README snapshot lists current routing/catalog entries and tool counts.
- **Alternatives considered**:
  - Implement aelf RPC and Portkey flows from scratch: rejected because maintained ecosystem packages already cover core capabilities.
  - Use raw MCP skills directly from NyxID: rejected because Gateway must enforce user approval, risk policy, idempotency, redaction, and forbidden tool absence.
- **Evidence**:
  - `https://github.com/AElfProject/aelf-skills`
  - `https://raw.githubusercontent.com/AElfProject/aelf-skills/main/skills-catalog.json`

## Decision: Use Decimal.js for token amount conversion

- **Chosen**: Decimal.js for human amount to raw amount conversion.
- **Rationale**: ELF uses decimal precision, and JS floating point would create asset-safety risk. Decimal.js is MIT and purpose-built for decimal arithmetic.
- **Current package evidence**:
  - `decimal.js` 10.6.0, MIT, `git+https://github.com/MikeMcl/decimal.js.git`
- **Alternatives considered**:
  - Native `number`: rejected due precision loss.
  - BigInt-only parser: possible, but Decimal.js reduces parser complexity while tests still enforce precision boundaries.

## Decision: Treat security tests as first-class contract

- **Chosen**: Vitest unit/security/contract/integration tests, with explicit secret-denylist assertions.
- **Rationale**: The mission's highest risk is secret leakage and unauthorized chain writes. Tests must fail before implementation if response/log/audit payloads include forbidden fields or if send can bypass approval.
- **Current package evidence**:
  - `vitest` 4.1.10, MIT, `git+https://github.com/vitest-dev/vitest.git`
  - `pino` 10.3.1, MIT, `git+https://github.com/pinojs/pino.git`
- **Alternatives considered**:
  - Manual-only review: rejected because repeated security invariants need automated gates.

## Open Questions Resolved by Default

- **CA wallet support**: Defer beyond MVP, keep adapter seam and policy docs.
- **Contract writes**: Defer beyond MVP except Token Transfer through transfer flow; future writes require allowlist and stronger approval.
- **Production DB**: Postgres-ready repository boundary, but SQLite for local MVP.
- **Approval UI**: Local approval API/page is MVP; NyxID/mobile approval is V1.
