# Research: Production Live Case Readiness

## Sources / 来源

| Source | Observed revision | Use |
|---|---|---|
| Gateway branch `codex/14-aelf-reconciliation-review-closure` | HEAD `fa8a63c` at planning | Existing provider runtimes, live runner, approval, dispatch, reconciliation, and evidence contracts |
| `@awaken-finance/agent-kit` | 1.2.4 | Curated pair/quote runtime behavior |
| `@tomorrowdao/agent-skills` | 0.2.0 | Network proposal list/detail response behavior |
| `@eforest-finance/agent-skills` | 0.4.3 | FT SEED quote behavior and API path expectations |
| Production public GET/RPC probes | 2026-08-10 | Current dependency reachability and bounded response-shape verification |
| `docs/live-transaction-acceptance.md` | current branch | Canonical 14-case order, caps, prerequisites, and public outcome semantics |

Production probes used only public HTTP/RPC reads and local typed adapter calls. No prepare, approval, signing, broadcast, provider raw payload publication, or chain write occurred.

## Decision 1: Fix executable bundle compatibility at the build boundary

**Decision**: Add Node ESM `createRequire` compatibility only to ESM provider bundles that require it, and extend built-runtime smoke coverage to invoke every curated production read export used by Mission 15.

**Rationale**: Awaken pair/route public APIs are reachable, but the built `awaken-agent-kit.mjs` fails at invocation with `Dynamic require of "util" is not supported`. The existing smoke proves importability, not executability. The defect belongs to bundle/runtime compatibility rather than Awaken domain normalization.

**Alternatives considered**: convert all provider bundles to CJS (unnecessary blast radius); patch vendored package code (fragile and overwritten on install); keep import-only smoke (known false positive); hand-code Awaken HTTP reads (abandons the pinned curated package contract).

## Decision 2: Normalize TomorrowDAO detail as an identity-bound nested projection

**Decision**: Accept the production detail envelope only through its bounded `data.proposal` object, map known aliases including `createAt`, `orgAddress`, `contractAddress`, and `contractMethod`, and require the normalized `proposalId` to equal the requested ID. Proposal list requests are capped at 20 items.

**Rationale**: Production detail returns sibling `proposal`, `organization`, `bpList`, and `parliamentProposerList` values. Treating the root object as a proposal causes a false malformed error and risks confusing unrelated sibling data with the requested identity. The adapter is the anti-corruption layer for this provider shape.

**Alternatives considered**: flatten every sibling into one object (identity/collision risk); interpret raw response inside live runner (boundary leak); use a page of 100 to discover fixtures (violates payload guard and NFR-003); drop identity matching (could gate the wrong proposal).

## Decision 3: Separate canonical API base handling from eForest resource identity

**Decision**: Normalize the configured eForest API base once, join provider-relative `/app/...` paths without duplicating `/api`, and model collection/item/listing lookup inputs explicitly. Collection and item detail may only run when required production identity/owner inputs are present; otherwise the live case returns a concrete fixture prerequisite before calling the provider.

**Rationale**: Token quote currently works when the base includes `/api`, while NFT code prepends `/api/app` again. Production collection list is owner-scoped and requires `addressList`; collection detail uses an ID path; item detail requires both ID and address; listings require bounded symbol/chain inputs. A symbol-only synthetic request cannot truthfully establish ownership or a stable fixture.

**Alternatives considered**: change the global base URL to host root (breaks Token quote); continue calling owner-scoped lists without owner (known GraphQL failure); scrape a broad list for any asset (violates owner/fixture invariants); map HTTP errors to generic `ENDPOINT` (hides missing inputs and provider defects).

## Decision 4: Use a closed case-gate registry, not a domain fallback

**Decision**: Define one typed gate composition per catalog case. Each gate returns `READY` or a bounded prerequisite backed by current typed facts; `unavailableTypedCaseFact()` is removed from production composition. Internal prerequisite codes may become more specific, while public routes and public evidence schema remain backward compatible.

**Rationale**: The same domain has different rights and lifecycle requirements. For example, NFT collection creation, owned-item listing, listing purchase, and owned-item transfer cannot share one `FIXTURE` check. A closed registry makes missing coverage detectable and prevents a newly added case from inheriting a plausible but false domain result.

**Alternatives considered**: one gate per domain (insufficient specificity); raw HTTP preflight (not typed); prepare-and-see (creates forbidden partial intents); generic external blocker for provider defects (misstates product readiness).

## Decision 5: `TOKEN-01` is a read fact, never Token authorization

**Decision**: Production live composition obtains `TOKEN-01` through the existing typed eForest token lifecycle quote reader, binds symbol/status/price/expiry/contract-set hash, records `READ_ONLY_CONFIRMED`, and leaves Token budget `UNAPPROVED`. `TOKEN-02` and `TOKEN-03` stop before prepare on explicit MainChain funding/authorization prerequisites; `TOKEN-04` requires confirmed create/sync state.

**Rationale**: Production currently returns available uppercase FT symbols such as `NYXQA` and `AGWXAUGTEN` at `2 ELF`, but the test wallet's tDVV ELF does not fund AELF MainChain purchase/create and the quote itself grants no spend authority.

**Alternatives considered**: count the 2 ELF quote inside the normal tDVV budget (wrong chain and authorization); use tDVV balance for MainChain purchase (invalid); treat quote availability as purchase readiness (unsafe); omit Token cases from the run (violates 14-case completeness).

## Decision 6: Persist LOCAL approval from the acknowledged CLI execution boundary

**Decision**: For a ready, bounded normal case, the CLI uses the already required `--execute`, same-owner, and no-Mobile acknowledgements to call the existing authenticated JSON local-approval endpoint after immutable prepare. It then re-reads the approval record and sends only when provider=`LOCAL`, status=`APPROVED`, and decision owner equals intent owner.

**Rationale**: The operator explicitly authorized controlled small amounts without an additional local UI click. The charter still requires a durable human approval record before every send. Reusing the owner-scoped approval service preserves audit/atomicity and avoids a new bypass or shadow approval mechanism.

**Alternatives considered**: wait for browser UI (contradicts requested workflow); skip approval (violates charter and send invariant); write the approval repository directly (bypasses service/audit boundary); use Mobile (explicitly excluded).

## Decision 7: Preserve one-domain execution and safe-close as outer invariants

**Decision**: Read-only gates may query multiple providers, but execution enables exactly one write domain only after final gate and budget reservation. Every exit path attempts rollback to write-disabled/all flags false; pending or unknown dispatch stops the run for reconciliation and never creates a replacement.

**Rationale**: The existing runner already has immutable prepare, durable dispatch, one-effect reconciliation, and rollback behavior. Mission 15 should extend truthful readiness, not weaken these controls while automating the LOCAL decision step.

**Alternatives considered**: enable all domains for faster execution (authorization bleed); reuse a prior gate after provider drift (stale evidence); retry by preparing a new intent (duplicate effect risk); report a chain write PASS before public confirmation (false evidence).

## Research Conclusion / 研究结论

Public dependencies are sufficiently reachable to eliminate the old blanket endpoint narrative. The remaining work is deterministic code and fixture classification: repair executable read bundles, normalize provider contracts, make all 14 gates explicit, and automate the already authorized LOCAL approval record without changing the durable transaction model. Current evidence supports real `TOKEN-01` and provider reads; it does not yet prove that any additional DAO/NFT write fixture is ready.
