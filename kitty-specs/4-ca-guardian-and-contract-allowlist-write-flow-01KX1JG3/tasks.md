# Tasks: 4.CA Guardian and Contract Allowlist Write Flow

**Mission**: `4-ca-guardian-and-contract-allowlist-write-flow-01KX1JG3`  
**Branch**: `feat/3-credential-node-live-integration`  
**Generated**: 2026-07-09T03:22:00+08:00  
**Source Plan**: [plan.md](plan.md)

## Subtask Index

| ID | Description | Work Package | Parallel |
| --- | --- | --- | --- |
| T001 | Add CA runtime/provider config and fail-closed validation | WP01 | No |
| T002 | Normalize CA provider public metadata and reject secret-bearing payloads | WP01 | No |
| T003 | Wire CA public profile creation through wallet service and route contract | WP01 | No |
| T004 | Add CA disabled/enabled/persistence/security coverage | WP01 | No |
| T005 | Add structured contract allowlist config parser and domain validator | WP02 | No |
| T006 | Enforce exact chain/contract/method matching and reject wildcard/ambiguous config | WP02 | No |
| T007 | Add approve-like method cap detection and cap validation | WP02 | No |
| T008 | Cover allowlist policy with red-first unit and ops tests | WP02 | No |
| T009 | Add allowlisted contract view schema, route, service, and provider interface | WP03 | No |
| T010 | Prove contract view is read-only and never creates approval/tx intent/signature | WP03 | No |
| T011 | Redact and safely map contract view provider failures | WP03 | No |
| T012 | Add `prepareAelfContractWrite` schema, route, service and intent creation | WP04 | No |
| T013 | Add `sendAelfContractWrite` schema and approval/idempotency/payloadHash gate | WP04 | No |
| T014 | Implement contract write provider boundary and safe failure mapping | WP04 | No |
| T015 | Cover contract write pending/denied/expired/wrong-owner/duplicate/broadcast cases | WP04 | No |
| T016 | Update NyxID catalog contract for approved new operationIds and forbidden raw operations | WP05 | No |
| T017 | Extend secret scan/security tests for CA/contract docs, fixtures and outputs | WP05 | [P] |
| T018 | Update operator guide, security review, quickstart and manual live checklist | WP05 | [P] |
| T019 | Update completion audit and original-plan audit checker for mission 4 evidence | WP05 | No |
| T020 | Run final verification matrix and record remaining mission 5/6 follow-ups | WP05 | No |

## Work Packages

### WP01 - CA Provider Boundary and Public Metadata

- **Prompt**: [tasks/WP01-ca-provider-public-metadata.md](tasks/WP01-ca-provider-public-metadata.md)
- **Priority**: P0
- **Dependencies**: none
- **Independent Test**: CA wallet creation fails closed by default, succeeds through a configured deterministic provider with public metadata only, and rejects provider output containing manager/private/guardian material.
- **Estimated Prompt Size**: ~300 lines

Included subtasks:

- [x] T001 Add CA runtime/provider config and fail-closed validation (WP01)
- [x] T002 Normalize CA provider public metadata and reject secret-bearing payloads (WP01)
- [x] T003 Wire CA public profile creation through wallet service and route contract (WP01)
- [x] T004 Add CA disabled/enabled/persistence/security coverage (WP01)

Implementation sketch: Extend the existing default-off CA adapter and wallet service instead of adding a parallel CA route unless the contract tests show a separate route is cleaner. Keep recover/guardian mutation denied and absent from catalog.

### WP02 - Structured Contract Allowlist Policy

- **Prompt**: [tasks/WP02-structured-contract-allowlist-policy.md](tasks/WP02-structured-contract-allowlist-policy.md)
- **Priority**: P0
- **Dependencies**: none
- **Independent Test**: Unit/ops tests prove allowlist entries are structured, exact-match, method-type separated, and approve-like methods require configured caps.
- **Estimated Prompt Size**: ~280 lines

Included subtasks:

- [x] T005 Add structured contract allowlist config parser and domain validator (WP02)
- [x] T006 Enforce exact chain/contract/method matching and reject wildcard/ambiguous config (WP02)
- [x] T007 Add approve-like method cap detection and cap validation (WP02)
- [x] T008 Cover allowlist policy with red-first unit and ops tests (WP02)

Implementation sketch: Replace or supersede the current string-only `CONTRACT_WRITE_ALLOWLIST` seam with `CONTRACT_ALLOWLIST_JSON`, while preserving graceful disabled behavior for old config.

### WP03 - Allowlisted Contract View

- **Prompt**: [tasks/WP03-allowlisted-contract-view.md](tasks/WP03-allowlisted-contract-view.md)
- **Priority**: P0
- **Dependencies**: WP02
- **Independent Test**: An allowlisted view returns redacted public provider result, non-allowlisted view fails closed, and signer/write/approval hooks are not called.
- **Estimated Prompt Size**: ~280 lines

Included subtasks:

- [x] T009 Add allowlisted contract view schema, route, service, and provider interface (WP03)
- [x] T010 Prove contract view is read-only and never creates approval/tx intent/signature (WP03)
- [x] T011 Redact and safely map contract view provider failures (WP03)

Implementation sketch: Keep view provider separate from write provider. Do not route read-only methods through manager forward/send paths.

### WP04 - Contract Write Prepare/Approval/Send

- **Prompt**: [tasks/WP04-contract-write-prepare-send.md](tasks/WP04-contract-write-prepare-send.md)
- **Priority**: P0
- **Dependencies**: WP02
- **Independent Test**: `prepareAelfContractWrite` creates a `CONTRACT_WRITE` intent and approval only for allowlisted payloads; `sendAelfContractWrite` accepts only `prepareId`, requires approval, and is duplicate-send idempotent.
- **Estimated Prompt Size**: ~360 lines

Included subtasks:

- [x] T012 Add `prepareAelfContractWrite` schema, route, service and intent creation (WP04)
- [x] T013 Add `sendAelfContractWrite` schema and approval/idempotency/payloadHash gate (WP04)
- [x] T014 Implement contract write provider boundary and safe failure mapping (WP04)
- [x] T015 Cover contract write pending/denied/expired/wrong-owner/duplicate/broadcast cases (WP04)

Implementation sketch: Reuse transfer intent and approval patterns where possible. Avoid broad refactors unless a small shared helper prevents duplicated approval gate logic.

### WP05 - Catalog, Security, Docs, and Completion Audit

- **Prompt**: [tasks/WP05-catalog-security-docs-completion-audit.md](tasks/WP05-catalog-security-docs-completion-audit.md)
- **Priority**: P0
- **Dependencies**: WP01, WP03, WP04
- **Independent Test**: Catalog verifier, secret scan, security review, operator docs and completion audit all agree that mission 4 capabilities are Gateway-curated and remaining V1/V2 gaps are explicitly tracked.
- **Estimated Prompt Size**: ~320 lines

Included subtasks:

- [ ] T016 Update NyxID catalog contract for approved new operationIds and forbidden raw operations (WP05)
- [ ] T017 Extend secret scan/security tests for CA/contract docs, fixtures and outputs (WP05)
- [ ] T018 Update operator guide, security review, quickstart and manual live checklist (WP05)
- [ ] T019 Update completion audit and original-plan audit checker for mission 4 evidence (WP05)
- [ ] T020 Run final verification matrix and record remaining mission 5/6 follow-ups (WP05)

Implementation sketch: Do not mark real recover/guardian mutation or live mainnet contract write as automated complete. Keep evidence precise: implemented Gateway contract-ready path plus operator-gated live validation.

## Parallelization Notes

- WP01 and WP02 can proceed in parallel because CA public metadata and contract allowlist policy touch separate domains.
- WP03 depends on WP02.
- WP04 depends on WP02 and can proceed in parallel with WP03 after allowlist domain is stable.
- WP05 can draft docs from plan early, but final catalog/security/audit work must wait for WP01, WP03 and WP04.

## MVP Recommendation

For this mission, WP01 through WP04 are the runtime closure. WP05 is required for acceptance because the active goal requires security review and original-plan completion audit after each implementation loop.

