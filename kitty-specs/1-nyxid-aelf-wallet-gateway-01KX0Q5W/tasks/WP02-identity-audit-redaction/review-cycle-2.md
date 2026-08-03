---
affected_files: []
cycle_number: 2
mission_slug: 1-nyxid-aelf-wallet-gateway-01KX0Q5W
reproduction_command:
reviewed_at: '2026-07-08T12:17:53Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP02
---

**Verdict**: Changes requested for WP02. The implementation is live-wired into `buildApp` and the automated gates pass, but the admin audit contract and bearer-auth boundary do not satisfy the WP/contract requirements.

**Issue 1: `listAelfAuditEvents` does not round-trip the canonical OpenAPI contract.**

- Evidence: `contracts/aelf-wallet-gateway.openapi.yaml:468` defines `/admin/audit-events` with `tags: [admin]`, a `limit` query parameter, and a 200 response that is a raw `AuditEventPublic[]`.
- Current implementation: `src/routes/admin.ts:9` uses `tags: ["audit"]`, defines no `limit` query schema, and returns `{ ok, traceId, events }`. `src/schemas/audit.ts:23` documents the same envelope shape.
- Generated OpenAPI confirms the drift: the route is tagged `audit`, has no `limit` parameter, and emits an object schema, not the contract array schema.
- Required fix: align the implementation with the canonical contract, or formally update the contract and all contract tests if the envelope is intentionally the new public shape. Add contract-test coverage for `/admin/audit-events` so operationId, tag, query parameter, response schema, and bearer security cannot drift again.

**Issue 2: bearer auth fails open when `GATEWAY_BEARER_TOKEN` is unset.**

- Evidence: `src/plugins/auth.ts:21` returns early for every route when `config.gatewayBearerToken === undefined`. `src/server.ts:4` loads this config for real startup, and `.env.example` does not define `GATEWAY_BEARER_TOKEN`.
- Reproduction: building the app without `gatewayBearerToken` allows `GET /chains` with no `Authorization` header to return 200, and allows `GET /admin/audit-events` with only NyxID admin headers to return 200.
- Why this blocks WP02: T007 requires the local Gateway bearer-token auth boundary, and the canonical contract declares `GatewayBearerAuth` as the service security scheme. A missing local token must not silently disable protection for non-public routes.
- Required fix: fail closed for protected routes when the token is missing, or reject startup/config in non-test runtime until the token is configured. Keep public exceptions explicit, and add integration coverage for the unset-token case.

**Issue 3: `containsForbiddenSecret` is a production export with no production caller.**

- Evidence: `src/domain/secret-redaction.ts:31` exports `containsForbiddenSecret`, but `rg` shows it is only imported by `tests/security/redaction.test.ts`.
- Why this blocks WP02: the review prompt's dead-code anti-pattern requires every new public function/module to have a live production caller, excluding tests.
- Required fix: move this helper into test code, make it non-public, or connect it to a real production/security gate if it is intended to be part of runtime behavior.

**Validation run**

- `pnpm test`: passed, 5 files / 15 tests.
- `pnpm build`: passed.
- `pnpm lint`: passed.
- `pnpm test:security`: passed, 1 security file plus secret hygiene subset.
- `pnpm test:contract`: passed, but currently only covers WP01 paths and misses the WP02 admin audit route drift above.

**Downstream note**

WP04, WP05, WP07, and WP08 depend on WP02. After fixing and recommitting WP02, downstream agents should rebase before continuing.
