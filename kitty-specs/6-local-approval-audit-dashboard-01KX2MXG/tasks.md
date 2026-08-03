# Tasks: 6.Local Approval and Audit Dashboard

**Mission**: `6-local-approval-audit-dashboard-01KX2MXG`  
**Branch**: `feat/5-production-persistence-operator-readiness`  
**Generated**: 2026-07-09T13:21:00+08:00  
**Source Plan**: [plan.md](plan.md)

## Subtask Index

| ID | Description | Work Package | Parallel |
| --- | --- | --- | --- |
| T001 | Add escaped HTML rendering helper and defensive HTML headers | WP01 | No |
| T002 | Add unit/security tests for escaping, no external assets, and required headers | WP01 | No |
| T003 | Render transfer approval detail page from existing approval summary | WP02 | No |
| T004 | Render contract write approval detail page with immutable payload evidence | WP02 | No |
| T005 | Add browser form approve/deny flow using existing approval state machine | WP02 | No |
| T006 | Preserve JSON approval API compatibility and owner/expiry/terminal guards | WP02 | No |
| T007 | Add admin-only audit dashboard route and renderer | WP03 | No |
| T008 | Add bounded audit dashboard filters and pagination | WP03 | No |
| T009 | Cover audit dashboard auth, escaping, fields, and invalid query handling | WP03 | No |
| T010 | Keep UI routes out of OpenAPI/NyxID catalog and extend forbidden UI operationIds | WP04 | No |
| T011 | Add local UI security boundary tests and secret scan coverage | WP04 | [P] |
| T012 | Update operator guide, security review, completion audit, and original-plan checker | WP05 | No |
| T013 | Run final verification matrix and record Mission 6 acceptance evidence | WP05 | No |

## Work Packages

### WP01 - Local HTML Rendering Security Foundation

- **Prompt**: [tasks/WP01-local-html-rendering-security.md](tasks/WP01-local-html-rendering-security.md)
- **Priority**: P0
- **Dependencies**: none
- **Independent Test**: HTML helper escapes dynamic text, emits required security headers, and generated pages avoid external assets.

Included subtasks:

- [x] T001 Add escaped HTML rendering helper and defensive HTML headers (WP01)
- [x] T002 Add unit/security tests for escaping, no external assets, and required headers (WP01)

Implementation sketch: Add a small `src/ui/` helper layer. Keep it pure and easy to test.

### WP02 - Approval Detail Page and Decision Forms

- **Prompt**: [tasks/WP02-approval-page-decision-forms.md](tasks/WP02-approval-page-decision-forms.md)
- **Priority**: P0
- **Dependencies**: WP01
- **Independent Test**: A prepared transfer/contract write approval renders as HTML; approve/deny forms update state through existing service guards; JSON API compatibility remains green.

Included subtasks:

- [x] T003 Render transfer approval detail page from existing approval summary (WP02)
- [x] T004 Render contract write approval detail page with immutable payload evidence (WP02)
- [x] T005 Add browser form approve/deny flow using existing approval state machine (WP02)
- [x] T006 Preserve JSON approval API compatibility and owner/expiry/terminal guards (WP02)

Implementation sketch: Use content negotiation or additive local route without breaking existing `/approvals/{approvalId}` JSON clients.

### WP03 - Admin Audit Dashboard

- **Prompt**: [tasks/WP03-admin-audit-dashboard.md](tasks/WP03-admin-audit-dashboard.md)
- **Priority**: P0
- **Dependencies**: WP01
- **Independent Test**: Admin can render bounded audit rows with original-plan fields and filters; non-admin is denied; all values are escaped.

Included subtasks:

- [x] T007 Add admin-only audit dashboard route and renderer (WP03)
- [x] T008 Add bounded audit dashboard filters and pagination (WP03)
- [x] T009 Cover audit dashboard auth, escaping, fields, and invalid query handling (WP03)

Implementation sketch: Reuse existing audit service/repository list path; do not add mutable policy controls.

### WP04 - Catalog and UI Security Regression Guards

- **Prompt**: [tasks/WP04-catalog-ui-security-guards.md](tasks/WP04-catalog-ui-security-guards.md)
- **Priority**: P0
- **Dependencies**: WP02, WP03
- **Independent Test**: UI routes do not appear as agent-facing OpenAPI/NyxID tools, and security tests prove no HTML secret leakage.

Included subtasks:

- [x] T010 Keep UI routes out of OpenAPI/NyxID catalog and extend forbidden UI operationIds (WP04)
- [x] T011 Add local UI security boundary tests and secret scan coverage (WP04)

Implementation sketch: Extend `src/domain/nyxid-catalog-contract.ts`, `scripts/verify-nyxid-catalog.ts`, and security tests as needed.

### WP05 - Docs, Completion Audit, and Final Verification

- **Prompt**: [tasks/WP05-docs-completion-final-verification.md](tasks/WP05-docs-completion-final-verification.md)
- **Priority**: P0
- **Dependencies**: WP02, WP03, WP04
- **Independent Test**: Docs and original-plan audit recognize local web approval and audit UI as implemented while leaving mobile push/public dashboard future work explicit.

Included subtasks:

- [ ] T012 Update operator guide, security review, completion audit, and original-plan checker (WP05)
- [ ] T013 Run final verification matrix and record Mission 6 acceptance evidence (WP05)

Implementation sketch: Do not claim NyxID/mobile push approval. Claim only local browser approval page and admin audit dashboard.

## Parallelization Notes

- WP01 must land first because WP02 and WP03 both depend on HTML helpers/security headers.
- WP02 and WP03 can proceed in parallel after WP01.
- WP04 can begin after both UI surfaces exist.
- WP05 waits for WP02-WP04.

## MVP Recommendation

Mission 6 is intentionally narrow: complete local human approval and audit visibility before attempting mobile approval, policy UI, cross-chain/DEX, or external signer work.
