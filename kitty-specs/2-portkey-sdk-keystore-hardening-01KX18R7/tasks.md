# Tasks: 2.Portkey SDK Keystore Hardening

**Mission**: `2-portkey-sdk-keystore-hardening-01KX18R7`  
**Branch**: `feat/2-portkey-sdk-keystore-hardening`  
**Generated**: 2026-07-09T00:33:16+08:00  
**Source Plan**: [plan.md](plan.md)

## Subtask Index

| ID | Description | Work Package | Parallel |
| --- | --- | --- | --- |
| T001 | Add real/mock EOA runtime mode dependency and configuration surface | WP01 | No |
| T002 | Validate real-mode keystore paths, password source, network, and production fail-closed rules | WP01 | No |
| T003 | Expose non-sensitive EOA provider diagnostics through health/config surfaces | WP01 | No |
| T004 | Cover runtime config with red-first unit and ops tests | WP01 | No |
| T005 | Extend secret detection to nested provider payloads and secret-looking values | WP02 | [P] |
| T006 | Harden Portkey EOA wallet response sanitizer against secret-bearing success/error payloads | WP02 | No |
| T007 | Prove wallet profile, audit, and fixture persistence never store wallet secrets | WP02 | No |
| T008 | Add security tests for DB/API/audit/OpenAPI secret exposure boundaries | WP02 | No |
| T009 | Prove selected EOA package runtime compatibility or isolate it behind a safe bridge | WP03 | No |
| T010 | Implement real EOA runtime provider for wallet creation and balance reads | WP03 | No |
| T011 | Implement fee-estimate and signer interfaces behind the same provider boundary | WP03 | No |
| T012 | Map provider failures to Gateway errors without leaking provider internals | WP03 | No |
| T013 | Wire real provider mode into app construction without changing agent-facing tools | WP04 | No |
| T014 | Preserve transfer signer gate for pending, denied, expired, wrong-owner, and payload-mismatch states | WP04 | No |
| T015 | Preserve duplicate-send idempotency with real signer wiring | WP04 | No |
| T016 | Add integration and contract tests proving the tool surface is unchanged | WP04 | No |
| T017 | Update operator guide for real EOA mode setup, backup, rollback, and troubleshooting | WP05 | [P] |
| T018 | Update security review and tiny-amount manual write checklist for real signer mode | WP05 | [P] |
| T019 | Update original-plan completion audit and audit checker expectations | WP05 | No |
| T020 | Run final verification matrix and record remaining follow-up missions | WP05 | No |

## Work Packages

### WP01 — EOA Runtime Config and Fail-Closed Guard

- **Prompt**: [tasks/WP01-eoa-runtime-config.md](tasks/WP01-eoa-runtime-config.md)
- **Priority**: P0
- **Dependencies**: none
- **Independent Test**: Runtime config tests prove real EOA mode cannot start or operate with missing password source, unsafe path config, or production mock leakage.
- **Estimated Prompt Size**: ~260 lines

Included subtasks:

- [x] T001 Add real/mock EOA runtime mode dependency and configuration surface (WP01)
- [x] T002 Validate real-mode keystore paths, password source, network, and production fail-closed rules (WP01)
- [x] T003 Expose non-sensitive EOA provider diagnostics through health/config surfaces (WP01)
- [x] T004 Cover runtime config with red-first unit and ops tests (WP01)

Implementation sketch: Add a narrow runtime configuration module before touching provider behavior. Keep password values redacted and never accept wallet secrets from HTTP request bodies.

### WP02 — Secret Sanitization and Persistence Boundary

- **Prompt**: [tasks/WP02-secret-sanitization-persistence.md](tasks/WP02-secret-sanitization-persistence.md)
- **Priority**: P0
- **Dependencies**: WP01
- **Independent Test**: Provider responses containing private key, mnemonic, wallet password, raw keystore, authorization, delegation token, or secret-looking values are rejected before persistence or response.
- **Estimated Prompt Size**: ~320 lines

Included subtasks:

- [x] T005 Extend secret detection to nested provider payloads and secret-looking values (WP02)
- [x] T006 Harden Portkey EOA wallet response sanitizer against secret-bearing success/error payloads (WP02)
- [x] T007 Prove wallet profile, audit, and fixture persistence never store wallet secrets (WP02)
- [x] T008 Add security tests for DB/API/audit/OpenAPI secret exposure boundaries (WP02)

Implementation sketch: Treat provider output as hostile until sanitized. Prefer fail-fast rejection over redacting and continuing when wallet material appears in provider payloads.

### WP03 — Real Portkey EOA Provider Bridge

- **Prompt**: [tasks/WP03-real-eoa-provider-bridge.md](tasks/WP03-real-eoa-provider-bridge.md)
- **Priority**: P0
- **Dependencies**: WP01, WP02
- **Independent Test**: The selected official EOA package is either directly consumable through a tested adapter or isolated behind a tested process bridge with the same Gateway-owned interfaces.
- **Estimated Prompt Size**: ~340 lines

Included subtasks:

- [x] T009 Prove selected EOA package runtime compatibility or isolate it behind a safe bridge (WP03)
- [x] T010 Implement real EOA runtime provider for wallet creation and balance reads (WP03)
- [x] T011 Implement fee-estimate and signer interfaces behind the same provider boundary (WP03)
- [x] T012 Map provider failures to Gateway errors without leaking provider internals (WP03)

Implementation sketch: Keep the Portkey package behind a single anti-corruption provider. Business services should keep using `PortkeyEoaProvider`, `TransferFeeEstimator`, and `AelfTransferSigner` abstractions.

### WP04 — Gateway Wiring and Transfer Signer Gate

- **Prompt**: [tasks/WP04-gateway-wiring-signer-gate.md](tasks/WP04-gateway-wiring-signer-gate.md)
- **Priority**: P0
- **Dependencies**: WP03
- **Independent Test**: Real provider mode can be wired into the app while `sendAelfTransfer` still accepts only `prepareId`, reaches signer only after approval, and never rebroadcasts duplicate sends.
- **Estimated Prompt Size**: ~330 lines

Included subtasks:

- [ ] T013 Wire real provider mode into app construction without changing agent-facing tools (WP04)
- [ ] T014 Preserve transfer signer gate for pending, denied, expired, wrong-owner, and payload-mismatch states (WP04)
- [ ] T015 Preserve duplicate-send idempotency with real signer wiring (WP04)
- [ ] T016 Add integration and contract tests proving the tool surface is unchanged (WP04)

Implementation sketch: Wire the real provider at the composition root only. Do not add new agent-facing operationIds, and do not let provider APIs bypass the stored approval/intent state machine.

### WP05 — Operator Docs, Security Review, and Completion Audit

- **Prompt**: [tasks/WP05-docs-security-completion-audit.md](tasks/WP05-docs-security-completion-audit.md)
- **Priority**: P0
- **Dependencies**: WP01, WP02, WP03, WP04
- **Independent Test**: Docs and audit artifacts prove the real EOA signer/keystore gap is closed or explicitly narrowed to follow-up work, and all verification commands pass.
- **Estimated Prompt Size**: ~300 lines

Included subtasks:

- [x] T017 Update operator guide for real EOA mode setup, backup, rollback, and troubleshooting (WP05)
- [x] T018 Update security review and tiny-amount manual write checklist for real signer mode (WP05)
- [x] T019 Update original-plan completion audit and audit checker expectations (WP05)
- [x] T020 Run final verification matrix and record remaining follow-up missions (WP05)

Implementation sketch: Treat completion as unproven until docs, security review, audit checker, and verification output all agree with the source方案 and this mission's actual implementation.

## Parallelization Notes

- WP01 is foundational and should run first.
- WP02 and WP03 are sequential because WP03 must rely on WP02's sanitizer boundary.
- WP05 documentation subtasks T017/T018 can draft from plan early, but final audit T019/T020 must wait for WP04.
- Once WP03 is approved, WP04 and portions of WP05 can proceed in parallel.

## MVP Recommendation

For this mission, WP01 through WP04 are the shippable runtime path. WP05 is required before acceptance because the original objective demands security review and completion audit against the source方案.
