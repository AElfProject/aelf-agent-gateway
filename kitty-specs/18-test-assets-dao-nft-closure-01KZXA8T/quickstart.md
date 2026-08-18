# Quickstart: Test Assets DAO NFT Closure

This is the operator sequence the implementation must support. Command names are acceptance targets until their WP lands.

## 1. Automated Gates

Run focused tests first, then full project gates:

```bash
pnpm test:contract
pnpm test:provider
pnpm test:integration
pnpm test:ops
pnpm test:security
pnpm typecheck
pnpm build
pnpm docs:api:check
pnpm audit:dependencies
pnpm secret:scan
```

The live phase is forbidden if a newly introduced failure remains.

## 2. Candidate Runtime

Create an isolated durable candidate runtime with:

- production public AELF/tDVV RPC and provider contracts;
- seller and buyer EOA profiles already held by the local signer provider;
- `GATEWAY_WRITE_MODE=disabled` initially;
- every domain write flag disabled initially;
- approval provider `LOCAL` with durable storage;
- no NyxID/Mobile approval delivery;
- private DB/fixture ledger paths outside the repository.

Never print or copy signer credentials, wallet files, headers, approval storage, or private ledger content.

## 3. Fresh Read-Only Preflight

```bash
pnpm fixture:closure -- \
  --plan /absolute/private/fixture-plan.json \
  --ledger /absolute/private/fixture-ledger.json \
  --preflight-only
```

READY requires both public wallet addresses/roles, current AELF/tDVV balances, distinct same-owner identities, selected FT/NFT symbols, AELF FT/NFT-type SEED quotes, current Token/DAO contracts plus the actually used tDVV NFT contracts/descriptors, DAO threshold encoding, buyer payment readiness, exact allowances, all predecessor states, and projected exposure:

- AELF <= `4.75 ELF`
- tDVV <= `0.25 ELF`

If two SEED prices plus fee reserves exceed the AELF cap, stop. Do not top up automatically and do not switch to unapproved symbols.

## 4. Controlled Live Run

Only after preflight is READY, run the explicitly authorized live mode. The runner executes one domain and one immutable intent at a time, auto-records durable LOCAL approval, sends only `prepareId`, confirms with the public node, rereads state, and then advances.

Expected fixture order:

1. FT SEED allowance if needed, purchase, SEED allowance if needed, create, sync, issue.
2. DAO create, harmless metadata proposal, exact one-Token approved vote.
3. AELF NFT-type SEED allowance if needed and purchase; then tDVV collection allowance if needed, collection, and one `10,000`-supply item.
4. tDVV listing allowance if needed, list quantity `1`, buyer payment allowance if needed, buy quantity `1`, buyer-to-seller return quantity `1`.

An ambiguous/pending transaction stops the sequence in reconciliation-only mode. Do not rerun the command with a new ledger or idempotency keys to bypass it.

## 5. Exact-14 And Evidence

After fixture verification, build a fresh reviewed exact-14 plan from the confirmed public identities and run the existing acceptance path. Publish JSON and Markdown with 14 unique rows and parity checks.

Public output may contain the two test wallet addresses, symbols, public DAO/proposal/listing IDs, amounts/quantities, txIds, AElfScan URLs, and effect summaries. It must contain no keys, credentials, signed bytes, provider raw payloads, internal IDs, paths, or stack traces.

## 6. Shutdown Verification

Regardless of success or stop:

1. disable the active domain;
2. verify global and every domain write flag are disabled;
3. verify Mobile delivery count is zero;
4. reconcile all submitted/unknown dispatches to confirmed, failed, or quarantine;
5. keep confirmed chain effects and unused budget facts;
6. terminate the isolated candidate runtime without changing the original write-disabled runtime.
