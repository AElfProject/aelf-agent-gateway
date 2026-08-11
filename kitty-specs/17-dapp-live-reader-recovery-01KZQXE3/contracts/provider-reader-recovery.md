# Contract: Provider Reader Recovery

## Input Boundary

Each reader receives only a reviewed `caseId`, current evaluation timestamp and bounded page size. Runtime request identity comes from `ReviewedLiveCasePlan` plus configured provider chain/contract sets.

## Required Behavior

1. Invoke only curated read exports or authenticated Gateway read routes.
2. Bound page size to 20 and each call to 15 seconds without unbounded retry.
3. Reject raw payloads that are oversized, too deeply nested, secret-bearing, malformed or ambiguous.
4. Match chain, contract set, requested object identity, wallet/owner identity, amount/quantity and freshness before producing typed facts.
5. Project only fields declared by `LiveCaseFactsByCaseId`.
6. Throw a sanitized read failure when complete typed facts cannot be formed; do not return a fabricated false/zero fact for transport or schema failure.

## Case Coverage

| Case | Mandatory observations |
|---|---|
| `AWAKEN-01` | pair, route/quote, liquidity, ELF balance, exact allowance |
| `DAO-02` | bounded proposal list/detail, active eligibility, target/method, voter context, balance/allowance |
| `NFT-01` | symbol availability, creator authority, SEED/config/fee state |
| `NFT-02` | exact owned collection, creator authority, metadata digest, recipient, quantity |
| `NFT-03` | exact owned item, market contracts, bounded terms, allowance, quantity |
| `NFT-04` | exact active listing, seller-bound quote, buyer balance/allowance, quantity |
| `NFT-05` | exact owned item, recipient, quantity, fee |
| `TOKEN-02` | AELF quote, funding/reserve, allowance, complete unapproved cap |
| `TOKEN-03` | confirmed SEED ownership, creator authority, symbol/config/fee state |

## Output Contract

- Complete facts evaluate to `READY` or one typed `BLOCKED_EXTERNAL` prerequisite.
- Any read/composition failure evaluates through Mission 16 as `NOT_RUN/GATE_DEFECT` publicly.
- Reader recovery never creates approval, prepare, signing, broadcast, replacement or chain effect.
