# Data Model: Domain Provider Intents and Snapshots

## Design Principle / 设计原则

Reuse the existing intent, approval, and transaction-dispatch aggregates. 新领域不创建旁路交易表；在现有 intent 上增加 typed domain payload 与 provider snapshot，使所有 writes 继续由同一个 approval/dispatch 状态机治理。

## DomainIntent

Logical extension of the existing intent record. 现有 intent 的逻辑扩展。

| Field | Type | Rules |
| --- | --- | --- |
| `id` / `prepareId` | opaque ID | Existing owner-scoped identifier |
| `ownerId` | verified NyxID subject | Never derived from unverified headers in production |
| `walletId` | public wallet reference | Must resolve to owner-controlled EOA |
| `kind` | exact enum | `AWAKEN_SWAP_APPROVE`, `AWAKEN_SWAP`, `DAO_PROPOSAL_CREATE`, `DAO_VOTE`, `NFT_COLLECTION_CREATE_APPROVE`, `NFT_COLLECTION_CREATE`, `NFT_ITEM_CREATE`, `NFT_LIST_APPROVE`, `NFT_LIST`, `NFT_BUY_APPROVE`, `NFT_BUY`, `NFT_TRANSFER` |
| `chainId` | `AELF` or `tDVV` | Write readiness is per kind and chain |
| `idempotencyKey` | bounded string | Unique with owner + kind; payload mismatch conflicts |
| `workflowId` | opaque ID or null | Links a prerequisite intent to a later target intent without sharing dispatch |
| `workflowStage` | enum or null | `PREREQUISITE` or `TARGET` for allowance-dependent flows |
| `payload` | discriminated typed JSON | Canonically serialized; no generic contract args at API boundary |
| `payloadHash` | SHA-256 hex | Covers payload and provider snapshot digest |
| `summary` | public typed JSON | Human-readable amounts, recipients, bounds, fees and warnings |
| `expiresAt` | timestamp | Required for quote/listing/proposal-sensitive writes |
| `approvalId` | opaque ID | Created atomically with intent |
| `status` | existing intent state enum | Existing transitions only |

## ProviderSnapshot

Persisted as public operational metadata associated with a DomainIntent. It contains no secret, signed transaction, or credential.

| Field | Type | Rules |
| --- | --- | --- |
| `provider` | enum | `awaken`, `tomorrowdao`, `eforest` |
| `packageVersion` | string | Exact pinned version |
| `chainId` | enum | Must equal intent chain |
| `contracts` | exact name/address map | Validated and allowlisted per operation |
| `observedAt` | timestamp | Provider observation time |
| `expiresAt` | timestamp | Send must occur before this value |
| `quote` | typed public value | Route/min output or NFT price/payment; absent for writes that need no quote |
| `simulation` | typed public value | Contract/method/parameter digest and optional fee estimate |
| `digest` | SHA-256 hex | Canonical hash of all fields except itself |

## ContractPlan

Worker input derived only from the approved DomainIntent. It is never accepted from an API request.

| Field | Type | Rules |
| --- | --- | --- |
| `steps` | bounded array | One target call plus optional exact/capped allowance prerequisite |
| `contractAddress` | aelf address | Must match snapshot allowlist |
| `methodName` | exact enum by intent kind | No free-form method |
| `params` | typed internal object | Reconstructed from validated intent, then digest-checked |
| `valuePolicy` | public limits | Amount, slippage, quantity, recipient and deadline bounds |
| `planHash` | SHA-256 hex | Bound into tx dispatch request |

## Domain Payload Variants / 领域 Payload

### AwakenSwapPayload

`symbolIn`, `symbolOut`, `amountIn` (decimal string), `slippageBps`, `minAmountOut`, `deadline`, route distributions, swap-hook address, allowance amount/cap.

### DaoProposalPayload

`daoId`, exact `proposalType`, target contract, exact target method, typed target params or packed digest, title/description digest, expiry, optional bounded value.

### DaoVotePayload

`daoId`, `proposalId`/`votingItemId`, exact vote option, integer vote amount, optional memo, vote contract, voting-token context, expiry.

### NftCreatePayload

Discriminator for collection/item plus symbol, token name, seed/parent symbol, owner, issuer, issue chain, integer supply, burnability, metadata map and metadata digest.

### NftMarketPayload

Discriminator for list/buy/transfer plus NFT symbol, integer quantity, seller/buyer/recipient where applicable, payment symbol/decimal amount, listing/expiry identifiers, market contract and maximum payment.

## Existing Aggregate Reuse / 现有聚合复用

- `Approval`: unchanged state machine; summary gains domain-specific fields.
- `TxDispatch`: unchanged exclusivity and crash-recovery semantics; payload/plan hash identifies the new contract plan.
- Worker journal: unchanged encrypted signed payload storage; provider and plan kind are public journal metadata only when already safe.
- Audit event: records domain kind, public identifiers, amount bounds, decision and txId; excludes provider raw response, auth headers and signed bytes.

## Invariants / 不变量

1. `DomainIntent.ownerId == Wallet.ownerId == Approval.ownerId`.
2. `ProviderSnapshot.chainId == DomainIntent.chainId == ContractPlan.chainId`.
3. Send is legal only when approval is approved, snapshot is unexpired, hashes match, and dispatch is exclusively claimed.
4. A ContractPlan cannot contain a contract, method, recipient, token, quantity, amount or deadline absent from the approved summary.
5. A prerequisite and target use different prepare IDs, approvals and dispatches; the target can be prepared only after the prerequisite is confirmed.
6. One `prepareId` maps to one payload hash, one plan hash, one signed digest and one txId.
7. Secret or raw signed material is invalid in every Gateway-owned JSON value.

## Migration / 迁移

Prefer an expand-only extension to the existing intent representation. If repository normalization requires a table, add `provider_snapshots` keyed one-to-one by `prepare_id`; do not duplicate approval or dispatch ownership. Existing 0.2.0 intents remain readable and executable under their original kind handlers.
