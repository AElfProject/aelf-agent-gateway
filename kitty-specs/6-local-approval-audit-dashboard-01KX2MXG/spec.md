# Feature Specification: 6.Local Approval and Audit Dashboard

**Mission ID**: `01KX2MXGR6F1RNGNGV2DNTW7AV`  
**Mission Type**: software-dev  
**Status**: Draft - ready for planning  
**Created**: 2026-07-09  
**Source Brief**: `/Users/project-owner/Downloads/NyxID+本地aelfWalletGateway方案.md`
**Previous Evidence**: `docs/completion-audit.md`, `docs/security-review.md`, `kitty-specs/5-production-persistence-operator-readiness-01KX1S4P/mission-review-report.md`

## Intent Summary

本 mission 补齐原始方案中仍未实现但属于产品闭环的本地 human workflow：本地 approval page / web approval dashboard，以及最小 audit UI。当前 Gateway 已具备 API 级 approval、audit、admin readiness、Postgres readiness、portfolio、tx poller 和 advanced policy；但原文 12.1 明确要求用户可以打开 `http://localhost:8787/approvals/{approvalId}` 审核 from/to/chain/symbol/amount/fee/memo/risk/expiration 并 approve/deny，原文 15.3 也要求 audit UI 最小展示时间、用户、agent/session、操作、wallet、chain、amount、risk、approval、txId、status、traceId。

本 mission 的目标不是做公网 SaaS 管理台，也不是把 operator controls 暴露给 agent。目标是在本地/private Gateway 内提供安全、可审计、可测试的 HTML UI，服务于人类审批和只读审计查看，同时继续保持 NyxID/agent 只能使用 Gateway-curated API tools。所有 wallet signing credentials、Gateway bearer values、NyxID delegation tokens、wallet password source、keystore paths、manager keys、guardian secrets、raw provider payload 和 raw signed transactions 仍不得进入 UI、HTML、logs、audit、OpenAPI examples 或测试输出。

## Users & Jobs To Be Done

| Actor | Job To Be Done | Success Outcome |
| --- | --- | --- |
| 普通用户 | 在浏览器中打开本地 approval 页面，审核 AI 准备的转账或合约写入并 approve/deny | 能看清不可变交易摘要，点击 approve/deny 后 API 状态正确更新，agent 仍只能用 prepareId send |
| 高级用户 | 用一个本地 dashboard 查看 pending/expired/terminal approvals 和最近 audit events | 能快速定位风险、traceId、txId、status，不看到任何 secret |
| Admin/Operator | 验证 dashboard 仅在本地/private/admin 边界内可用，不进入 NyxID agent catalog | OpenAPI/catalog 不新增 agent-facing UI operationId；UI 响应有安全 header 和 redaction |
| Reviewer/Security | 审查 UI 是否可能泄漏钱包密钥、token、DSN 或 provider internals | 自动化 render/HTML/security tests 证明无 secret 字段、无 raw payload、无 unsafe forms |

## Primary Scenarios

### Local approval page

1. `prepareAelfTransfer` 或 `prepareAelfContractWrite` 创建 approval，并返回 `approvalUrl`。
2. 用户在本机浏览器打开 `/approvals/{approvalId}`。
3. Gateway 渲染本地 HTML approval page，展示：
   - operation type
   - from / to / contract / method public fields
   - chainId
   - symbol / amount / rawAmount when applicable
   - estimated fee when available
   - memo when applicable
   - riskLevel
   - approval status
   - expiresAt
   - traceable prepareId / approvalId
4. 页面提供 approve / deny 表单按钮，表单提交到现有 approval API 或专用 form endpoint。
5. approve/deny 后页面重定向或渲染结果状态；重复提交、expired、denied、approved、wrong-user 情况必须 fail closed。

### Local audit dashboard

1. Admin 打开 `/admin/audit-dashboard` 或等价本地 route。
2. Dashboard 显示最近 audit events，支持 bounded pagination/filter link/query for status/operationId/walletId。
3. 每行显示原文要求的最小字段：time, user, agent/session, operation, wallet, chain, amount when present, risk, approval, txId, status, traceId。
4. Dashboard 不显示 request body、response body、Authorization、delegation token、wallet password source、keystore path、DSN、provider raw errors。
5. Dashboard 可以链接到 approval page 或 tx public result when safe。

### Dashboard safety boundary

1. UI routes must require the same Gateway authentication and NyxID identity boundary as API routes, with admin scope for audit dashboard.
2. UI routes must not be registered as agent-facing OpenAPI operations.
3. UI pages must send defensive headers such as `Content-Security-Policy`, `X-Content-Type-Options`, `Referrer-Policy`, and `Cache-Control: no-store`.
4. UI must escape all dynamic text. No inline untrusted HTML from provider/audit fields.
5. UI must remain usable without external CDN/assets. It should work offline on localhost/private network.

### Completion audit loop

1. `docs/completion-audit.md` moves Audit UI / local web approval dashboard from deferred to complete when implemented.
2. `docs/security-review.md` records UI-specific redaction and local/private boundary.
3. `scripts/audit-original-plan.ts` validates approval UI and audit UI evidence.
4. Catalog verifier proves UI/admin routes are not exposed to agent-facing NyxID catalog.

## Domain Language

| Term | Canonical Meaning | Avoid / Notes |
| --- | --- | --- |
| Local approval page | Human browser UI for a single approval event | Not a signer; not a wallet secret surface |
| Audit dashboard | Admin-only read-only HTML view over audit events | Not a mutable policy console |
| UI route | Fastify-served HTML route inside Gateway | Must not become NyxID MCP tool by default |
| Approval form endpoint | Human form POST for approve/deny action | Must preserve existing approval state machine |
| Rendered evidence | HTML/body tests proving fields and redaction | Not screenshots of real secrets |

## Functional Requirements

| ID | Requirement | Status | Acceptance Criteria |
| --- | --- | --- | --- |
| FR-001 | 系统必须提供本地 approval detail HTML page。 | Confirmed | `GET /approvals/{approvalId}` with browser accept returns escaped HTML containing public approval summary, risk, expiry and approve/deny controls. |
| FR-002 | Approval page 必须支持 approve / deny human action。 | Confirmed | Form/API submit transitions pending approval to approved/denied using existing `ApprovalService`; expired/terminal approvals cannot be changed. |
| FR-003 | Approval page 必须支持 transfer 和 contract write summary，且显示不可变 payload evidence。 | Confirmed | Transfer shows from/to/symbol/amount/fee/memo; contract write shows contract/method/params hash or sanitized params summary; both show prepareId/approvalId/payloadHash or equivalent immutable evidence. |
| FR-004 | 系统必须提供 admin-only audit dashboard HTML page。 | Confirmed | `GET /admin/audit-dashboard` requires admin scope and renders bounded audit rows with original-plan fields. |
| FR-005 | Audit dashboard 必须支持 bounded pagination/filtering。 | Confirmed | Query params for limit/offset/status/operationId/walletId are validated and passed to repository-backed audit list with safe defaults/max. |
| FR-006 | UI routes must not become agent-facing NyxID tools. | Confirmed | OpenAPI/catalog verifier keeps HTML UI routes absent from required agent operationIds and forbidden if operationIds appear. |
| FR-007 | UI rendering must be secret-safe and escaped. | Confirmed | Tests inject secret-looking audit/provider text and HTML/script-like values; rendered HTML escapes them and never includes secret values. |
| FR-008 | UI responses must include local/private defensive security headers. | Confirmed | Integration tests assert CSP, no-store cache, nosniff, referrer policy, and no external asset dependencies. |
| FR-009 | Existing JSON approval/admin APIs must remain backward compatible. | Confirmed | Existing approval, transfer, contract write, admin audit, contract/catalog tests stay green. |
| FR-010 | Operator docs, security review, completion audit and original-plan checker must be updated. | Confirmed | Docs cite Mission 6 evidence; audit script requires approval UI and audit dashboard evidence. |

## Non-Functional Requirements

| ID | Requirement | Status | Measurement |
| --- | --- | --- | --- |
| NFR-001 | Secret exposure count remains 0 across HTML, docs, tests, audit, and logs. | Confirmed | `pnpm test:security` and UI redaction tests pass. |
| NFR-002 | UI must not require external internet assets or CDN. | Confirmed | Rendered HTML uses inline safe CSS or local static asset only; tests assert no external `http(s)://` asset references. |
| NFR-003 | UI must be accessible enough for local human approval. | Confirmed | Buttons have explicit labels, status is text-visible, tables have headings, forms work without JavaScript. |
| NFR-004 | Dashboard queries must be bounded and avoid unbounded scans. | Confirmed | Limit max is enforced; tests cover invalid and over-limit query params. |
| NFR-005 | Mobile approval remains future/operator-gated unless implemented through local responsive UI only. | Confirmed | Mission may make pages responsive, but does not claim push/mobile identity integration. |

## Constraints

| ID | Constraint | Status | Rationale |
| --- | --- | --- | --- |
| C-001 | Do not expose private key, mnemonic, wallet password, raw keystore, manager key, guardian secret, raw signed tx, bearer value, delegation token, DSN password, API key, wallet password source, or keystore path in UI. | Confirmed | Preserves wallet/NyxID security boundary. |
| C-002 | Do not add UI routes to the agent-facing NyxID catalog. | Confirmed | UI is for local human/admin browser use, not MCP tools. |
| C-003 | Do not implement public multi-tenant SaaS dashboard in this mission. | Confirmed | Original plan recommends localhost/private Gateway. |
| C-004 | Do not implement mobile push / NyxID transaction approval integration in this mission unless it is purely documented as future work. | Confirmed | Requires external NyxID/mobile operator setup. |
| C-005 | Prefer maintained platform-native/open-source components. | Confirmed | Use Fastify routes and safe HTML rendering helpers; avoid adding an unmaintained frontend stack unless clearly justified. |

## In Scope

- HTML rendering helpers for safe escaping and security headers
- Local approval detail page for transfer/contract write approvals
- Human form submit flow for approve/deny using existing approval state machine
- Admin-only audit dashboard with filters/pagination
- UI integration/security tests
- Catalog verifier update to keep UI/admin routes out of agent tool surface
- Operator guide, security review, completion audit, original-plan audit update

## Out of Scope

- Hosted/public multi-tenant dashboard
- NyxID mobile push / Telegram approval
- New signer, wallet import/export/delete, CA recover, guardian mutation
- Cross-chain/eBridge, DEX, DAO/governance
- Mutable policy editor or admin config write UI
- External CDN or frontend build pipeline unless proven necessary

## Assumptions

- Existing `ApprovalService`, `AuditService`, and repository-backed audit list provide enough data for a useful minimal UI.
- Fastify can serve minimal HTML without introducing a separate frontend framework.
- Existing `approvalUrl` behavior can remain stable and simply become human-renderable.
- Contract write approval summaries can use sanitized fields already persisted in tx intent metadata and payload hash.

## Dependencies

| Dependency | Role | Expected Use |
| --- | --- | --- |
| ApprovalService | Human approval state transitions | Reuse existing approve/deny logic |
| AuditService | Admin audit rows | Reuse repository-backed pagination/filtering |
| Auth plugin / NyxID identity | UI access control | Require user/admin scope |
| OpenAPI/catalog verifier | Agent surface safety | Prove UI routes are not MCP tools |
| Secret scanner | Security gate | Extend to UI docs/tests and HTML fixtures |

## Risks

| Risk | Impact | Mitigation |
| --- | --- | --- |
| UI leaks secret-looking provider/audit fields | Critical security issue | Render sanitizer, escaped output, secret scan, negative fixtures |
| UI route accidentally becomes OpenAPI/MCP tool | Agent sees human/admin surface | Do not register UI in OpenAPI route schema; verifier forbids UI operationIds |
| CSRF-like form misuse on localhost | Incorrect approval/denial | Require Gateway auth/identity and exact approval owner; no GET mutation; no-store/CSP |
| Contract write summary is ambiguous | User approves wrong operation | Show operation, chain, contract, method, params hash/sanitized summary, risk, payloadHash |
| Dashboard query unbounded | Performance issue | Bounded limit and offset validation |

## Success Criteria

| ID | Outcome | Status | Measurement |
| --- | --- | --- | --- |
| SC-001 | A human can approve or deny a prepared transfer from local browser UI. | Confirmed | Integration test prepares transfer, renders page, posts approve/deny, then send behavior matches approval. |
| SC-002 | A human can inspect a contract write approval without seeing secrets or mutable payload fields. | Confirmed | Integration/security tests render contract approval summary with escaped params/payload hash. |
| SC-003 | Admin can view recent audit rows in a redacted dashboard. | Confirmed | Integration test renders audit table with expected fields and filters. |
| SC-004 | UI routes do not expand NyxID agent tool surface. | Confirmed | Catalog verifier and OpenAPI contract tests pass. |
| SC-005 | Original plan audit no longer lists Audit UI / local web approval dashboard as deferred. | Confirmed | `scripts/audit-original-plan.ts` and `docs/completion-audit.md` updated. |

## Acceptance Scenarios

1. **Approval page render**: Given a pending transfer approval, when the owner opens `/approvals/{approvalId}` with HTML accept, then the response contains public summary, risk, expiry, approve/deny controls, no secrets, and security headers.
2. **Approve via form**: Given a pending approval, when the owner submits approve from the page, then approval becomes `APPROVED` and `sendAelfTransfer({prepareId})` may proceed under existing rules.
3. **Deny via form**: Given a pending approval, when the owner submits deny from the page, then approval becomes `DENIED` and send fails without signer/provider call.
4. **Expired/terminal guard**: Given expired, approved, denied, or terminal approval, when form submit repeats, then state machine blocks invalid mutation and no signer/provider call happens.
5. **Contract write page**: Given a contract write approval, when rendered, then page shows chain/contract/method/risk/payloadHash/sanitized params summary and no raw provider payload.
6. **Audit dashboard auth**: Given non-admin identity, when requesting audit dashboard, then access is denied; given admin, page renders bounded rows.
7. **Audit filters**: Given multiple audit events, when dashboard is requested with status/operationId/walletId/limit/offset, then only matching bounded rows render.
8. **HTML escaping**: Given audit or approval fields contain `<script>` or secret-looking strings, when page renders, then HTML escapes dynamic text and secret scanner/test does not find leaked secret values.
9. **Catalog drift**: Given UI/admin HTML routes accidentally receive operationIds in OpenAPI, catalog verifier fails.
10. **Completion audit**: Given Mission 6 is complete, original plan audit recognizes local approval page and audit UI evidence.

## Edge Cases

- Browser sends `Accept: application/json` to approval detail route
- Missing or malformed approval ID
- Approval belongs to another NyxID user
- Admin dashboard receives invalid limit, negative offset, unknown status, or overlong operationId
- Audit row has missing walletId/txId/agentId
- Contract params contain nested objects or HTML-like strings
- Provider error message contains secret-looking text
- Gateway runs with in-memory audit service instead of repository-backed audit

## Definition of Done

- Spec, plan, tasks, implementation, review, acceptance, mission review and retrospective artifacts exist under Spec Kitty governance.
- At least one implementation commit exists per WP.
- Relevant unit, integration, contract, UI/security and smoke tests pass.
- `pnpm test`, `pnpm build`, `pnpm lint`, `pnpm test:contract`, `pnpm test:security`, `pnpm exec tsx scripts/verify-nyxid-catalog.ts`, and `pnpm exec tsx scripts/audit-original-plan.ts` pass.
- Operator docs, security review and completion audit are synchronized with Mission 6 evidence.
- No API response, HTML page, DB record, audit event, log, test fixture, OpenAPI example, doc or Spec Kitty artifact contains wallet signing credentials, guardian secrets, manager keys, DSN passwords, bearer values, delegation tokens or raw signed transaction material.
