# Implementation Plan: 6.Local Approval and Audit Dashboard

**Branch**: `feat/5-production-persistence-operator-readiness` | **Date**: 2026-07-09 | **Spec**: `kitty-specs/6-local-approval-audit-dashboard-01KX2MXG/spec.md`  
**Input**: Feature specification from `kitty-specs/6-local-approval-audit-dashboard-01KX2MXG/spec.md`

## Summary

Mission 6 adds the missing human-facing local workflow from the original NyxID + local aelf Wallet Gateway plan: a browser approval page for prepared transfer/contract-write approvals and an admin-only audit dashboard. The implementation stays inside the existing Fastify backend and avoids a separate frontend framework because the required UI is small, local/private, offline-capable, and security-sensitive. Fastify is actively maintained and already in the project; using server-rendered HTML plus centralized escaping/security headers gives the smallest safe surface.

The design preserves the established Gateway boundary: agent-facing OpenAPI/MCP tools remain curated and JSON-oriented, UI routes are not agent catalog tools, and human actions reuse the existing `ApprovalService` state machine. Audit UI is read-only, admin-only, bounded, escaped, and backed by the existing audit service/repository.

## Technical Context

**Language/Version**: TypeScript 5.9.3, Node.js >=20, ESM  
**Primary Dependencies**: Fastify 5.10, Zod 4.4, Drizzle ORM 0.45, Vitest 4.1, existing Gateway auth/trace/audit plugins. No new frontend framework is planned; use maintained Fastify route primitives and local HTML rendering helpers.  
**Storage**: Existing SQLite/Postgres repository bundle for wallet profiles, tx intents, approval events, and audit events. No schema migration is expected unless task analysis finds missing audit fields.  
**Testing**: Vitest unit/integration/contract/security tests. UI tests use Fastify `app.inject()` to validate rendered HTML, form POST behavior, auth, security headers, escaping, and catalog absence. No browser or external network required for CI.  
**Target Platform**: Local/private Fastify Gateway on macOS/Linux, usually behind NyxID Credential Node and opened in a local browser.  
**Project Type**: Single backend service with server-rendered local HTML routes, OpenAPI JSON routes, scripts, docs, tests, and Spec Kitty artifacts.  
**Performance Goals**: Audit dashboard queries are bounded by `limit`/`offset`; default limit stays small and max limit is enforced. Approval page lookup is O(1) repository/service lookup by approval ID.  
**Constraints**: No private key, mnemonic, manager key, guardian secret, wallet password, wallet password source, raw keystore, keystore path, raw signed tx, bearer value, NyxID delegation token, DSN password, API key, request/response raw body, or provider raw internals may render in HTML or docs. UI routes must not appear as NyxID agent-facing operationIds.  
**Scale/Scope**: Adds one approval detail page/form flow, one admin audit dashboard, shared UI rendering/security helpers, and documentation/audit updates. Excludes public SaaS dashboard, mobile push approval, mutable policy editor, cross-chain/eBridge, DEX, hardware wallet, MPC, and external signer daemon.

## Charter Check

GATE status: PASS.

- SOLID / layered architecture: routes should only orchestrate auth/request parsing/rendering; approval decisions stay in `ApprovalService`, audit data stays in `AuditService`, HTML escaping/security headers stay in dedicated UI helpers.
- TDD: write failing integration/security tests for approval render, approve/deny form, audit dashboard auth/filtering, escaping and catalog absence before implementation.
- Security: UI is a new human surface and must be treated as high-risk for accidental secret exposure. All dynamic values are escaped; no external assets; no GET mutation.
- Business decoupling: no hard-coded third-party service assumptions. UI uses Gateway services, not raw providers.
- Git/Spec Kitty: Mission 6 has index `6`, a dedicated mission slug, and will be decomposed into reviewable WPs.

Re-check after Phase 1: PASS expected, because the design adds a local UI shell around existing service contracts and does not widen signer/NyxID/catalog boundaries.

## Project Structure

### Documentation (this mission)

```
kitty-specs/6-local-approval-audit-dashboard-01KX2MXG/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   └── local-ui-contract.md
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
├── app.ts
├── domain/
│   └── nyxid-catalog-contract.ts
├── routes/
│   ├── approvals.ts
│   ├── admin.ts
│   └── ui.ts              # or focused local-ui route/helper module if tasking chooses
├── schemas/
│   ├── approval.ts
│   └── audit.ts
├── services/
│   ├── approval-service.ts
│   └── audit-service.ts
└── ui/
    ├── html.ts            # escaping, layout, headers
    ├── approval-page.ts
    └── audit-dashboard.ts

tests/
├── contract/
├── integration/
├── security/
└── unit/
```

**Structure Decision**: Keep one backend service and add a tiny `src/ui/` layer for pure rendering helpers. Prefer existing `src/routes/approvals.ts` and `src/routes/admin.ts` for route registration so API and UI route ownership remains clear. Do not introduce React/Vite/Next because the mission requires offline local forms, not an app shell.

## Complexity Tracking

No charter violations are planned.

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| None | N/A | N/A |

## Phase 0 Research Summary

Research to capture in `research.md`:

- Server-rendered HTML vs frontend framework for a local/private Gateway approval UI.
- Fastify route behavior for content negotiation and non-OpenAPI HTML routes.
- Safe form POST pattern without JavaScript: auth required, POST-only mutation, no-store headers, escaped result page.
- HTML escaping and security headers needed for local admin UI.
- Existing approval/audit service data availability for transfer and contract-write summaries.

Expected decisions:

- Use Fastify server-rendered HTML and shared escaping helpers.
- Do not add a frontend framework or CDN assets in Mission 6.
- Keep UI routes out of OpenAPI route schemas and NyxID catalog operation IDs.
- Reuse existing `/approvals/:approvalId` JSON behavior for API clients when `Accept: application/json`; serve HTML for browser/default HTML accept if compatible, or add `/ui/approvals/:approvalId` while keeping existing `approvalUrl` stable via redirect/rendering. Tasks will choose the least breaking route shape after reading current route handlers.

## Phase 1 Design Summary

Detailed UI contracts go into `contracts/local-ui-contract.md`; data fields go into `data-model.md`; operator validation goes into `quickstart.md`.

- `HtmlResponsePolicy` helper sets `Content-Type: text/html; charset=utf-8`, `Cache-Control: no-store`, `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, and `Referrer-Policy: no-referrer`.
- `escapeHtml(value)` and small render helpers handle all dynamic text. No unescaped provider/audit values enter templates.
- Approval page renderer consumes `ApprovalSummary` plus tx intent summary and renders transfer/contract write public fields.
- Form submit route maps `decision=approve|deny` to existing `ApprovalService.decideAelfApproval` or equivalent method; it never signs or sends.
- Audit dashboard renderer consumes bounded `AuditEventAdminRecord[]`, filter state, and pagination metadata.
- OpenAPI/catalog contracts continue to include only safe JSON agent tools; HTML routes are route-only, not MCP tools.

## Implementation Concern Map

### IC-01 - Local UI Rendering And Security Headers

- **Purpose**: Establish reusable escaped HTML rendering and defensive headers for all Mission 6 pages.
- **Relevant requirements**: FR-007, FR-008, NFR-001, NFR-002, NFR-003
- **Affected surfaces**: `src/ui/html.ts`, UI unit/security tests
- **Sequencing/depends-on**: none
- **Risks**: A missed escaping path can leak script-like or secret-looking values; centralize rendering to reduce duplication.

### IC-02 - Approval Detail Page And Form Actions

- **Purpose**: Let a human review and approve/deny prepared transfer or contract write approvals from a local browser.
- **Relevant requirements**: FR-001, FR-002, FR-003, FR-009, SC-001, SC-002
- **Affected surfaces**: `src/routes/approvals.ts`, `src/ui/approval-page.ts`, `src/services/approval-service.ts` if summary shape needs extension, approval integration tests
- **Sequencing/depends-on**: IC-01
- **Risks**: Must not weaken existing JSON API or allow GET mutation; contract write summary must not look like a transfer with misleading fields.

### IC-03 - Admin Audit Dashboard

- **Purpose**: Add an admin-only read-only HTML audit dashboard with bounded filters/pagination.
- **Relevant requirements**: FR-004, FR-005, FR-007, FR-008, SC-003
- **Affected surfaces**: `src/routes/admin.ts`, `src/ui/audit-dashboard.ts`, `src/schemas/audit.ts`, `src/services/audit-service.ts` if filter parsing is insufficient, admin/audit integration tests
- **Sequencing/depends-on**: IC-01
- **Risks**: Query parsing must remain bounded; dashboard must not reveal request/response hashes as raw payloads or expose provider error internals.

### IC-04 - Catalog, Security And Regression Guards

- **Purpose**: Prove local UI does not expand agent-facing tool surface and does not leak secrets.
- **Relevant requirements**: FR-006, FR-007, FR-009, NFR-001
- **Affected surfaces**: `src/domain/nyxid-catalog-contract.ts`, `scripts/verify-nyxid-catalog.ts`, `scripts/secret-scan.ts`, `tests/contract/*`, `tests/security/*`
- **Sequencing/depends-on**: IC-02, IC-03
- **Risks**: HTML routes may accidentally get schemas/operationIds and show up in OpenAPI; tests must catch this.

### IC-05 - Docs, Completion Audit And Original-Plan Checker

- **Purpose**: Move local approval UI and audit UI from deferred to implemented evidence while keeping mobile push/public dashboard future work explicit.
- **Relevant requirements**: FR-010, SC-005
- **Affected surfaces**: `docs/completion-audit.md`, `docs/security-review.md`, `docs/nyxid-aelf-gateway-operator-guide.md`, `scripts/audit-original-plan.ts`, Mission 6 acceptance artifacts
- **Sequencing/depends-on**: IC-02 through IC-04
- **Risks**: Docs must not claim hosted/mobile approval integration; only local web approval and audit dashboard are in scope.

## Risk And Rollback

- If approval UI has any secret exposure risk, disable or do not register the HTML route; JSON approval API remains the fallback.
- If audit dashboard is too broad, keep only a bounded minimal table and preserve the existing admin audit JSON endpoint.
- If content negotiation risks breaking API clients, use an additive local UI route while keeping existing JSON behavior unchanged.
- Rollback is route removal plus docs rollback; no wallet material or tx state should be deleted.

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
pnpm test -- tests/unit/html-rendering.test.ts
pnpm test -- tests/integration/approval-ui.test.ts
pnpm test -- tests/integration/audit-dashboard.test.ts
pnpm test -- tests/contract/nyxid-catalog.test.ts tests/contract/openapi.test.ts
pnpm test -- tests/security/local-ui-boundary.test.ts
```

Manual/operator validation:

- Open local approval URL in browser with a mock prepared transfer.
- Open admin audit dashboard locally and confirm rows/filters render.
- Confirm no external assets are requested and no secrets appear in page source.
