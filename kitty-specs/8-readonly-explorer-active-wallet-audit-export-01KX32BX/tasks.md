# Tasks: 8.Read-only Explorer, Active Wallet and Audit Export

**Mission**: `8-readonly-explorer-active-wallet-audit-export-01KX32BX`  
**Branch**: `feat/5-production-persistence-operator-readiness`  
**Generated**: 2026-07-09T17:18:00+08:00  
**Source Plan**: [plan.md](plan.md)

## Subtask Index

| ID | Description | Work Package | Parallel |
| --- | --- | --- | --- |
| T001 | Add owner-scoped active wallet route, schema and service method | WP01 | No |
| T002 | Add active wallet owner isolation, audit metadata and repository integration tests | WP01 | No |
| T003 | Add explicit read-only token list route/service/provider normalization | WP01 | No |
| T004 | Add token list read-only side-effect and unsafe payload tests | WP01 | No |
| T005 | Extend AelfScan adapter/service schemas for block and statistics queries | WP02 | No |
| T006 | Extend AelfScan adapter/service schemas for token/NFT detail queries | WP02 | No |
| T007 | Add bounded contract-events read-only query | WP02 | No |
| T008 | Add explorer read-only bounds, redaction and catalog tests | WP02 | No |
| T009 | Add admin-only bounded audit export service/route for JSONL and CSV | WP03 | No |
| T010 | Add audit export authorization, bounds, parsing and secret-redaction tests | WP03 | No |
| T011 | Add public-only preview evidence for transfer, contract write and CA prepares | WP03 | No |
| T012 | Add preview response/UI/security tests proving no raw signed transaction or secret leakage | WP03 | No |
| T013 | Update NyxID catalog required/forbidden operation contract and verifier | WP04 | No |
| T014 | Update operator guide, security review, completion audit and original-plan checker | WP04 | No |
| T015 | Run final verification matrix and record Mission 8 acceptance evidence | WP04 | No |

## Work Packages

### WP01 - Active Wallet and Token List

- **Prompt**: [tasks/WP01-active-wallet-token-list.md](tasks/WP01-active-wallet-token-list.md)
- **Priority**: P0
- **Dependencies**: none
- **Independent Test**: Active wallet switching is owner-scoped and token list stays read-only with no signer/tx-intent side effects.

Included subtasks:

- [x] T001 Add owner-scoped active wallet route, schema and service method (WP01)
- [x] T002 Add active wallet owner isolation, audit metadata and repository integration tests (WP01)
- [x] T003 Add explicit read-only token list route/service/provider normalization (WP01)
- [x] T004 Add token list read-only side-effect and unsafe payload tests (WP01)

Implementation sketch: expose `setAelfActiveWallet` through `/wallets/{walletId}/active` or equivalent stable route, and expose `getAelfTokenList` through a read-only route that reuses portfolio/token normalization without creating write state.

### WP02 - Extended AelfScan Read-only Surface

- **Prompt**: [tasks/WP02-extended-aelfscan-readonly.md](tasks/WP02-extended-aelfscan-readonly.md)
- **Priority**: P0
- **Dependencies**: none
- **Independent Test**: Block, statistics, token, NFT and contract-event queries are bounded, redacted and read-only.

Included subtasks:

- [x] T005 Extend AelfScan adapter/service schemas for block and statistics queries (WP02)
- [x] T006 Extend AelfScan adapter/service schemas for token/NFT detail queries (WP02)
- [x] T007 Add bounded contract-events read-only query (WP02)
- [x] T008 Add explorer read-only bounds, redaction and catalog tests (WP02)

Implementation sketch: extend the existing `AelfScanAdapter` and `ExplorerService`; keep raw provider fields behind redacted `rawDetails`, and reject oversized pagination/block ranges before provider call.

### WP03 - Audit Export and Preview Evidence

- **Prompt**: [tasks/WP03-audit-export-preview.md](tasks/WP03-audit-export-preview.md)
- **Priority**: P0
- **Dependencies**: none
- **Independent Test**: Admin audit export emits bounded redacted JSONL/CSV, and public previews render without raw signed tx/signature/secrets.

Included subtasks:

- [ ] T009 Add admin-only bounded audit export service/route for JSONL and CSV (WP03)
- [ ] T010 Add audit export authorization, bounds, parsing and secret-redaction tests (WP03)
- [ ] T011 Add public-only preview evidence for transfer, contract write and CA prepares (WP03)
- [ ] T012 Add preview response/UI/security tests proving no raw signed transaction or secret leakage (WP03)

Implementation sketch: project audit rows into explicit export DTOs; derive preview from existing public intent summaries and payload hashes without adding raw signer material or widening send schemas.

### WP04 - Catalog Docs and Completion Audit

- **Prompt**: [tasks/WP04-catalog-docs-completion-audit.md](tasks/WP04-catalog-docs-completion-audit.md)
- **Priority**: P0
- **Dependencies**: WP01, WP02, WP03
- **Independent Test**: Catalog verifier and original-plan audit recognize Mission 8 coverage while high-risk bridge/swap/DAO/hardware/MPC remain operator-gated.

Included subtasks:

- [x] T013 Update NyxID catalog required/forbidden operation contract and verifier (WP04)
- [x] T014 Update operator guide, security review, completion audit and original-plan checker (WP04)
- [x] T015 Run final verification matrix and record Mission 8 acceptance evidence (WP04)

Implementation sketch: require `setAelfActiveWallet`, `getAelfTokenList`, extended AelfScan read-only IDs and `exportAelfAuditEvents`; keep raw signer/import/export/delete, bridge/swap/DAO and unbounded admin operation IDs forbidden.

## Parallelization Notes

- WP01 and WP02 can proceed in parallel because they touch separate route/service surfaces.
- WP03 can proceed in parallel with WP01/WP02 if preview changes coordinate with transfer/contract/CA services.
- WP04 waits for WP01-WP03 so docs and catalog checker cite final route names and response shapes.

## MVP Recommendation

Mission 8 completes low-risk read-only/admin evidence gaps from the original plan. It does not implement real bridge/swap/DAO/hardware/MPC flows; those remain separate high-risk missions requiring provider selection, explicit allowlists, approval semantics and operator evidence.
