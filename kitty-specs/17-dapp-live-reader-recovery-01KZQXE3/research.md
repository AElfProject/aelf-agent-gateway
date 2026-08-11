# Research: DApp Live Reader Recovery

## Sources

- Hub manifest and exact-pinned package metadata for seven independent AElf skill repositories.
- Installed source for Awaken 1.2.4, TomorrowDAO 0.2.0 and eForest 0.4.3.
- Existing Gateway provider adapters, routes, domain facts, production composition and Mission 16 public/private evidence contracts.
- Safe upstream test audit: 155 test files, 859 reported pass and 7 explicit skip; no real chain write was produced during the audit.

## Findings

### R-001: Upstream green is contract evidence, not live acceptance evidence

Awaken's default all-file run has cross-file mock pollution, while grouped suites pass. TomorrowDAO live reads can return early behind a switch. eForest workflow coverage is primarily dry-run and allows maintenance outcomes. Therefore the mission reuses source request/response semantics and adds Gateway-owned tests, but requires fresh Gateway reads and public reconciliation for PASS.

### R-002: Gateway already owns the correct safety boundaries

`AwakenAdapter`, `TomorrowDaoAdapter`, `EforestAdapter`, `EforestRuntimeSdk`, `DomainChainReadAdapter`, `ContractViewAdapter` and `LiveCaseReadinessService` already separate provider I/O from domain evaluation. The fix belongs in missing curated read exports/routes and `createProductionLiveCaseReadinessService()`, not in a generic skill dispatcher.

### R-003: Nine defects have two structural causes

- Awaken, DAO and NFT cases issue real Gateway requests, but plan/request identities and live provider normalization are not sufficiently aligned to produce complete facts.
- `TOKEN-02` and `TOKEN-03` are deliberately static false objects in production composition and therefore cannot produce observed blockers or cap data.

### R-004: Token creation crosses chains

SEED quote and purchase plus Token create occur on AELF MainChain. Token synchronization and initial issue are verified on tDVV. A tDVV ELF balance cannot satisfy MainChain purchase/create. The ordinary budget is therefore structurally incapable of authorizing the Token flow.

### R-005: Safe execution is already implemented

The existing runtime supports write-disabled startup, one-domain rebuild, immutable preview, same-owner durable `LOCAL` approval, prepareId-only send, exactly-once dispatch and public reconciliation. Reader repair should reuse this path and leave transaction semantics unchanged.

## Decisions

1. Treat pinned upstream code/tests as provider-contract provenance only.
2. Keep all runtime inputs configuration/plan driven and all outputs typed and allowlisted.
3. Use exact identity or exactly-one matching; never select the first candidate.
4. Complete read-only exact-14 validation before enabling any write domain.
5. Request a separate operator decision only after current Token readers can calculate a complete maximum exposure.

## Alternatives Rejected

- **Invoke generic skill/MCP dispatch from Gateway**: rejected because it widens the trusted surface to signer, wallet and write exports and weakens schema control.
- **Copy upstream raw payloads into live evidence**: rejected for privacy, stability and contract-ownership reasons.
- **Convert a failed read into a likely external blocker**: rejected by Mission 16 truthful blocker semantics.
- **Fund MainChain with the ordinary budget**: rejected because chain and budget authorization are different and Token price is materially larger than ordinary cases.
- **Execute cases before exact-14 preflight is green**: rejected because incomplete observation can hide contract, identity or allowance risk.
