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
  "contractSetHash": "<sha256>",
  "quoteDigest": "<sha256>"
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
  "issuedQuote": {
    "assetType": "NFT_COLLECTION",
    "providerTokenType": "NFT",
    "symbol": "NYXART-0",
    "available": true,
    "priceSymbol": "ELF",
    "price": "2",
    "priceRaw": "200000000",
    "quotedAt": "<date-time>",
    "expiresAt": "<date-time>",
    "contractSetHash": "<sha256>",
    "quoteDigest": "<same sha256 as quoteDigest>"
  },
  "idempotencyKey": "fixture-nft-seed-buy-v1",
  "prerequisitePrepareId": "<optional exact ELF approval prepareId>"
}
```

`issuedQuote` is the complete immutable response previously returned by the quote route. Its digest must equal top-level `quoteDigest`, its identity and stable execution terms must match the requested NFT collection SEED, and its local window must satisfy `quotedAt <= now < expiresAt` with `0 < expiresAt - quotedAt <= EFOREST_TOKEN_QUOTE_TTL_MS`. The Gateway rejects an invalid or overlong client-carried window before provider access or persistence, then performs a stateless execution-time re-quote; no process-local quote cache is required.

Behavior mirrors the governed FT SEED workflow but persists NFT token type. When ELF allowance is insufficient, prepare returns one exact `NFT_SEED_PAYMENT_APPROVE` prerequisite; the target purchase cannot be prepared until that approval is confirmed and current allowance matches.

### `POST /nfts/collections/seeds/purchase/send`

```json
{ "prepareId": "prep_..." }
```

After confirmation, public reconciliation extracts the real `SEED-<n>` from allowed Buy logs and verifies owner/balance/views before producing `ConfirmedSeedEvidence`.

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
