# Research: Test Assets DAO NFT Closure

## R1 - Reuse the Gateway as the only write boundary

**Decision**: All live writes go through existing or newly added typed Gateway prepare/send routes, durable LOCAL approvals, dispatch, and reconciliation. Exact-pinned official skill packages are used only to verify contract names, fields, provider endpoints, and expected workflow behavior.

**Rationale**: The checked-in Gateway already owns immutable intent hashing, owner scoping, approval projection, prepareId-only send, crash-safe exactly-once dispatch, and public reconciliation. Calling `daoCreate`, `buySeed`, or another skill write export directly would bypass those controls and violate FR-013/C-008.

**Alternatives considered**: Directly invoke official skills with EOA signer; generic `CONTRACT_WRITE`; a one-off shell script. Rejected because each either carries signer material outside the Gateway or lacks domain-specific identity/effect validation.

## R2 - Add `DAO_CREATE` as a first-class domain operation

**Decision**: Extend DAO operations from proposal/vote to include `DAO_CREATE`; add a typed CreateDAO codec/decoder, descriptor-bound policy, public-node postcondition reader, approval projection, DB/dispatch support, and narrow prepare/send routes.

**Rationale**: `@tomorrowdao/agent-skills` 0.2.0 exposes `daoCreate` as a call to the configured DAO contract method `CreateDAO`, but its public input is an unchecked `Record<string, unknown>`. The deployed descriptor supplies the actual fields (`metadata`, `governanceToken`, `governanceMechanism`, `members`, `governanceSchemeThreshold`, `highCouncilInput`, `isTreasuryNeeded`, `files`, `isNetworkDao`, `proposalThreshold`). Gateway policy must validate these fields, their enums, threshold units, creator, contract set, and resulting daoId.

**Alternatives considered**: Treat DAO create as generic contract write; create an existing DAO proposal without a new DAO; use provider response as completion. Rejected because they cannot prove Token-governed DAO identity and chain postconditions.

## R3 - Use REFERENDUM/TOKEN_BALLOT and descriptor-derived non-zero thresholds

**Decision**: Create on tDVV with governance mechanism `REFERENDUM` (descriptor enum 0), vote mechanism `TOKEN_BALLOT` (descriptor enum 1), governance token equal to the confirmed FT symbol, and non-zero thresholds that permit the exact one-token scenario. Bind the finalized numeric threshold fields only after current descriptor and view validation.

**Rationale**: The existing vote reader determines Token ballot from on-chain voting-item data and enforces balance/allowance/voting power. The spec fixes the product outcome, but hard-coding unverified threshold field units during planning could create an unusable DAO. Descriptor-derived encoding plus post-create readback preserves both safety and intent.

**Alternatives considered**: Zero thresholds; `UNIQUE_VOTE`; hard-code historical descriptor values. Rejected because zero weakens the invariant, unique vote does not establish one-token-one-vote, and historical values may drift.

## R4 - Use only DAO `UpdateMetadata` for the harmless proposal

**Decision**: Reuse the existing typed `CreateProposal` path with transaction target equal to the new DAO contract, method `UpdateMetadata`, zero ELF value, and params containing only the confirmed new daoId plus bounded test metadata.

**Rationale**: The Gateway already packs/decodes `UpdateMetadataInput` and binds target/method/params digests. It is observable, reversible by a later metadata update, and cannot transfer assets when the target/method allowlist is exact.

**Alternatives considered**: No-op unknown method; ELF transfer to self; arbitrary contract method. Rejected because unknown methods may fail and transfers/third-party calls are explicitly forbidden.

## R5 - Keep atomic amounts as the persisted contract truth

**Decision**: Pass atomic/raw values to current Gateway contracts: FT total supply `100000000000000000`, initial issue `100000000000`, and vote `100000000`; display amounts are derived at 8 decimals and shown in approval/evidence.

**Rationale**: Current `TOKEN_CREATE` validates signed int64 raw supply. The official eForest CLI accepts display supply then multiplies by `10^decimals`, so using the same display number directly in Gateway would understate supply by 10^8. Atomic values remain within signed int64.

**Alternatives considered**: Change the public Token API to display amounts; decimals 0; copy official CLI input literally. Rejected to avoid unrelated API breakage and because decimals=8 is confirmed.

## R6 - NFT SEED must carry an explicit asset type

**Decision**: Introduce a typed NFT collection SEED quote/purchase workflow with `assetType=NFT_COLLECTION` and provider `tokenType=NFT`. It may reuse shared price, allowance, Buy codec, and log reconciliation components only after those components bind token type in their immutable evidence.

**Rationale**: The installed eForest 0.4.3 `fetchSeedInfo` and current Gateway `getTokenSeedQuote` default/force `tokenType=FT`. The official Buy contract call itself is `Buy({symbol, issueTo})`, but a production NFT quote must not be inferred from the FT response. FR-008 requires a distinct NFT prerequisite.

**Alternatives considered**: Use the FT quote as NFT price evidence; buy a second FT SEED and feed it to collection create; assume collection symbols need no SEED. Rejected as provider/asset identity drift. If the production API or descriptor does not support an NFT quote for `NYXART-0`, the runner stops before any NFT prepare.

## R7 - Superseded: continue collection creation through AELF TokenAdapter

**Status**: Superseded on 2026-08-18 by R12 after live T028 proved the configured AELF eForest NFT endpoint unavailable and the operator approved tDVV collection execution.

**Decision**: After NFT SEED ownership and exact allowance are confirmed, use existing `NFT_COLLECTION_CREATE` on AELF TokenAdapter with supply 1, decimals 0 semantics, issue chain tDVV, then require sync/readback before item creation.

**Rationale**: Prior independent review established deployed MultiToken `CreateInput` discards `seedSymbol`; the Gateway already uses TokenAdapter and verifies SEED balance/allowance. The new work is acquisition and evidence, not a second collection implementation.

**Alternatives considered**: MultiToken `Create`; direct eForest workflow `Create`; create collection on tDVV. Rejected due to SEED binding loss, bypassed approval controls, and confirmed chain placement.

## R8 - Separate fixture orchestration from exact-14

**Decision**: Create a bounded fixture plan/ledger/runner and leave the canonical exact-14 case catalog unchanged. After fixtures exist, generate a fresh exact-14 reviewed plan referencing them.

**Rationale**: The exact-14 runner assumes a fixed case set, one decision/intent owner, and a target-chain-oriented normal budget. Asset creation introduces additional prerequisite writes, two wallets, and separate AELF/tDVV caps. Mixing them would distort case results and make restarts unsafe.

**Alternatives considered**: Add more catalog cases; overload `TOKEN-02`/`NFT-01`; execute prerequisites manually. Rejected because it breaks parity/history or loses deterministic predecessor control.

## R9 - Track per-chain exposure with reservations

**Decision**: Maintain separate AELF/tDVV ledgers. Exposure is the sum of broadcast value, newly approved exact allowance exposure, and fee reserve for unsettled/confirmed steps as defined by the immutable plan. Existing sufficient allowance adds zero new approval step. Reserve before prepare and settle only from reconciled facts.

**Rationale**: The 4.75/0.25 caps are independent, and AELF is close to two quoted SEED prices. A single aggregate cap could spend tDVV headroom on AELF or double-count released prerequisites.

**Alternatives considered**: Check wallet balance only; sum nominal listing/Token values; one global cap. Rejected because balance is not authorization and non-ELF asset quantities are not ELF exposure.

## R10 - Use public addresses but positive-list every other evidence field

**Decision**: Publish both disposable wallet addresses, public chain IDs, asset/proposal IDs, txIds, AElfScan URLs, exact effect summaries, and display/atomic amounts. Reject raw provider objects, signer/approval internals, credentials, local paths, signed bytes, and stack traces.

**Rationale**: The operator explicitly allows test-wallet disclosure, while NFR-005 still requires zero secret leakage. Positive schemas are more defensible than redacting arbitrary runtime objects after the fact.

**Alternatives considered**: Mask addresses; publish raw transaction/provider JSON; private-only evidence. Rejected because addresses may be public and raw objects have unstable sensitive surfaces.

## R11 - Build an isolated LOCAL/no-Mobile candidate runtime

**Decision**: Do not mutate the already running write-disabled Gateway in place. Start an isolated candidate runtime/database/ledger using the same public configuration and EOA provider, `LOCAL` approval, no Mobile delivery, and at most one enabled domain at a time; restore/terminate it after evidence publication.

**Rationale**: Current local runtime uses write-disabled posture and may have an unrelated approval provider configuration. Isolation prevents config races and preserves existing operator state.

**Alternatives considered**: Toggle the current process; use NYXID provider without Mobile; use an in-memory database. Rejected because process-wide flags can race and in-memory state cannot provide durable approvals/restarts.

## R12 - Keep AELF NFT SEED acquisition but execute the limited NFT lifecycle on tDVV

**Decision**: Preserve NFT SEED quote/payment/purchase as the AELF Symbol Market prerequisite. Move `NFT_COLLECTION_CREATE_APPROVE` and `NFT_COLLECTION_CREATE` to the configured tDVV NFT path, then create one `NYXART-1` item with total supply `10000`. Model listing, buy, and return as an independent `tradeQuantity=1`; do not derive them from total supply. Production readiness requires only the NFT contract set used by these tDVV steps, while AELF Token lifecycle contracts remain required for SEED acquisition.

**Rationale**: The isolated T028 preflight proved `forestMainAddress`/`marketMainAddress` were empty for AELF and the AELF Forest descriptor request returned `403`, while the tDVV descriptor was readable. Keeping AELF NFT execution would make the mission permanently dependent on an unavailable endpoint. The operator explicitly approved a dedicated collection and one item limited to 10,000 units. Separating supply from trade quantity prevents a 10,000-unit listing or transfer while preserving a single real buy/return acceptance path.

**Alternatives considered**: Wait indefinitely for AELF CMS/descriptor recovery; bypass the governed NFT path with direct MultiToken create; create 10,000 distinct NFT symbols; set trade quantity to 10,000; move the AELF Symbol Market SEED purchase into the 0.25 ELF tDVV budget. Rejected because these options preserve the blocker, bypass SEED/approval controls, change the requested asset model, overexpose inventory, or violate the approved per-chain budget.

## Sources Reviewed

- `src/services/dao-write-service.ts`, `src/adapters/domain-chain-read-adapter.ts`, `src/services/nft-write-service.ts`, `src/services/token-lifecycle-service.ts`
- `scripts/live-acceptance.ts` and Mission 17 planning/evidence contracts
- `@tomorrowdao/agent-skills` 0.2.0 `src/domains/dao.ts`
- `@eforest-finance/agent-skills` 0.4.3 `src/core/seed.ts`, `src/core/token.ts`, `lib/api-client.ts`, and Forest workflow sources
- Current deployed protobuf descriptors previously retrieved from configured public nodes; descriptors must be fetched and hashed again during implementation/live preflight
