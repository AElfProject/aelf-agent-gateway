# Data Model: Test Assets DAO NFT Closure

## 1. Asset-Typed SEED Quote

| Field | Type | Rules |
|---|---|---|
| `assetType` | `FT | NFT_COLLECTION` | Immutable; maps to exact provider token type |
| `requestedSymbol` | string | One of the configured ordered fallbacks |
| `providerTokenType` | string | Must equal expected mapping, never inferred |
| `available` | boolean | Comes from successful exact identity response |
| `priceSymbol` | `ELF` | Other symbols rejected for this run |
| `priceRaw` | uint/int64 string | Exact 8-decimal ELF atomic amount |
| `quotedAt`, `expiresAt` | ISO timestamps | `expiresAt > quotedAt`, <= configured TTL |
| `contractSetHash` | SHA-256 | Exact chain-specific MultiToken + SymbolRegister/market adapter set used by this SEED workflow |
| `providerDigest` | SHA-256 | Canonical safe normalized quote, not raw payload |

Invariant: a quote can authorize a prepare only when symbol, asset type, price, expiry, contract set, and wallet issueTo still match a fresh read.

## 2. Confirmed SEED Evidence

| Field | Type | Rules |
|---|---|---|
| `assetType` | enum | Must match the originating quote |
| `tokenSymbol` | string | Exact requested asset symbol |
| `seedSymbol` | `SEED-<n>` | Extracted from confirmed AELF logs and verified by views |
| `owner` | address | Resolved seller address on the AELF Symbol Market prerequisite chain |
| `purchasePrepareId` | identifier | Private binding only |
| `purchaseTxId` | hash | Public transaction identity |
| `purchaseEffectDigest` | SHA-256 | Canonical confirmed Buy effect |
| `balanceRaw` | `1` | Exact current SEED ownership |
| `observedAt` | timestamp | Fresh public-node read |

Invariant: one confirmed SEED belongs to exactly one asset workflow. It cannot satisfy both FT and NFT collection creation.

## 3. Governance Token Fixture

| Field | Value/Type | Rules |
|---|---|---|
| `symbol` | `NYXGOV` fallback set | Selected before prepare and then immutable |
| `name` | `Nyx Governance Test Token` | Exact |
| `decimals` | `8` | Exact |
| `displaySupply` | `1000000000` | Approval/evidence display |
| `atomicSupply` | `100000000000000000` | Persisted contract value |
| `issueDisplayAmount` | `1000` | Exact |
| `issueAtomicAmount` | `100000000000` | Exact |
| `owner/issuer/recipient` | seller address | No other issue recipient |
| `createChain` | `AELF` | Exact |
| `issueChain` | `tDVV` | Exact |
| `state` | see below | Derived only from confirmed evidence |

State transitions:

```text
SYMBOL_SELECTED -> SEED_CONFIRMED -> CREATE_CONFIRMED -> SYNC_CONFIRMED
  -> ISSUE_CONFIRMED -> VERIFIED
```

Any pending/unknown dispatch pauses the transition. A confirmed step is never moved backward; mismatch produces `STOPPED_DRIFT`.

## 4. DAO Create Intent

| Field | Type | Rules |
|---|---|---|
| `walletId`, `creator` | identifiers | seller role and same owner |
| `chainId` | `tDVV` | Exact |
| `metadata` | bounded object | Exact name/description; no remote executable content |
| `governanceToken` | string | Confirmed FT symbol only |
| `governanceMechanism` | `REFERENDUM` | Encoded from current descriptor |
| `voteMechanism` | `TOKEN_BALLOT` | Encoded in scheme/threshold input |
| `thresholdPolicy` | `ONE_TOKEN_TEST` + atomic amounts | Stable domain input; non-zero and one-token test capable |
| `governanceSchemeThreshold` | internal descriptor-bound object | Derived from policy; not accepted as raw route input |
| `proposalThreshold` | internal descriptor-bound object/value | Derived from policy; non-zero and descriptor valid |
| `members`, `files` | bounded arrays | Empty unless descriptor requires creator membership |
| `highCouncilInput` | typed object | Disabled/empty for referendum |
| `isTreasuryNeeded`, `isNetworkDao` | `false` | Exact |
| `descriptorHash`, `contractSetHash` | SHA-256 | Current tDVV contracts/descriptors |
| `typedRequestDigest`, `packedInputDigest` | SHA-256 | Must survive decode round-trip |

Postcondition `DaoFixture`:

| Field | Rules |
|---|---|
| `daoId` | Unique hash from confirmed logs/view |
| `creator` | seller |
| `governanceToken` | selected FT |
| `mechanism/scheme/thresholds` | exact readback match |
| `daoContract/proposalContract/voteContract` | configured contract set |
| `createTxId/effectDigest` | one confirmed effect |

## 5. Harmless Proposal And Vote

`ProposalFixture` binds the new `daoId`, title `Start Gateway Governance Test`, `CreateProposal`, DAO contract target, `UpdateMetadata`, metadata digest, proposal/vote scheme IDs, active window, and zero ELF value. The proposal is valid only when the target daoId matches the new DAO.

`VoteFixture` binds seller, `APPROVED`, display amount `1`, atomic amount `100000000`, confirmed voting token, vote contract, lock/allowance context, expiry, and unique vote effect. A confirmed vote record prevents another vote prepare.

## 6. NFT Fixture

| Field | Rules |
|---|---|
| `collectionSymbol` | `NYXART-0` then `NYXARTA-0` fallback |
| `itemSymbol` | same prefix with `-1` |
| `collectionSupply` | `1` |
| `itemSupply` | `10000` |
| `tradeQuantity` | `1` |
| `decimals` | `0` |
| `seedPurchaseChain` | `AELF` Symbol Market prerequisite |
| `collectionChain/itemChain/marketChain` | `tDVV` / `tDVV` / `tDVV` |
| `seller` | creation and listing owner |
| `buyer` | distinct base address; purchase and return sender |
| `priceSymbol/priceRaw` | `ELF` / `100000` (0.001 ELF) |
| `listingId` | exact active listing identity |
| `ownershipHistory` | one traded unit: seller -> buyer -> seller, each confirmed; remaining supply is not transferred by this fixture |

State transitions:

```text
NFT_SEED_CONFIRMED -> COLLECTION_CONFIRMED -> SYNC_CONFIRMED
  -> ITEM_CONFIRMED -> LISTING_CONFIRMED -> PURCHASE_CONFIRMED
  -> RETURN_CONFIRMED -> VERIFIED
```

## 7. Fixture Step And Predecessor Binding

Each `FixtureStep` contains `stepId`, operation, role, chain, immutable request digest, idempotency key, required predecessor IDs, required predecessor effect/state digests, cap reservation ID, prepareId, approval status, dispatch state, txId, reconciliation state, expected effect, actual effect digest, and timestamps.

Allowed states:

```text
PLANNED -> READY -> RESERVED -> PREPARED -> APPROVED -> DISPATCHED
  -> CONFIRMED -> VERIFIED
```

Terminal/hold states: `FAILED`, `QUARANTINED`, `STOPPED_DRIFT`, `STOPPED_CAP`, `STOPPED_EXTERNAL`. Only `FAILED` with proof of no signing/broadcast may permit a newly approved replacement step; `UNKNOWN` never does.

## 8. Per-Chain Exposure Ledger

Each chain ledger stores `capRaw`, `confirmedExposureRaw`, `reservedExposureRaw`, and reservations. A reservation contains `valueRaw`, `newAllowanceRaw`, `feeReserveRaw`, and `totalRaw`, all ELF atomic strings.

Invariants:

- `confirmed + reserved <= cap` at every persisted transition.
- AELF cap is `475000000`; tDVV cap is `25000000`.
- Token/NFT quantities and governance vote amounts never enter ELF exposure totals.
- Existing allowance is not spent budget; only a new approval's bounded exposure is reserved, and duplicate confirmed approval is forbidden.

## 9. Public Fixture Evidence

Allowed fields: schemaVersion, runId, revision, step/case ID, operation, chainId, wallet role/address, public asset/DAO/proposal/listing ID, symbol, display/atomic amount or quantity, txId, AElfScan URL, effect kind/summary/digest, observed state digest, terminal status, timestamp.

Forbidden fields: walletId, ownerNyxUserId, prepareId, approvalId, idempotency key, provider snapshot/raw payload, private ledger path, headers/JWT, signer/private key/mnemonic/keystore data, signed bytes/digest, worker refs, stack traces.
