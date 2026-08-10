# Live Case Readiness Contract

## Provider Boundary Contract

1. Every production read used by a gate is invoked through a curated typed adapter export.
2. Awaken built-runtime verification calls both tDVV pair and 0.001 ELF quote exports under Node >=20; import success alone is insufficient.
3. TomorrowDAO list calls use `limit <= 20`. Detail normalization reads the bounded nested proposal object and rejects requested/returned proposal identity mismatch.
4. eForest URL composition produces one canonical `/api/app/...` path, never `/api/api/...`. Owner/ID inputs required by collection/item resources are explicit and validated before the request.
5. Provider timeout, malformed payload, oversize payload, stale quote, contract drift, or identity mismatch yields no partial typed fact and cannot become `READY`.
6. Generic skill dispatch, signer context, wallet access, write helpers, raw provider objects, and provider credentials never cross the read boundary.

## Fourteen-Case Gate Contract

| Case | Required typed gate | READY requires | Mission 15 blocked prerequisite when absent |
|---|---|---|---|
| `CORE-01` | transfer gate | tDVV ELF, owner wallet, recipient, balance, fee/cap, exact token contract | Existing confirmed effect is not repeated; otherwise exact balance/recipient/config gap |
| `CORE-02` | curated contract gate | harmless allowlisted tDVV contract/method, authority, bounded value/fee | harmless contract fixture |
| `AWAKEN-01` | swap gate | tDVV pair + fresh 0.001 ELF route, liquidity, balance, allowance, exact contracts | liquidity/balance/contract prerequisite |
| `DAO-01` | proposal-create gate | proposer authority, harmless target allowlist, exact DAO contracts, bounded deposit/fee | proposer authority or harmless target fixture |
| `DAO-02` | vote gate | active proposal detail, voter authority, voting balance/allowance, exact contracts | active proposal or voter authority |
| `NFT-01` | collection-create gate | disposable symbol, creator authority, exact contracts/SEED state, quantity 1 | disposable symbol/creator prerequisite |
| `NFT-02` | item-create gate | confirmed owned collection, creator authority, item metadata, recipient, quantity 1 | owned collection/item fixture |
| `NFT-03` | listing gate | owned item, marketplace, bounded terms, allowance, quantity 1 | owned item/market prerequisite |
| `NFT-04` | purchase gate | active listing, fresh price quote, buyer balance/allowance, quantity 1 | active listing/buyer funding prerequisite |
| `NFT-05` | transfer gate | owned item, disposable recipient, exact contract, quantity 1 | owned item/recipient prerequisite |
| `TOKEN-01` | FT SEED quote gate | fresh available quote, exact contract-set hash, zero spend | stable quote/contract-set prerequisite |
| `TOKEN-02` | SEED purchase gate | separate current MainChain funding and complete Token cap | MainChain funding + Token approval; no prepare in Mission 15 |
| `TOKEN-03` | Token create gate | confirmed purchased SEED, creator authority, exact configuration/contracts | confirmed SEED/create authorization; no prepare in Mission 15 |
| `TOKEN-04` | initial issue gate | confirmed create/sync state on tDVV, issue authority, recipient, bounded amount | create/sync + issue fixture prerequisite |

The registry must contain exactly these 14 identities. Production code has no domain-wide or non-CORE fallback.

## Read-Only TOKEN-01 Contract

`TOKEN-01` may publish only:

```json
{
  "caseId": "TOKEN-01",
  "status": "PASS",
  "effectCount": 0,
  "verifiedRead": {
    "kind": "TOKEN_SEED_QUOTE",
    "symbol": "NYXQA",
    "status": "AVAILABLE",
    "priceSymbol": "ELF",
    "priceAmount": "2"
  }
}
```

The real quote additionally remains bound to quote ID, expiry, and contract-set hash inside the private run state. It creates no approval, reservation, signing, broadcast, or Token authorization.

## No-Mobile Write Contract

A normal write may proceed only in this order:

```text
current typed gate READY
-> normal budget reservation succeeds
-> exactly one domain enabled
-> current typed gate READY again
-> immutable prepare returns prepareId + approvalId + reviewed preview
-> authenticated same-owner POST /approvals/{approvalId} {"decision":"APPROVE"}
-> persisted provider=LOCAL/status=APPROVED/owner match
-> POST reviewed send route with exactly {"prepareId":"..."}
-> public-node reconciliation
-> rollback to write-disabled/all domain flags false
```

No Mobile request is created or delivered. The CLI acknowledgement is not a send bypass; it is the explicit decision source used to create the ordinary durable LOCAL approval record.

## Budget And Dispatch Contract

- Normal case exposure is `valueRaw + allowanceRaw + feeRaw <= 1,000,000` atomic ELF (`0.01 ELF`).
- Aggregate normal reserved plus confirmed exposure is `<= 200,000,000` atomic ELF (`2 ELF`).
- Token quote price and Token budget are excluded from normal exposure; Token budget remains `UNAPPROVED`.
- One prepare ID maps to one immutable preview, approval, signed digest, txId, and expected effect.
- Duplicate send returns the existing observation and creates zero second signing/broadcast.
- `PENDING` or `UNKNOWN` stops further execution until the same transaction is reconciled; no replacement prepare/send is allowed.

## Public Evidence Contract

- Each completed run publishes all 14 cases in canonical order with one terminal public status.
- A write is `PASS` only with exactly one confirmed effect and a confirmed txId/AelfScan reference.
- A read is `PASS` only with an allowlisted typed verification and zero effect.
- A blocked case includes a bounded, specific prerequisite and has `NOT_STARTED` dispatch state.
- Test wallet addresses, confirmed txIds, and AelfScan links may be public.
- Private key, mnemonic, keystore/password, JWT/Authorization, signed transaction, provider raw payload, private ledger/path, or personal path is forbidden.
