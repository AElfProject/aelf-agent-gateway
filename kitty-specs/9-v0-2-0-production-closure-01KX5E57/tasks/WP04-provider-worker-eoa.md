---
work_package_id: WP04
title: Isolated Provider Worker and EOA Runtime
dependencies:
- WP01
- WP03
requirement_refs:
- FR-012
- FR-013
tracker_refs: []
planning_base_branch: codex/9-v0-2-0-production-closure
merge_target_branch: codex/9-v0-2-0-production-closure
branch_strategy: Planning artifacts for this mission were generated on codex/9-v0-2-0-production-closure. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/9-v0-2-0-production-closure unless the human explicitly redirects the landing branch.
subtasks:
- T015
- T016
- T017
- T018
- T019
agent: "codex:gpt-5.6-terra:reviewer-renata:reviewer"
shell_pid: "51568"
history: []
agent_profile: implementer-ivan
authoritative_surface: provider-worker/
create_intent:
- provider-worker/index.ts
- provider-worker/server.ts
- provider-worker/rpc.ts
- provider-worker/journal.ts
- provider-worker/crypto.ts
- provider-worker/providers/eoa.ts
- provider-worker/tsconfig.json
- src/adapters/provider-worker-client.ts
- src/workers/provider-worker-supervisor.ts
- tests/provider-contract/provider-worker.test.ts
- tests/provider-contract/eoa-worker.test.ts
- tests/unit/worker-journal.test.ts
execution_mode: code_change
owned_files:
- provider-worker/index.ts
- provider-worker/server.ts
- provider-worker/rpc.ts
- provider-worker/journal.ts
- provider-worker/crypto.ts
- provider-worker/providers/eoa.ts
- provider-worker/tsconfig.json
- src/adapters/provider-worker-client.ts
- src/adapters/portkey-eoa-runtime-provider.ts
- src/workers/provider-worker-supervisor.ts
- tests/provider-contract/provider-worker.test.ts
- tests/provider-contract/eoa-worker.test.ts
- tests/unit/worker-journal.test.ts
role: implementer
tags:
- worker
- eoa
- signing
- encryption
---

## ⚡ Do This First: Load Agent Profile

Load `implementer-ivan` through `/ad-hoc-profile-load` before opening source files. Apply the signer-secret boundary as a hard constraint.

## Objective

Replace the missing external EOA bridge with a repository-owned, long-running Bun worker and implement durable signed-transaction preparation/submission for EOA operations.

## Context

Use the versioned RPC from WP01 and dispatch coordinator from WP03. The worker is the only process allowed to import Portkey SDK signing code, decrypt keystores or hold raw signed bytes.

## Subtasks

### T015 - Socket RPC

- Implement newline-delimited request/response server with strict size, method and schema limits.
- Implement Node client with request correlation, timeout, connection cleanup and sanitized errors.
- Set Unix socket permissions to 0600 and reject unsafe existing socket ownership/permissions in production.
- Never include process command/env/path/provider raw response in RPC errors.

### T016 - Encrypted journal

- Use AES-256-GCM and key source resolution in worker only.
- Journal signed record atomically before prepare response; fsync file/database boundary.
- Enforce prepareId/payloadHash/digest identity and reject corruption/mismatch.
- Repeated submit decrypts and submits the same bytes; unknown/corrupt record does not sign again.

### T017 - EOA provider

- Implement wallet provision, balance, portfolio/token, fee preview and contract/transfer transaction construction using pinned EOA package.
- Consume secret-bearing create output inside worker and persist encrypted wallet; return public addresses/provider ref only.
- Use low-level aelf signed transaction generation to separate sign from send.
- Normalize duplicate/already-known node response as the existing submitted txId.

### T018 - Managed lifecycle

- Add supervisor that starts configured worker, waits bounded health and stops it on app close.
- Support external mode for process-manager operation and disabled mode for tests/local-safe setup.
- Health reports method/version/journal readiness only.
- Ensure read-only Gateway can stay up when worker is unavailable.

### T019 - Tests

- Protocol unknown/oversized/malformed/concurrent request tests.
- Journal restart, tamper, wrong key, permission and repeated-submit tests.
- EOA provider fixture tests assert no mnemonic/privateKey/raw signed tx crosses RPC.
- Use controlled node fixtures, not live funds.

## Validation

```bash
pnpm worker:build
pnpm test -- tests/provider-contract/provider-worker.test.ts tests/provider-contract/eoa-worker.test.ts tests/unit/worker-journal.test.ts
pnpm lint
pnpm build
pnpm test:security
```

## Definition of Done

- `EOA_PROVIDER_MODE=real` no longer requires an untracked executable.
- Signed bytes survive restart encrypted and are never returned to Gateway.
- One dispatchRef yields one txId/digest and one signed record.
- Worker unavailability degrades safely and readiness is accurate.

## Risks and Reviewer Focus

- Inspect every RPC result/log path for SDK secret output.
- Verify prepare journals before return and submit never calls signing/build logic.
- Verify child/sockets/timers are closed on shutdown.

## Implementation Command

```bash
spec-kitty agent action implement WP04 --agent codex --mission 01KX5E5700XAN7XHTNVJCR8H8P
```

## Activity Log
- 2026-07-10T17:15:50Z – codex:gpt-5.6-sol:implementer-ivan:implementer – shell_pid=87608 – Assigned agent via action command
- 2026-07-11T11:02:07Z – codex:gpt-5.6-sol:implementer-ivan:implementer – shell_pid=87608 – Ready for review: isolated Bun worker, AES-GCM durable journal, EOA SDK adapter, bounded supervisor, 370-test regression and real Bun runtime smoke
- 2026-07-11T11:02:43Z – codex:gpt-5.6-terra:reviewer-renata:reviewer – shell_pid=51568 – Started review via action command
- 2026-07-11T11:36:04Z – user – shell_pid=51568 – Moved to planned
- 2026-07-11T11:39:23Z – codex:gpt-5.6-sol:implementer-ivan:implementer – shell_pid=51568 – Started implementation via action command
- 2026-07-11T12:11:01Z – codex:gpt-5.6-sol:implementer-ivan:implementer – shell_pid=51568 – Cycle 2 closes all nine review findings; worker build, typecheck, 386-test full suite, lint, build, contract, and security gates pass. Final repository coverage uplift remains assigned to WP08.
- 2026-07-11T12:11:28Z – codex:gpt-5.6-terra:reviewer-renata:reviewer – shell_pid=51568 – Started review via action command
- 2026-07-11T12:37:51Z – user – shell_pid=51568 – Moved to planned
- 2026-07-11T12:41:13Z – codex:gpt-5.6-sol:implementer-ivan:implementer – shell_pid=51568 – Started implementation via action command
- 2026-07-11T13:27:21Z – codex:gpt-5.6-sol:implementer-ivan:implementer – shell_pid=51568 – Cycle 4 closes all seven independent review blocker groups. Gates: 397 passed/3 skipped; provider 38/38; build, worker:build, Gateway/worker typecheck, contract, security and secret scan pass. ruff diff-scoped check: 0 Python files, exit 0.
- 2026-07-11T13:27:51Z – codex:gpt-5.6-terra:reviewer-renata:reviewer – shell_pid=51568 – Started review via action command
- 2026-07-11T17:44:34Z – user – shell_pid=51568 – Review passed: worker RPC, durable encrypted journal, pinned EOA runtime boundary, lifecycle and targeted suite verified
