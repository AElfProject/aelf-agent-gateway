---
work_package_id: WP06
title: CA Provisioning Authorization and Wallet Routing
dependencies:
- WP02
- WP03
- WP04
requirement_refs:
- FR-014
- FR-015
- FR-016
tracker_refs: []
planning_base_branch: codex/9-v0-2-0-production-closure
merge_target_branch: codex/9-v0-2-0-production-closure
branch_strategy: Planning artifacts for this mission were generated on codex/9-v0-2-0-production-closure. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/9-v0-2-0-production-closure unless the human explicitly redirects the landing branch.
subtasks:
- T025
- T026
- T027
- T028
- T029
agent: "codex"
shell_pid: "51568"
history: []
agent_profile: reviewer-renata
authoritative_surface: src/services/ca-auth-service.ts
create_intent:
- src/domain/ca-auth-session.ts
- src/domain/wallet-provision.ts
- src/services/ca-auth-service.ts
- src/services/wallet-provision-service.ts
- src/routes/ca-auth.ts
- src/schemas/ca-auth.ts
- src/adapters/wallet-type-signer.ts
- provider-worker/providers/ca.ts
- tests/integration/wallet-provisioning.test.ts
- tests/integration/ca-auth-session.test.ts
- tests/integration/ca-wallet-write-routing.test.ts
- tests/security/ca-auth-secret-boundary.test.ts
execution_mode: code_change
owned_files:
- src/domain/ca-auth-session.ts
- src/domain/wallet-provision.ts
- src/services/ca-auth-service.ts
- src/services/wallet-provision-service.ts
- src/services/wallet-service.ts
- src/routes/ca-auth.ts
- src/routes/wallets.ts
- src/schemas/ca-auth.ts
- src/schemas/wallet.ts
- src/adapters/portkey-ca-adapter.ts
- src/adapters/wallet-type-signer.ts
- provider-worker/providers/ca.ts
- tests/integration/wallet-provisioning.test.ts
- tests/integration/ca-auth-session.test.ts
- tests/integration/ca-wallet-write-routing.test.ts
- tests/security/ca-auth-secret-boundary.test.ts
role: reviewer
tags:
- ca
- provisioning
- authorization
- routing
---

## ⚡ Do This First: Load Agent Profile

Load `implementer-ivan` via `/ad-hoc-profile-load` before opening files. Read C-002 and the verification-code exception before implementing any request/log handling.

## Objective

Deliver idempotent EOA/CA wallet provisioning and a curated CA authorization lifecycle, then route every CA wallet write through the CA worker rather than the EOA signer.

## Context

WP02 owns persistence; WP03 owns dispatch/send use cases; WP04 owns worker transport/journal and EOA provider. This WP adds CA provider methods and services/routes that plug into those stable interfaces without widening send bodies.

## Subtasks

### T025 - Wallet provisioning

- `POST /wallets` requires idempotency key and creates provision before provider call.
- Return 201 active wallet or 202 public provision; add owner-scoped polling route.
- Resume same provision after retriable provider/DB failure; never create a new provider wallet for same key.
- Finalize profile/provision atomically and keep storageRef internal.

### T026 - CA auth session

- Implement start/challenge/proof/status routes and service.
- Bind session to owner, purpose, target, chain, payload hash and TTL.
- Store only masked guardian/verifier data and opaque worker ref.
- Enforce cooldown/idempotency/replay/expiry and single consume.

### T027 - CA worker provider

- Add official CA registration/recovery/guardian/transfer/manager-forward methods.
- Consume manager/mnemonic/proof material inside worker and persist encrypted keystore/proof state.
- Return only public addresses, CA metadata, counts/status and txId/digest.
- Ensure CA transaction preparation separates signed bytes from submission through the shared journal.

### T028 - Wallet-type routing

- Add signer/provider router selected from persisted walletType, never client hint.
- CA transfer and contract write use manager-forward/CA signer; EOA remains EOA.
- CA recover/guardian uses matching READY session and consumes it with dispatch claim.
- Missing/expired session maps to stable 409 before worker prepare.

### T029 - CA tests

- Provision concurrency/restart and owner-isolation tests.
- Auth cross-owner/purpose/target/hash/TTL/replay/cooldown tests.
- Routing tests assert EOA signer call count zero for CA writes and vice versa.
- Security test scans request logging/audit/DB/response/worker RPC for code/proof/key/raw tx leakage.

## Validation

```bash
pnpm test -- tests/integration/wallet-provisioning.test.ts tests/integration/ca-auth-session.test.ts tests/integration/ca-wallet-write-routing.test.ts tests/security/ca-auth-secret-boundary.test.ts
pnpm lint
pnpm build
pnpm test:security
```

## Definition of Done

- CA wallet can move from provision through auth to ACTIVE using curated operations.
- CA writes are approval/auth/dispatch gated and use only CA signer.
- Proof/code material is absent from Gateway persistence/output/log/audit.
- Same provision/session key is idempotent and mismatched payload fails.

## Risks and Reviewer Focus

- Inspect hook order so body redaction occurs before logging/audit.
- Reject mutable proof/session fields in send request.
- Verify provider secret-bearing outputs are consumed inside worker and cannot cross RPC.

## Implementation Command

```bash
spec-kitty agent action implement WP06 --agent codex --mission 01KX5E5700XAN7XHTNVJCR8H8P
```

## Activity Log
- 2026-07-11T21:33:41Z – codex – shell_pid=51568 – Moved to for_review
- 2026-07-11T21:34:37Z – codex – shell_pid=51568 – Started review via action command
- 2026-07-11T21:44:56Z – codex – shell_pid=51568 – Review cycle 1 rejected: require four prepare idempotency keys and close CA provisioning/auth/routing provider-contract evidence
- 2026-07-11T21:45:38Z – codex – shell_pid=51568 – Started implementation via action command
- 2026-07-11T22:01:43Z – codex – shell_pid=51568 – Fix commit 2cf633e closes review cycle 1 findings; all WP06 gates pass
- 2026-07-11T22:02:54Z – codex – shell_pid=51568 – Started review via action command
- 2026-07-11T22:04:33Z – codex – shell_pid=51568 – Review cycle 2 passed: all four findings closed; focused 61 tests and full quality gates pass
