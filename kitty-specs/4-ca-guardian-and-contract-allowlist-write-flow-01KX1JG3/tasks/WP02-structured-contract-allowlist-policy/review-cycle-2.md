---
affected_files:
- src/adapters/contract-write-adapter.ts
- src/config/policy.ts
- tests/ops/graceful-degradation.test.ts
cycle_number: 2
mission_slug: 4-ca-guardian-and-contract-allowlist-write-flow-01KX1JG3
reproduction_command: rg -n "assertPolicyContractAllowlistRequest|isContractAllowlisted|CONTRACT_WRITE_ALLOWLIST" src tests -g "*.ts"
reviewed_at: '2026-07-08T19:46:54Z'
reviewer_agent: reviewer
verdict: rejected
wp_id: WP02
---

# WP02 Review Cycle 2

Verdict: rejected

## Blocking Finding

1. Structured contract allowlist enforcement is not wired into the production write path.

The new structured policy is parsed and can be asserted directly from tests, but `ContractWriteAdapter.prepareContractWrite` still gates provider access only with `isContractAllowlisted(this.policy, contractAddress)` against the legacy `CONTRACT_WRITE_ALLOWLIST` string list before calling the provider. The structured `chainId`/`contractAddress`/`methodName`/`methodType`/approve-cap validation exported from `assertPolicyContractAllowlistRequest` has no production caller. As a result, a request whose contract address appears in the old string allowlist can still reach the provider with any method name, including approve-like methods without a cap.

Evidence:

- `src/adapters/contract-write-adapter.ts:41` checks only the legacy string allowlist.
- `src/adapters/contract-write-adapter.ts:57` calls the provider after that legacy check, with no structured method or cap enforcement.
- `src/config/policy.ts:86` exports `assertPolicyContractAllowlistRequest`, but `rg` shows it is only called by tests, not by production code.
- `tests/ops/graceful-degradation.test.ts:169` still proves the old `CONTRACT_WRITE_ALLOWLIST` path can pass allowlist validation and reach the provider-unavailable branch.

This blocks WP02 Definition of Done:

- "String-only allowlist is no longer the only security boundary."
- "Approve caps are enforced before any provider call."

It also fails the prompt checklist for FR-005/FR-007 production coverage and the anti-pattern checks for dead enforcement surface / synthetic fixture coverage.

## Required Remediation

- Wire structured allowlist validation into the production contract write prepare path before any provider call.
- Require an exact structured match for `chainId`, `contractAddress`, `methodName`, and the intended `methodType` (`write` or `approve`) before provider access.
- Ensure approve-like write methods require a configured cap and reject over-cap requests before provider access.
- Update ops or adapter-level tests so an old string-only allowlist entry cannot by itself authorize an uncapped approve-like write.
- Keep default disabled / empty structured allowlist behavior fail-closed.

## Verification Run During Review

- `PATH="/Users/project-owner/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin:$PATH" pnpm test -- tests/unit/contract-allowlist.test.ts tests/ops/graceful-degradation.test.ts` passed.
- `PATH="/Users/project-owner/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin:$PATH" pnpm lint` passed.
- `PATH="/Users/project-owner/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin:$PATH" pnpm build` passed.

Note: The automated tests passing does not clear this blocker because the structured enforcement tests call the helper directly rather than exercising the production write adapter path.
