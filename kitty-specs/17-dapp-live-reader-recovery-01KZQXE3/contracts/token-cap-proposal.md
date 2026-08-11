# Contract: Token Cap Proposal

## Purpose

Provide the operator with the exact current maximum exposure required for AELF MainChain SEED purchase and Token creation without granting spend authority.

## Invariants

1. The proposal is bound to one run, current quote, exact contract-set hash and expiry.
2. It includes SEED price, purchase fee cap, create fee cap, reserve, allowance cap and total maximum exposure in ELF raw units.
3. `maximumExposureRaw` equals the checked sum of every component and cannot exceed the representable bounded integer range.
4. `allowanceCapRaw` is exact/capped and never unlimited.
5. `authorization` emitted by all read paths is exactly `UNAPPROVED`.
6. Ordinary tDVV budget and prior approvals cannot satisfy this proposal.
7. A stale quote, missing fee/reserve, missing MainChain balance, contract drift or incomplete component makes the proposal unavailable and keeps Token prepare unreachable.

## Side-Effect Boundary

Reading, returning, persisting or publishing a Token cap proposal performs zero approval, prepare, signing, broadcast, sync or issue action. A later explicit operator confirmation must bind the complete proposal before any Token write can begin.
