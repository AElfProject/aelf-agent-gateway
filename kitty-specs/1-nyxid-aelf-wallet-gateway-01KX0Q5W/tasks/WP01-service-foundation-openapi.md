---
work_package_id: WP01
title: Service Foundation and OpenAPI Contract
dependencies: []
requirement_refs:
- FR-001
- FR-002
- FR-004
tracker_refs: []
planning_base_branch: feat/1-nyxid-aelf-wallet-gateway
merge_target_branch: feat/1-nyxid-aelf-wallet-gateway
branch_strategy: Planning artifacts for this mission were generated on feat/1-nyxid-aelf-wallet-gateway. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into feat/1-nyxid-aelf-wallet-gateway unless the human explicitly redirects the landing branch.
subtasks:
- T001
- T002
- T003
- T004
- T005
agent: "codex:gpt-5:reviewer-renata:reviewer"
shell_pid: "84410"
history:
- at: '2026-07-08T11:27:14Z'
  event: created
agent_profile: node-norris
authoritative_surface: .
create_intent:
- package.json
- pnpm-lock.yaml
- tsconfig.json
- vitest.config.ts
- .env.example
- src/app.ts
- src/server.ts
- src/plugins/trace.ts
- src/plugins/error-handler.ts
- src/plugins/openapi.ts
- src/routes/health.ts
- src/routes/chains.ts
- src/schemas/common.ts
- src/schemas/errors.ts
- tests/contract/openapi.test.ts
- tests/integration/health-chains.test.ts
execution_mode: code_change
owned_files:
- package.json
- pnpm-lock.yaml
- tsconfig.json
- vitest.config.ts
- .env.example
- src/app.ts
- src/server.ts
- src/plugins/trace.ts
- src/plugins/error-handler.ts
- src/plugins/openapi.ts
- src/routes/health.ts
- src/routes/chains.ts
- src/schemas/common.ts
- src/schemas/errors.ts
- tests/contract/openapi.test.ts
- tests/integration/health-chains.test.ts
role: implementer
tags: []
---

## ⚡ Do This First: Load Agent Profile

Load the assigned profile before reading or editing files:

```bash
/ad-hoc-profile-load node-norris
```

Then read `kitty-specs/1-nyxid-aelf-wallet-gateway-01KX0Q5W/spec.md`, `plan.md`, `contracts/aelf-wallet-gateway.openapi.yaml`, and this prompt.

## Objective

Create the service skeleton and NyxID-facing OpenAPI contract. This WP must make the repository runnable and testable before wallet/security work begins.

## Context

NyxID exposes one MCP tool per OpenAPI operation. Operation IDs are product surface, so they must be stable and covered by tests. The Gateway should bind to localhost by default and return a consistent error envelope with trace IDs.

## Subtasks

### T001 — Initialize TypeScript/pnpm project

- Create `package.json` with `dev`, `build`, `test`, `test:contract`, `test:integration`, `test:security`, `typecheck`, and `lint` scripts.
- Add TypeScript, Fastify, Zod, `@fastify/swagger`, `@fastify/swagger-ui`, Vitest, and supporting dev dependencies.
- Create `tsconfig.json`, `vitest.config.ts`, and `.env.example`.
- `.env.example` must contain placeholders only and must not include private keys, mnemonics, wallet passwords, raw keystores, or real tokens.

### T002 — Build app/server bootstrap

- Implement `src/app.ts` as the testable Fastify builder.
- Implement `src/server.ts` as the runtime entrypoint.
- Add trace plugin that creates or forwards a `traceId` and attaches it to responses.
- Add centralized error handler returning `{ ok:false, traceId, error:{ code,message,retriable,details } }`.

### T003 — Add OpenAPI generation

- Register OpenAPI 3.1 generation in `src/plugins/openapi.ts`.
- Serve `/openapi.json` and a local docs route if useful.
- Ensure route schemas produce operation IDs matching `contracts/aelf-wallet-gateway.openapi.yaml`.

### T004 — Implement health and chains routes

- Add `getAelfGatewayHealth`.
- Add `getAelfChains` returning at least `AELF` and `tDVV`.
- Keep handlers thin; no wallet provider dependency here.

### T005 — Add contract test harness

- Test that `/openapi.json` is valid JSON and contains the MVP operation IDs.
- Test `/health` and `/chains` through Fastify injection.
- Verify all error responses include `traceId`.

## Branch Strategy

Planning/base branch and merge target are both `feat/1-nyxid-aelf-wallet-gateway`. Implementation must occur in the Spec Kitty lane worktree assigned for WP01 after finalization.

## Definition of Done

- `pnpm test:contract` and relevant integration tests pass.
- OpenAPI includes stable operation IDs for MVP routes.
- No secret-looking values are introduced in `.env.example`.
- No broad `src/**` ownership spillover is needed.

## Activity Log

- 2026-07-08T11:38:20Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Assigned agent via action command
- 2026-07-08T11:54:12Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Ready for review: commit 0a23b61 implements Fastify OpenAPI gateway scaffold. Validation passed with bundled Node PATH: pnpm test:contract, pnpm test:integration, pnpm build, pnpm lint, pnpm test:security. Added .gitignore Node artifact ignores and pnpm-workspace.yaml esbuild allowBuilds as project-initialization/supply-chain support.
- 2026-07-08T11:54:27Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=84410 – Started review via action command
- 2026-07-08T11:59:56Z – user – shell_pid=84410 – Review passed: WP01 scaffold satisfies health/chains OpenAPI contract, trace/error envelope, localhost defaults, secret hygiene, live-route coverage, and required gates.
