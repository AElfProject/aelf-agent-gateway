# Contract: Governed Fixture API

All routes require Gateway bearer authentication, same-owner wallet access, active domain configuration, immutable prepare, durable approval, and prepareId-only send. Error responses use the existing traceable sanitized envelope.

## DAO Organization Create

### `POST /dao/organizations/prepare`

```json
{
  "walletId": "seller-wallet-id",
  "chainId": "tDVV",
  "name": "Nyx Governance Test DAO",
  "description": "Disposable Gateway governance fixture",
  "governanceToken": "NYXGOV",
  "governanceMechanism": "REFERENDUM",
  "voteMechanism": "TOKEN_BALLOT",
  "thresholdPolicy": {
    "kind": "ONE_TOKEN_TEST",
    "proposalTokenAmount": "100000000",
    "voteTokenAmount": "100000000"
  },
  "isTreasuryNeeded": false,
  "isNetworkDao": false,
  "descriptorHash": "<sha256>",
  "expiresAt": "<date-time>",
  "idempotencyKey": "fixture-dao-create-v1"
}
```

`thresholdPolicy` is a stable domain policy, not a raw deployed ABI object. The internal codec maps it to the exact current `governanceSchemeThreshold` and `proposalThreshold` descriptor fields, then proves encode/decode and post-create readback. Unknown fields, zero amounts, wrong Token, wrong chain, stale descriptor, treasury/network DAO, or non-seller wallet fail before persistence.

Success uses the existing intent response envelope with:

- `operation=DAO_CREATE`
- `chainId=tDVV`
- `stage=TARGET`
- preview limited to DAO name, governance token/mechanism, vote mechanism, thresholds, creator, contract, descriptor/contract-set digests, and expiry

### `POST /dao/organizations/send`

```json
{ "prepareId": "prep_..." }
```

No replacement parameters are accepted. Response follows existing send/sent-pending/confirmed semantics.

### DAO Postcondition Read

The implementation may add a narrow authenticated read endpoint or reuse a verified contract-view service. It must return a normalized `DaoFixture` only after daoId, creator, governance Token, mechanisms, thresholds, and contract set match public-node state. Provider-only identity is insufficient.

## NFT Collection SEED Quote

### `GET /nfts/collections/seed-quotes/:symbol`

Normalized response:

```json
{
  "assetType": "NFT_COLLECTION",
  "providerTokenType": "NFT",
  "symbol": "NYXART-0",
  "available": true,
  "priceSymbol": "ELF",
  "price": "2",
  "priceRaw": "200000000",
  "quotedAt": "<date-time>",
  "expiresAt": "<date-time>",
  "contractSetHash": "<sha256>"
}
```

The route refuses FT/default quote responses, ambiguous wrappers, identity mismatch, non-ELF price, missing price, or stale quote.

## NFT Collection SEED Purchase

### `POST /nfts/collections/seeds/purchase/prepare`

```json
{
  "walletId": "seller-wallet-id",
  "chainId": "AELF",
  "symbol": "NYXART-0",
  "assetType": "NFT_COLLECTION",
  "issueTo": "<seller AELF address>",
  "maxPrice": "2",
  "quoteDigest": "<sha256>",
  "idempotencyKey": "fixture-nft-seed-buy-v1",
  "prerequisitePrepareId": "<optional exact ELF approval prepareId>"
}
```

Behavior mirrors the governed FT SEED workflow but persists NFT token type. When ELF allowance is insufficient, prepare returns one exact `NFT_SEED_PAYMENT_APPROVE` prerequisite; the target purchase cannot be prepared until that approval is confirmed and current allowance matches.

### `POST /nfts/collections/seeds/purchase/send`

```json
{ "prepareId": "prep_..." }
```

After confirmation, public reconciliation extracts the real `SEED-<n>` from allowed Buy logs and verifies owner/balance/views before producing `ConfirmedSeedEvidence`.

The NFT SEED quote/payment/purchase remains an AELF Symbol Market prerequisite. It does not authorize collection execution against an unavailable AELF eForest endpoint.

## tDVV Collection And Limited Item

`POST /nfts/collections/prepare` uses `chainId=tDVV`, `issueChainId=tDVV`, `totalSupply=1`, `decimals=0`, the confirmed collection SEED evidence, and the configured tDVV collection contract set. The corresponding send route accepts only `{ "prepareId": "prep_..." }`.

`POST /nfts/items/prepare` uses the confirmed collection, `symbol=NYXART-1`, `totalSupply=10000`, and `decimals=0`. Listing, purchase, and return routes each use a separate `quantity=1`; they must never derive trade quantity from item total supply.

Production readiness for these routes requires the tDVV NFT contract/descriptor set actually used by the plan. Missing or forbidden AELF NFT endpoints are not a blocker once AELF NFT execution is absent from the reviewed step catalog.

## Existing Routes Reused

- `/tokens/create/prepare|send`
- `/tokens/issues/prepare|send`
- `/dao/proposals/prepare|send`
- `/dao/votes/prepare|send`
- `/nfts/collections/prepare|send`
- `/nfts/items/prepare|send`
- `/nfts/listings/prepare|send`
- `/nfts/purchases/prepare|send`
- `/nfts/transfers/prepare|send`

Implementation must update operation catalogs, OpenAPI schemas, approval projections, persistence constraints/migrations, dispatch allowlists, provider planner contracts, security tests, and operator documentation in the same changes.
