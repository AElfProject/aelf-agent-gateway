# Contract: Bounded Fixture Runner

## Inputs

The CLI accepts no wallet secrets and no arbitrary operation list. It requires:

- an absolute reviewed fixture plan path;
- an absolute private ledger path outside the repository;
- exact tested revision;
- runtime dependency injection/composition that resolves existing wallet profiles and Gateway routes;
- mode `--preflight-only` or explicitly authorized live mode.

The reviewed plan has a closed schema with seller/buyer wallet IDs, public expected addresses, ordered symbol fallbacks, exact asset constants (`collectionSupply=1`, `itemSupply=10000`, `tradeQuantity=1`), AELF/tDVV caps, contract/descriptor hashes, approval provider `LOCAL`, zero Mobile requirement, per-step routes, effect types, and expiry.

## Preconditions

Before any prepare, the runner proves:

1. global writes and all domains are disabled;
2. runtime approval provider is durable `LOCAL` and Mobile delivery is unavailable;
3. seller/buyer are accessible EOA profiles under the same approved owner, have distinct base addresses, and match plan addresses;
4. AELF/tDVV public nodes and every contract/descriptor actually referenced by the reviewed steps match reviewed hashes; unused AELF NFT endpoints are not readiness prerequisites for the tDVV NFT lifecycle;
5. fresh balances, existing allowances, both SEED quotes, symbols, and projected fees fit separate caps;
6. no existing workflow/idempotency binding is pending, unknown, or identity-conflicting;
7. public evidence target is allowlisted and private ledger is a user-owned non-symlink regular file with mode `0600` outside the repo.

Any failure produces one typed stop state and zero new prepare.

## Step Protocol

For each ordered step:

1. Reconcile any persisted prepare/dispatch before reading readiness.
2. Verify predecessor confirmed effect and fresh state digests.
3. Refresh identity, authority, balance, allowance, quote/listing, descriptor, and expiry facts.
4. Reserve chain-specific ELF exposure atomically.
5. Enable exactly one required domain and verify runtime posture.
6. Call the Gateway prepare route once with the reviewed idempotency key.
7. Create/verify one same-owner durable LOCAL approval record for the immutable preview.
8. Call send with `{prepareId}` only once.
9. Reconcile public-node status/effect; never auto-resend pending/ambiguous work.
10. Disable the domain, settle/release the reservation as allowed, persist private state, and publish only confirmed allowlisted evidence.

The next step cannot start until step 10 has a confirmed/verified predecessor or an explicit terminal stop.

## Restart Semantics

- `PREPARED/APPROVED`: load the same immutable intent; do not create another.
- `SIGNED/SUBMITTED/UNKNOWN`: reconciliation-only mode; block replacement and later steps.
- `CONFIRMED`: verify current chain state and continue without replay.
- `FAILED`: replacement requires proof that no signing/broadcast/effect exists plus a new reviewed plan/idempotency binding.
- `QUARANTINED`: no automatic progress.

## Cap Semantics

```text
AELF: confirmedExposureRaw + reservedExposureRaw <= 475000000
tDVV: confirmedExposureRaw + reservedExposureRaw <= 25000000
```

Each reservation equals planned ELF value + exact new allowance exposure + fee reserve. Non-ELF Token/NFT/vote quantities are recorded but excluded. A quote/fee increase causes `STOPPED_CAP`; the runner never lowers fee reserve or expands a cap to continue.

## Terminal Output

Successful fixture completion requires verified Token, DAO/proposal/vote, NFT ownership history, all transactions terminal, no duplicate effect, public evidence secret scan pass, and all writes disabled. The runner then creates a fresh exact-14 plan or invokes a dedicated plan builder; it does not directly mutate exact-14 result rows.

Any stop still performs shutdown verification and publishes only already confirmed effects plus a typed non-sensitive stop reason.
