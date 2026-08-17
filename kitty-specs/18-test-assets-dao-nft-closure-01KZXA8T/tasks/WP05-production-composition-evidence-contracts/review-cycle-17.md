---
affected_files: []
cycle_number: 17
mission_slug: 18-test-assets-dao-nft-closure-01KZXA8T
reproduction_command: pnpm exec vitest run tests/integration/fixture-runtime-composition.test.ts tests/ops/fixture-candidate-preflight.test.ts
reviewed_at: '2026-08-17T12:25:53Z'
reviewer_agent: codex:gpt-5.6-sol:reviewer-renata:reviewer
verdict: rejected
wp_id: WP05
---

# WP05 review feedback: production execution still cannot traverse the fixture graph

## Verdict: changes requested

Cycle 16 closes the prior `DEFERRED` adapter defect, but it does not close the
production-reader or authoritative confirmed-effect defects. The shipped path
still cannot execute the reviewed 18-step graph.

### P1 - The production readiness reader supports only the root step

`createProductionFixtureReaders()` unconditionally throws for every readiness
request except `FT-SEED-PAYMENT-APPROVE`
(`src/adapters/production-fixture-readers.ts:129-135`). This is hidden during
preflight because `FixtureReadinessService` returns `DEFERRED` before consulting
the reader while a predecessor is unconfirmed
(`src/services/fixture-readiness-service.ts:185-202`). During execution, however,
the runner performs two fresh readiness reads for every prepare frontier after
its predecessor has been confirmed (`src/services/fixture-runner-service.ts:299-305,327-334,674-691`).
The second step therefore becomes `ENDPOINT`; the shipped composition can never
traverse the remaining 17 steps.

The new default-composition regression exercises root readiness and 18 exposure
forecasts in preflight only
(`tests/integration/fixture-runtime-composition.test.ts:343-451`). It does not
exercise a production successor readiness read after confirmation, so it remains
green with this production blocker.

Required remediation:

1. Implement bounded public readiness for every successor once its durable
   predecessor projection is complete. Each step must revalidate the identity,
   authority, balance, allowance, sync, listing, transaction, and prepare facts
   applicable to that step.
2. Add a shipped-composition execution/restart regression that confirms a real
   predecessor through the production reader and then proves the successor
   reaches its prepare frontier. Cover the closed catalog, not only the root.
3. Mutating any successor public fact must stop before that successor prepare,
   sign, send, or broadcast.

### P1 - The confirmed observer cannot consume production AElf transaction logs

The node adapter preserves the provider payload in `rawDetails`
(`src/adapters/aelf-node-adapter.ts:345-355`). Repository production-shaped
fixtures correctly model AElf logs as `Name`, base64 `Indexed`, and base64
`NonIndexed`, with fee in a separate `TransactionFeeCharged` log
(`tests/unit/aelf-node-adapter.test.ts:56-79`). The new projector finds an event
name but reads symbol/ID/amount only from top-level decoded properties
(`src/adapters/fixture-observation-projector.ts:170-184,224-232,265-277`). The
production observer then requires `feeRaw` on that selected business event
itself (`src/adapters/production-fixture-observer.ts:137-141`).

A direct review diagnostic using the repository's production-shaped
`Approved + TransactionFeeCharged` payload returned `{}` from
`projectFixtureObservationFields`. The production reader consequently lacks the
symbol/public ID before its state query, and even a decoded business identity
would fail because fee is a separate event.

All new observer tests instead synthesize flattened events such as
`{ name, symbol, feeRaw }`
(`tests/integration/fixture-runtime-composition.test.ts:498-504,578-583,658-664`).
They do not exercise the payload emitted by the production node adapter.

Required remediation:

1. Decode each supported event from bounded AElf protobuf fragments using the
   repository's existing transaction/event codec patterns; do not require
   provider payloads to contain invented top-level fields.
2. Locate and aggregate the independent `TransactionFeeCharged` event(s), with
   the same alias, count, size, and integer bounds already enforced by the
   confirmed transaction-effect boundary.
3. Add production-path regressions that pass exact `rawDetails` shapes from
   `HttpAelfNodeAdapter` through `/transactions` into the shipped confirmed
   reader. Deleting identity decoding or fee-log decoding must fail before a
   successor prepare.

### P1 - Public readback verifies identity, not the required confirmed effect

Even after log decoding, the strategy implementations generally accept any
public object with the same symbol or ID. `FT-ISSUE` reads only `GetTokenInfo` and
never proves the seller received exact `1000` Token
(`src/adapters/production-fixture-observer.ts:68-70,229-250`). DAO create and
proposal compare only their IDs, while vote accepts any `GetVotingRecord` result
without validating option, amount, token, voter, or unique effect
(`src/adapters/production-fixture-observer.ts:252-307`). NFT buy and return
compare only the item symbol and never assert owner or quantity
(`src/adapters/production-fixture-observer.ts:309-340`). The additional balance
query is always for `ELF`, so it cannot prove Token issuance or NFT ownership
(`src/adapters/production-fixture-observer.ts:125-129`).

The collection confirmation strategy also reads AELF
(`src/adapters/production-fixture-observer.ts:87-89`), but the accepted state
machine requires `COLLECTION_CONFIRMED -> SYNC_CONFIRMED -> ITEM_CONFIRMED` and
the collection to be readable on tDVV before item creation
(`data-model.md:111-117`; `spec.md:79-84`). Recording a digest of an unchecked
object does not establish these postconditions. Wrong ownership, amount, DAO
configuration, proposal action, vote semantics, or unsynchronized collection
can therefore be persisted as a confirmed predecessor and authorize later work.

Required remediation:

1. Define and enforce the exact postcondition for all 18 strategies, including
   Token metadata/supply/issuer/owner/issue-chain and issued balance; DAO scheme,
   governance token, thresholds, creator; harmless proposal action and active
   state; vote option/amount/token/voter; NFT supply/quantity/owner/listing/price;
   and seller-to-buyer-to-seller ownership history.
2. Verify collection synchronization on tDVV before allowing
   `NFT-ITEM-CREATE`; an AELF creation read alone is insufficient.
3. Add adversarial production-reader tests that mutate each business
   postcondition while preserving the public symbol/ID. Each mutation must stop
   before successor prepare.

## Cycle 15 closure status

1. Production composition/capability validation: **FAIL** - concrete objects are
   wired, but production readiness stops after the root and confirmed readback
   cannot consume production transaction data.
2. `DEFERRED` preservation and independent 18-step forecasts: **PASS** - valid
   future deferrals are preserved and a fabricated root deferral blocks.
3. Authoritative confirmed-effect projection: **FAIL** - the input interface was
   narrowed and the digest is computed, but production logs are incompatible and
   public business postconditions are not validated.

## Verification

- Exact implementation revision reviewed: `d075365` (no implementation changes
  between it and the reviewed lane HEAD).
- Focused suites: 2 files, 43 tests passed.
- `pnpm typecheck`, `pnpm secret:scan`, and
  `git diff --check d075365^..d075365` passed.
- Production-shaped projector diagnostic returned `{}`, confirming the focused
  suite's synthetic event shape does not cover the runtime contract.
- Full/release gates were not repeated after the P1 production blockers were
  established. The implementer-reported revision-bound results do not exercise
  the missing successor readiness or production-shaped observer path.
- No implementation code, network, wallet, Keychain, port 8787, live prepare,
  approval, sign, send, broadcast, merge, or push was touched by review.

## Anti-pattern checklist

1. Dead code: **FAIL** - the 18-entry observer catalog is reachable but not
   production-functional; successor readiness has no implementation.
2. Synthetic fixture: **FAIL** - observer tests flatten protobuf event data and
   place fee on the wrong event.
3. Silent empty return: **PASS** - failures are loud, but they make the shipped
   path non-runnable.
4. FR coverage: **FAIL** - FR-003 through FR-017 confirmed postconditions and
   production sequencing are not established by the new readers.
5. Frozen surface: **PASS** - canonical exact-14 rows were not changed by
   revision `d075365`.
6. Locked decision: **FAIL** - authoritative same-transaction effects and fresh
   predecessor verification are represented by identity-only digests.
7. Shared ownership: **PASS with coordination** - the commit records the
   cross-WP gateway/projector integration surfaces.
8. Production fragility: **FAIL** - unconditional successor throws and an
   incompatible transaction-log contract stop normal execution.
