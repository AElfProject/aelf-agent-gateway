---
affected_files: []
cycle_number: 8
mission_slug: 18-test-assets-dao-nft-closure-01KZXA8T
reproduction_command:
reviewed_at: '2026-08-17T02:15:14Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP04
review_artifact_override_at: "2026-08-17T08:58:30Z"
review_artifact_override_actor: "operator"
review_artifact_override_wp_id: "WP04"
review_artifact_override_reason: "Root-arbiter-authorized stale-artifact override for this WP04 approval only: planning latest review-cycle-8.md is the historical rejected artifact from before 7ceac47/e42614c and already carries durable override evidence; it is not the verdict for the reopened phase-aware contract. The new implementation 28ad38b plus metadata cleanup 9e78e92 received an independent no-finding review: future predecessor readiness defers before fresh reads, all 18 exposure forecasts remain independent, PREPARE_FRONTIER exact-matches durable predecessor projections, confirmed effects use the dedicated same-tx observer, and restart permits prepare only on NOT_FOUND while resuming PREPARED/APPROVED, reconciling SENT/PENDING/UNKNOWN only, and re-observing CONFIRMED. Focused 81/81, app/CLI adjacent 7/7, typecheck, secret scan, diff check, seven deletion-mutation RED targets restored GREEN, and exact-revision full/release 22/22 cleanup evidence all passed. This skips only the stale artifact verdict check and does not use force, self-review fallback, or bypass code, test, secret, dependency, or lane-hygiene gates."
---

# WP04 review feedback, cycle 7

## Verdict: changes requested

### P1 - Runner rejects the real Gateway payload hash and has no durable recovery source for its request digest

`assertPreparedBinding()` computes `fixtureDigest({ path, body })` and requires the Gateway's
`persistedPayloadHash` to equal it (`src/services/fixture-runner-service.ts:965-980`). The production
Gateway does not persist that envelope. `buildDomainIntentMetadata()` hashes a different canonical
object containing `kind`, `chainId`, `workflowId`, `workflowStage`, normalized domain `payload`,
`summary`, and `providerSnapshot` (`src/domain/domain-intent.ts:180-201,340-349`), and the public
prepare response exposes that domain hash as `preview.payloadHash`
(`src/services/token-lifecycle-service.ts:1640-1655`; DAO and NFT use the same domain-intent contract).

A no-network reproduction through the real `TokenLifecycleService`, `DomainIntentService`, and
in-memory SQLite persistence produced:

```text
operation: TOKEN_SEED_PAYMENT_APPROVE
production preview.payloadHash:
sha256: fd349b8de1f8abfec7adccc22f82d91b918f4aafb0f419ab5c32830e2d37a56e
fixtureDigest({path, body}):
sha256: 05cf55ec2efc26924a494f7999e02c8cee2271d68c6caddfaaefe8df854a1f69
equal: false
```

Therefore every real prepare mapped this way fails before the runner can persist `PREPARED`. The new
tests do not detect this because their fake Gateway returns the locally expected value verbatim
(`tests/ops/fixture-readiness-runner.test.ts:48-59,859-867`,
`tests/failpoint/fixture-runner-crash-matrix.test.ts:400-410`, and
`tests/unit/fixture-prepare-resolver.test.ts:252-265`). The route compatibility test only proves that
the resolved body passes Fastify schema validation and reaches an inert service; it never persists a
real intent or compares a real prepare response.

The same boundary requires `FixtureIntentRecovery.requestDigest`
(`src/adapters/fixture-gateway-client.ts:21-45`) to equal `resolvedRequestDigest`, but no production
repository or intent response persists the resolved route `{path, body}` digest. The existing durable
`payload_hash` is the domain-intent hash above, so an adapter cannot reconstruct or validate the
required recovery value after restart.

Required remediation:

1. Separate the two identities. Keep a runner-owned `resolvedRequestHash` for the exact route/body and
   bind a distinct `persistedIntentPayloadHash` to the real Gateway `preview.payloadHash`; do not assert
   that the two hashes are equal.
2. Give recovery a production-durable, queryable source for `resolvedRequestHash` (or redesign the
   recovery contract so immutable equivalence is validated from fields that production actually
   persists). An adapter must not echo the caller's requested digest as recovered evidence.
3. Add at least one no-network compatibility test that sends a resolved fixture request through a real
   Token/DAO/NFT prepare service with real intent persistence, maps the actual response and recovered
   row through the fixture boundary, and proves fresh prepare plus restart recovery. Fake hash echoing
   cannot be the only contract test.
4. Retain the deletion-sensitive mismatch test, but mutate the correct identity independently: a
   changed production intent payload hash must fail, while a valid production domain hash must not be
   compared with the route/body hash.

### P2 - Three prepare binding declarations name a different provenance than the resolver uses

An unqualified `PREDECESSOR_PUBLIC_FACT` denotes the step's immediate declared predecessor, but the
resolver bypasses that predecessor in three cases:

- `FT-CREATE.symbol`: catalog declares `FT-SEED-APPROVE.symbol`
  (`src/domain/fixture-closure.ts:107-112`), resolver reads `FT-SEED-PURCHASE.symbol`
  (`src/services/fixture-prepare-resolver.ts:198-206`).
- `NFT-COLLECTION-CREATE.symbol`: catalog declares `NFT-COLLECTION-APPROVE.symbol`
  (`src/domain/fixture-closure.ts:171-176`), resolver reads `NFT-SEED-PURCHASE.symbol`
  (`src/services/fixture-prepare-resolver.ts:316-325`).
- `NFT-LIST.symbol`: catalog declares `NFT-LIST-APPROVE.symbol`
  (`src/domain/fixture-closure.ts:190-195`), resolver reads `NFT-ITEM-CREATE.symbol`
  (`src/services/fixture-prepare-resolver.ts:357-367`).

The graph test only checks that most binding targets are defined and performs source equality only for
`PREDECESSOR_PREPARE_ID` (`tests/unit/fixture-prepare-resolver.test.ts:63-71`), so it cannot detect
these source substitutions.

Required remediation: either annotate those three catalog bindings with the explicit ancestor step ID
already used by the resolver, or resolve from the declared immediate predecessor. Add a generic test
that evaluates every binding source and asserts exact target equality for every catalog entry,
including `PREDECESSOR_PUBLIC_FACT`, plan, fresh-fact, descriptor, address, and expiry sources.

## Verification performed

- Focused WP04 suites: 6 files, 122 tests passed.
- Canonical payload-hash deletion mutation: target test failed RED and passed again after restoration.
- Real no-network prepare/persistence reproduction: domain payload hash differs from route/body hash.
- `pnpm typecheck`, `pnpm lint`, `pnpm secret:scan`, and `git diff --check` passed.
- Tracked implementation diff is empty; only the Spec Kitty review lock/feedback is untracked.
- No wallet, network, port 8787, live prepare/approval/sign/send/broadcast, merge, or push was used.

WP05/WP06 remain untouched. WP05 must not compose the current boundary until the P1 contract is fixed.
