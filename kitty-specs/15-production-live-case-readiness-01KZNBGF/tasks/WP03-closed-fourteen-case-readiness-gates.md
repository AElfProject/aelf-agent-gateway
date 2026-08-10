---
work_package_id: WP03
title: Closed fourteen-case readiness gates
dependencies:
- WP01
- WP02
requirement_refs:
- C-003
- C-005
- C-006
- FR-005
- FR-006
- FR-007
- FR-009
- FR-010
- FR-011
- NFR-001
- NFR-003
- NFR-004
- NFR-005
tracker_refs: []
planning_base_branch: codex/14-aelf-reconciliation-review-closure
merge_target_branch: codex/14-aelf-reconciliation-review-closure
branch_strategy: Planning artifacts for this mission were generated on codex/14-aelf-reconciliation-review-closure. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/14-aelf-reconciliation-review-closure unless the human explicitly redirects the landing branch.
subtasks:
- T011
- T012
- T013
- T014
- T015
- T016
agent: "codex:gpt-5.6-sol:reviewer-renata:reviewer"
history: []
agent_profile: reviewer-renata
authoritative_surface: src/domain/
create_intent:
- src/domain/live-case-readiness.ts
- src/services/live-case-readiness-service.ts
- tests/unit/live-case-readiness-service.test.ts
execution_mode: code_change
model: ''
owned_files:
- src/domain/live-case-readiness.ts
- src/services/live-case-readiness-service.ts
- src/domain/live-acceptance.ts
- tests/unit/live-case-readiness-service.test.ts
- tests/unit/live-acceptance-budget.test.ts
- tests/unit/live-evidence-sanitizer.test.ts
role: reviewer
tags: []
shell_pid: "36223"
---

# WP03: Closed fourteen-case readiness gates

## ⚡ Do This First: Load Agent Profile

Use the `/ad-hoc-profile-load` skill to load the agent profile specified in the frontmatter, and behave according to its guidance before parsing the rest of this prompt.

- **Profile**: `node-norris`
- **Role**: `implementer`
- **Agent/tool**: `codex`

If no profile is specified, run `spec-kitty agent profile list` and select the best match for this work package's task type and authoritative surface.

---

## Objective

Replace blanket domain/fallback readiness with a closed typed gate registry for all 14 live acceptance cases. Every catalog identity must evaluate current typed provider, chain, contract, rights, fixture, balance, allowance, freshness, and budget facts and return either `READY` or one specific bounded prerequisite before prepare.

`TOKEN-01` must consume a fresh production-shaped eForest FT quote and remain read-only. `TOKEN-02` and `TOKEN-03` must remain blocked before prepare because this mission creates no MainChain funding or Token cap. The domain layer must remain pure and expose no provider raw payload or I/O.

## Context

The current production composition checks generic operator/provider readiness, returns READY only for `CORE-01`, then calls `unavailableTypedCaseFact()` for every other case. That fallback guesses one broad prerequisite from case prefix/domain and masks both working provider reads and missing case-specific rights.

WP01 makes curated bundle exports executable. WP02 makes TomorrowDAO/eForest projections trustworthy. WP03 now creates the shared domain/service boundary that WP04 will compose into the real runner. Do not edit `scripts/live-acceptance.ts` or `src/app.ts` in this package.

Start using:

```bash
spec-kitty agent action implement WP03 --agent codex --mission 15-production-live-case-readiness-01KZNBGF
```

Preserve unrelated work and remain inside the six owned files. No external network call, wallet operation, approval, prepare, signing, broadcast, or push is allowed in WP03 tests.

## Branch Strategy

- Planning/base: `codex/14-aelf-reconciliation-review-closure`
- Dependencies: approved WP01 and WP02 outputs as resolved by Spec Kitty.
- Final merge target: `codex/14-aelf-reconciliation-review-closure`
- Execution: only the computed lane/worktree from `lanes.json`.
- Commit: at least one English git-cz + Emoji implementation commit.

## Design Boundaries

Keep two responsibilities separate:

1. `src/domain/live-case-readiness.ts` owns immutable facts, specific prerequisite codes, pure evaluators, registry completeness, and case invariants.
2. `src/services/live-case-readiness-service.ts` obtains bounded facts through narrow typed read interfaces and invokes the pure registry. It never prepares, approves, signs, broadcasts, or publishes raw payload.

Do not create a generic provider dispatcher, a service locator, or a raw `Record<string, unknown>` fact bag. Use discriminated types and explicit per-provider reader interfaces.

### Subtask T011: Define closed readiness facts, prerequisites, and registry

**Purpose**: Create a structural contract that cannot silently omit or generically handle a catalog case.

**Steps**:

1. Add `tests/unit/live-case-readiness-service.test.ts` through the intended public service/domain entry point before implementing production code.
2. Define a `LiveCaseGateDefinition` keyed by the existing `LiveCaseId` and carrying exact chain/classification/budget metadata.
3. Define typed fact groups for:
   - reviewed execution case identity and immutable bounds;
   - chain/contract/readiness snapshot;
   - wallet/owner rights, balance, allowance, recipient and fee bounds;
   - Awaken pair/quote;
   - DAO proposal/detail/authority;
   - eForest collection/item/listing/quote/ownership;
   - Token quote/create/sync authorization state.
4. Define a closed result union: `{status:"READY"}` or `{status:"BLOCKED_EXTERNAL", prerequisiteCode, nextAction}`.
5. Extend `EXTERNAL_PREREQUISITE_CODES` only with specific internal codes needed to distinguish harmless contract, proposer/voter rights, active proposal, disposable symbol, owned collection/item, active listing, recipient, MainChain funding, and create/sync state.
6. Map every code to bounded public text in `src/domain/live-acceptance.ts`; text must contain an actionable prerequisite but no address, ID, payload, endpoint URL, or local path.
7. Build a frozen registry and assert at module/test boundary that its keys exactly equal all 14 catalog IDs with no duplicates or extras.
8. Do not use a default case, domain-level fallback, prefix match, or `unavailableTypedCaseFact()` equivalent.

**Files**:

- create `src/domain/live-case-readiness.ts`
- update `src/domain/live-acceptance.ts`
- create `tests/unit/live-case-readiness-service.test.ts`
- update evidence/budget unit fixtures for the expanded closed enum

**Validation**:

```bash
pnpm exec vitest run tests/unit/live-case-readiness-service.test.ts tests/unit/live-acceptance-budget.test.ts tests/unit/live-evidence-sanitizer.test.ts
pnpm typecheck
```

### Subtask T012: Implement CORE, Awaken, and DAO gates

**Purpose**: Make the first five write cases depend on their actual distinct prerequisites.

**Steps**:

1. Implement `CORE-01` without changing the existing confirmed historical effect:
   - tDVV only, exact Token contract/Transfer, ELF, owner wallet, recipient fixture;
   - amount and worst-case fee within case/operator/aggregate caps;
   - balance covers value plus fee;
   - if the exact case is already confirmed in the ledger, return a non-repeat prerequisite/state rather than READY.
2. Implement `CORE-02` separately:
   - harmless allowlisted tDVV contract and method;
   - exact contract configuration and caller authority;
   - bounded value/fee and reviewed payload hash.
3. Implement `AWAKEN-01`:
   - tDVV ELF/USDT pair identity;
   - fresh quote for exactly `100000` atomic ELF or the smaller reviewed case amount;
   - nonzero bounded output/liquidity, exact router/hook/token contracts;
   - input balance, allowance state, worst-case approval exposure, fee, and expiry.
4. Implement `DAO-01`:
   - tDVV, proposer authority, harmless allowlisted target/method, exact DAO contracts;
   - bounded deposit/value/fee and reviewed proposal fixture.
5. Implement `DAO-02`:
   - exact active proposal detail, proposal expiry/status, voter authority;
   - voting balance/allowance, bounded vote amount, exact contracts.
6. Return the most immediate safe prerequisite in deterministic order. Endpoint/config errors precede rights; rights precede balance/allowance; stale/identity drift never becomes READY.
7. Add positive, negative, boundary, and READY-to-blocked cases for each ID.
8. Assert gate evaluation has no prepare/approval/sign/send collaborator.

**Files**:

- `src/domain/live-case-readiness.ts`
- `src/services/live-case-readiness-service.ts`
- `tests/unit/live-case-readiness-service.test.ts`

**Validation**:

```bash
pnpm exec vitest run tests/unit/live-case-readiness-service.test.ts --testNamePattern "CORE|AWAKEN|DAO"
```

### Subtask T013: Implement five distinct NFT gates

**Purpose**: Prevent collection, item, listing, purchase, and transfer from sharing a generic fixture result.

**Steps**:

1. Implement `NFT-01` collection-create gate:
   - tDVV disposable uppercase symbol and creator/issuer authority;
   - exact token/NFT/market contract set as applicable;
   - current SEED/allowance/balance state, quantity 1, bounded fee.
2. Implement `NFT-02` item-create gate:
   - confirmed owned collection identity and creator authority;
   - item metadata digest, recipient, supply/quantity 1, exact contracts and fee.
3. Implement `NFT-03` listing gate:
   - currently owned item and quantity 1;
   - marketplace contract, listing terms/expiry, allowance/approval state and fee.
4. Implement `NFT-04` purchase gate:
   - exact active listing and fresh typed price quote;
   - seller/listing identity match, quantity 1, buyer balance/allowance, total exposure and fee under cap.
5. Implement `NFT-05` transfer gate:
   - currently owned item, quantity 1, disposable reviewed recipient, exact transfer contract and fee.
6. Require explicit owner/resource IDs before provider reads. Missing scope becomes `OWNED_COLLECTION`, `OWNED_ITEM`, `ACTIVE_LISTING`, or `RECIPIENT`, not `ENDPOINT`.
7. Reject zero/multiple provider matches, stale listing/quote, owner mismatch, wrong chain, wrong quantity, and contract drift.
8. Add a decision table proving each NFT prerequisite affects only the intended case.

**Files**:

- readiness domain/service and unit tests

**Validation**:

```bash
pnpm exec vitest run tests/unit/live-case-readiness-service.test.ts --testNamePattern NFT
```

### Subtask T014: Implement TOKEN-01 through TOKEN-04 boundary gates

**Purpose**: Use the working Token quote without converting it into MainChain spend authorization.

**Steps**:

1. Implement `TOKEN-01` as a READ gate:
   - uppercase FT symbol 1-10 characters;
   - typed eForest status `AVAILABLE`;
   - `priceSymbol=ELF`, positive price, fresh quoted/expires timestamps;
   - exact quote/contract-set hash and provider package version;
   - zero value, zero approval, zero effect, Token budget `UNAPPROVED`.
2. Return a typed quote binding that the runner can record without raw provider data.
3. Implement `TOKEN-02` as blocked unless a separate current AELF MainChain funding snapshot and complete Token cap exist. Mission 15 supplies neither, so normal mission input must not reach READY.
4. Implement `TOKEN-03` as blocked unless the exact SEED purchase is confirmed and create authority/config/contracts are current. Quote availability alone is irrelevant.
5. Implement `TOKEN-04` as blocked unless create/sync is confirmed on tDVV and issue authority/recipient/amount/contracts are bounded.
6. Reject using tDVV ELF balance for AELF funding, using the 2 ELF quote as an approved cap, or borrowing the normal 2 ELF budget.
7. Add stale/expired/unknown/registered/auction/contract-drift quote cases.
8. Add tests that TOKEN-02/TOKEN-03 invoke zero prepare-capable collaborator for normal Mission 15 facts.

**Validation**:

```bash
pnpm exec vitest run tests/unit/live-case-readiness-service.test.ts --testNamePattern TOKEN
pnpm exec vitest run tests/unit/live-evidence-sanitizer.test.ts --testNamePattern TOKEN
```

### Subtask T015: Enforce completeness, freshness, and zero-fallback behavior

**Purpose**: Make truthful coverage a structural invariant rather than a convention.

**Steps**:

1. Require exactly one terminal readiness result for every case in a completed evaluation batch.
2. Reject unknown case IDs at the service boundary; do not return generic FIXTURE.
3. Require page sizes <=20 and provider call timeout <=15 seconds in service options or through validated adapter configuration.
4. Bind every fact to evaluation time, chain, requested identity, exact contract set, and reviewed case digest.
5. Treat expiry, identity change, contract change, balance/allowance change, or rights loss as a blocked fresh result.
6. Do not cache READY beyond a single evaluation. WP04 will call the service again immediately before prepare.
7. Use bounded parallel reads only when facts are independent and preserve per-provider circuit behavior.
8. Assert source/service production surfaces contain no call or equivalent behavior to `unavailableTypedCaseFact()`.

**Validation**:

```bash
pnpm exec vitest run tests/unit/live-case-readiness-service.test.ts
pnpm typecheck
```

### Subtask T016: Prove deletion sensitivity and public prerequisite projection

**Purpose**: Demonstrate the registry and safe evidence mapping fail when critical protections are removed.

**Steps**:

1. Temporarily remove one registry entry and prove the completeness test fails.
2. Temporarily bypass one identity/freshness assertion for each provider family and prove its negative test fails.
3. Temporarily map two distinct NFT prerequisites to one generic text and prove case-specific projection tests fail.
4. Verify public blocked evidence exposes only bounded next-action text and `NOT_STARTED`, with no provider/raw/private fields.
5. Verify TOKEN-01 public read evidence contains allowlisted symbol/status/price values, effect count 0, and no authorization field that could imply approval.
6. Restore every deletion mutation before committing.
7. Run focused unit, full typecheck/build, contract, architecture, security, and secret gates relevant to the owned surfaces.
8. Commit and report RED/GREEN/deletion evidence plus the exact prerequisite inventory.

**Validation**:

```bash
pnpm exec vitest run tests/unit/live-case-readiness-service.test.ts tests/unit/live-acceptance-budget.test.ts tests/unit/live-evidence-sanitizer.test.ts
pnpm typecheck
pnpm build
pnpm test:contract
pnpm exec vitest run tests/architectural
pnpm test:security
pnpm secret:scan
```

## Definition of Done

- The registry identity set exactly equals all 14 catalog cases and has no fallback/default.
- CORE, Awaken, DAO, five NFT, and four Token cases have distinct typed gates.
- Every write gate checks chain, contracts, rights, fixture, balance, allowance, bounds, fee, freshness, and one-case identity as applicable.
- TOKEN-01 returns a fresh read binding with zero effect and UNAPPROVED budget.
- TOKEN-02/TOKEN-03 remain blocked before prepare under Mission 15 scope.
- Specific prerequisites project to bounded safe next actions.
- Completeness, identity, freshness, and prerequisite mapping have deletion-sensitive tests.
- Focused/static/contract/security/secret gates pass, only owned files changed, and an implementation commit exists.
- No external write, wallet, approval, Mobile, broadcast, or push occurred.

## Risks And Mitigations

- **Registry drift**: exact set comparison with the canonical catalog.
- **Fact soup**: discriminated value types and provider-specific reader interfaces.
- **Generic blockers**: per-case decision tables and safe specific codes.
- **Stale READY**: evaluation-scoped results and mandatory re-read contract.
- **Token authorization confusion**: separate quote binding, MainChain funding, and Token budget types.
- **Sensitive next action**: static bounded public text, never interpolate provider values.

## Reviewer Guidance

Reject if any case is handled by prefix/domain fallback, provider raw objects reach evaluators/evidence, page/timeout bounds are absent, one NFT gate serves multiple lifecycles, TOKEN-01 implies approval, TOKEN-02/03 can become READY from quote+tDVV funds, or deletion tests are vacuous. Review the complete 14-row decision table and independently remove one registry member.


## Activity Log

- 2026-08-10T10:31:06Z – codex:gpt-5.6-sol:implementer-ivan:implementer – shell_pid=36223 – Assigned agent via action command
- 2026-08-10T11:06:57Z – codex:gpt-5.6-sol:implementer-ivan:implementer – shell_pid=36223 – Ready for review: implementation 683489539735dddcd1f4b842930f6ccbadac0909. Behavioral RED: stable sanitizeLiveEvidence rejected OWNED_ITEM; new-module RED also recorded. GREEN: exact frozen 14-case typed registry, bounded explicit readers, public prerequisite projection, TOKEN-01 allowlist evidence/UNAPPROVED binding, TOKEN-02/03 MainChain barriers, no write-capable surface. Mutation evidence: registry deletion failed module completeness; bypassed Awaken/DAO/NFT/TOKEN identity-freshness guards made 4 negative rows fail; merged NFT prerequisite text failed public projection; all restored. Gates: focused 86/86, full 2037/2037, typecheck/lint/build/docs/dependency/diff pass, contract 61/61, architecture 2/2, security 84/84 plus secret health 2/2, secret scan clean. Authorized out-of-map living-test sync is documented in commit body.
- 2026-08-10T11:08:27Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=36223 – Started review via action command
- 2026-08-10T11:18:05Z – user – shell_pid=36223 – Moved to planned
- 2026-08-10T11:20:21Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=36223 – Started implementation via action command
- 2026-08-10T11:40:17Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=36223 – Ready for cycle-2 review: 31024a8; behavioral RED production readCaseGate stayed legacy READY and verifiedRead was absent; GREEN focused 92/92, full 2038 passed/19 skipped, contract 62/62, architecture 2/2, security 84/84 plus secret health 2/2, typecheck/lint/build/docs/audit/secret/diff passed; deletion of service wiring, verifiedRead projection, and TOKEN-04 registry each failed precisely; no live write, approval, Mobile, push, or merge.
- 2026-08-10T11:40:32Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=36223 – Started review via action command
- 2026-08-10T11:50:03Z – user – shell_pid=36223 – Cycle-2 reviewer override of historical cycle-1 rejection: fix 31024a80133df6dfef32a8cd2c376c2098004505 adds a real deletion-sensitive production readCaseGate caller for LiveCaseReadinessService and exact five-key TOKEN-01 verifiedRead JSON/schema projection with private fields excluded. Focused 92/92, full 2038 passed/19 skipped, contract 62/62, architecture 2/2, security 84/84 plus secret health 2/2, typecheck, build, dependency audit, standalone secret scan, diff check, and isolated service-wiring deletion mutation passed.
