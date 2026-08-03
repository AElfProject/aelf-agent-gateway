# Tasks: 3.Credential Node Live Integration and NyxID Catalog Verification

**Mission**: `3-credential-node-live-integration-01KX1E8S`  
**Branch**: `feat/3-credential-node-live-integration`  
**Generated**: 2026-07-09T02:10:20+08:00  
**Source Plan**: [plan.md](plan.md)

## Subtask Index

| ID | Description | Work Package | Parallel |
| --- | --- | --- | --- |
| T001 | Create shared NyxID-safe catalog operation contract | WP01 | No |
| T002 | Add scriptable OpenAPI catalog verifier with safe failure output | WP01 | No |
| T003 | Update contract tests to consume the shared catalog contract | WP01 | No |
| T004 | Add Credential Node profile validation for local/private routing | WP02 | No |
| T005 | Build deterministic Credential Node routing harness | WP02 | No |
| T006 | Add integration coverage for positive node-routed Gateway calls | WP02 | No |
| T007 | Add integration coverage for missing auth, unavailable Gateway, and unsafe bind checks | WP02 | No |
| T008 | Extend secret scan coverage to mission 3 contracts/checklists/evidence | WP03 | [P] |
| T009 | Add security tests for Credential Node credential separation | WP03 | No |
| T010 | Prove routing harness and evidence output redact Gateway bearer and NyxID delegation values | WP03 | No |
| T011 | Update operator guide with current Credential Node registration and service binding workflow | WP04 | [P] |
| T012 | Add live hosted NyxID verification checklist and sanitized evidence template | WP04 | [P] |
| T013 | Update security review with Gateway bearer vs wallet signing credential boundary | WP04 | No |
| T014 | Add troubleshooting coverage for node offline, Gateway unavailable, auth missing, catalog drift, and public bind risk | WP04 | No |
| T015 | Update completion audit and audit checker for mission 3 status | WP05 | No |
| T016 | Run and record final verification matrix for catalog, routing, security, build, and audit commands | WP05 | No |
| T017 | Reconcile remaining follow-up missions without claiming hosted-live completion unless evidence exists | WP05 | No |

## Work Packages

### WP01 - NyxID Catalog Contract and Verifier

- **Prompt**: [tasks/WP01-nyxid-catalog-contract-verifier.md](tasks/WP01-nyxid-catalog-contract-verifier.md)
- **Priority**: P0
- **Dependencies**: none
- **Independent Test**: `pnpm test:contract` and `pnpm exec tsx scripts/verify-nyxid-catalog.ts` fail if required operationIds are missing, forbidden operationIds appear, or `sendAelfTransfer` accepts anything beyond `prepareId`.
- **Estimated Prompt Size**: ~260 lines

Included subtasks:

- [x] T001 Create shared NyxID-safe catalog operation contract (WP01)
- [x] T002 Add scriptable OpenAPI catalog verifier with safe failure output (WP01)
- [x] T003 Update contract tests to consume the shared catalog contract (WP01)

Implementation sketch: Extract the existing safe/forbidden operationId lists into a shared domain module, wire a scriptable verifier around generated OpenAPI, and keep the existing OpenAPI contract test aligned with the shared source of truth.

### WP02 - Local Credential Node Routing Harness

- **Prompt**: [tasks/WP02-local-credential-node-routing-harness.md](tasks/WP02-local-credential-node-routing-harness.md)
- **Priority**: P0
- **Dependencies**: WP01
- **Independent Test**: Integration tests prove a simulated Credential Node can inject the Gateway bearer credential and reach localhost Gateway, while unsafe bind or missing auth cases fail safely.
- **Estimated Prompt Size**: ~330 lines

Included subtasks:

- [x] T004 Add Credential Node profile validation for local/private routing (WP02)
- [x] T005 Build deterministic Credential Node routing harness (WP02)
- [x] T006 Add integration coverage for positive node-routed Gateway calls (WP02)
- [x] T007 Add integration coverage for missing auth, unavailable Gateway, and unsafe bind checks (WP02)

Implementation sketch: Build a small local harness in tests/support and, if useful, a production-safe config validator. Do not call real NyxID or require hosted node credentials.

### WP03 - Credential Boundary and Secret Scan Hardening

- **Prompt**: [tasks/WP03-credential-boundary-secret-scan.md](tasks/WP03-credential-boundary-secret-scan.md)
- **Priority**: P0
- **Dependencies**: WP02
- **Independent Test**: `pnpm test:security` covers mission 3 artifacts and proves Credential Node evidence cannot leak Gateway bearer, NyxID delegation values, or wallet signing material.
- **Estimated Prompt Size**: ~300 lines

Included subtasks:

- [x] T008 Extend secret scan coverage to mission 3 contracts/checklists/evidence (WP03)
- [x] T009 Add security tests for Credential Node credential separation (WP03)
- [x] T010 Prove routing harness and evidence output redact Gateway bearer and NyxID delegation values (WP03)

Implementation sketch: Extend scanner include paths and security tests after the harness exists. Keep false positives manageable by using safe placeholders in docs and test fixtures.

### WP04 - Operator Runbook and Live Evidence

- **Prompt**: [tasks/WP04-operator-runbook-live-evidence.md](tasks/WP04-operator-runbook-live-evidence.md)
- **Priority**: P0
- **Dependencies**: WP01, WP02, WP03
- **Independent Test**: Docs pass secret scan and give an operator a single safe path from node registration through catalog proof and sanitized evidence capture.
- **Estimated Prompt Size**: ~340 lines

Included subtasks:

- [x] T011 Update operator guide with current Credential Node registration and service binding workflow (WP04)
- [x] T012 Add live hosted NyxID verification checklist and sanitized evidence template (WP04)
- [x] T013 Update security review with Gateway bearer vs wallet signing credential boundary (WP04)
- [x] T014 Add troubleshooting coverage for node offline, Gateway unavailable, auth missing, catalog drift, and public bind risk (WP04)

Implementation sketch: Convert the mission contract into operator-facing docs. Be explicit that hosted validation is manual/operator-gated and that no live secret may be committed.

### WP05 - Completion Audit and Final Verification

- **Prompt**: [tasks/WP05-completion-audit-final-verification.md](tasks/WP05-completion-audit-final-verification.md)
- **Priority**: P0
- **Dependencies**: WP01, WP02, WP03, WP04
- **Independent Test**: Completion audit, audit checker, and final verification agree that Credential Node is contract-ready and manually live-verifiable, with hosted-live status only claimed when sanitized evidence exists.
- **Estimated Prompt Size**: ~260 lines

Included subtasks:

- [ ] T015 Update completion audit and audit checker for mission 3 status (WP05)
- [ ] T016 Run and record final verification matrix for catalog, routing, security, build, and audit commands (WP05)
- [ ] T017 Reconcile remaining follow-up missions without claiming hosted-live completion unless evidence exists (WP05)

Implementation sketch: Close the loop after implementation docs/tests land. Keep audit language precise: contract-ready/manual-live-verifiable is acceptable unless real hosted evidence is supplied by an operator.

## Parallelization Notes

- WP01 should run first because WP02 and WP04 reference the safe catalog contract.
- WP02 depends on WP01 and unlocks WP03 security hardening around harness evidence.
- WP04 can draft after WP01/WP02/WP03 are available, and should not finalize before secret scan coverage is extended.
- WP05 must be last because completion audit and final verification depend on all previous WPs.

## MVP Recommendation

WP01 through WP03 are the minimum technical MVP because they prove catalog safety, node-routed localhost access, and credential separation. WP04 and WP05 are required for mission acceptance because the original gap is operational/live-verification readiness.
