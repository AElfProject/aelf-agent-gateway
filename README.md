# aelf Agent Gateway

[简体中文](README.zh-CN.md) | [Legacy English path](README_EN.md)

`README.md` is the authoritative English README. `README_EN.md` remains only as a compatibility entry point; current English content and the generated API catalog live here.

aelf Agent Gateway is a local or private-network query and execution gateway for AI agents. NyxID exposes typed OpenAPI/MCP tools while the Gateway owns provider routing, identity verification, validation, risk policy, human approval, audit, and local signer access.

Private keys, mnemonics, wallet passwords, raw keystores, unsigned or signed transaction bytes, credentials, provider payloads, and signer internals never enter public documentation or agent-facing output.

> Current contract: Mission 18 keeps the exact allowlist of 77 curated operations and adds bounded DAO creation plus NFT SEED fixture capabilities. The original 38-operation v0.2 subset remains compatible; the 65-operation Mission 10/11 and 72-operation Mission 15 snapshots remain historical evidence. Catalog presence, provider smoke, typed readiness, and automated tests prove availability and contract shape; they do not establish a live-chain `PASS`, external authority, funding, liquidity, or approval to spend.

## Architecture

```text
AI Agent
  -> NyxID OpenAPI/MCP tool
  -> aelf Agent Gateway
       -> immutable prepare
       -> same-owner human approval
       -> send(prepareId only)
       -> isolated provider worker
       -> public-chain reconciliation
```

The Gateway is not a wallet application and does not expose generic provider-native dispatch, arbitrary raw transactions, or signer material.

## Current Capabilities

| Capability | Current state | Safety boundary |
| --- | --- | --- |
| Runtime/OpenAPI catalog | Exact 77-operation allowlist | Missing, duplicate, unexpected, or forbidden operations fail closed |
| Wallet, balance, portfolio, explorer, and contract reads | Implemented | Read-only by default |
| EOA and curated contract writes | Implemented behind flags | Immutable prepare, approval, `prepareId`-only send, reconciliation |
| Awaken | Curated reads and swap prepare/send | Exact/capped allowance; one domain at a time |
| TomorrowDAO | Curated reads, proposal, and vote prepare/send | Real authority and active fixtures are required |
| eForest NFT | Curated reads and create/list/purchase/transfer prepare/send | Real creator/owner/market fixtures are required |
| Fungible Token lifecycle | Quote plus staged purchase/create/issue prepare/send | Token budget is independent and starts `UNAPPROVED` |
| Durable dispatch | Implemented | Exactly-once claim, encrypted journal, and `UNKNOWN` quarantine |
| NyxID approval | Durable default | Final/default provider is `GATEWAY_APPROVAL_PROVIDER=nyxid` |

## Mission 15 production live-case readiness

Mission 15 defines a narrow controlled exception window, not normal production behavior and not blanket authorization to execute transactions. The canonical procedure is the [Live Transaction Acceptance Runbook](docs/live-transaction-acceptance.md); the [Operator Guide](docs/nyxid-aelf-gateway-operator-guide.md) owns reviewed commands, safe-close verification, and incident handling.

- Ordinary write execution is tDVV-only. Normal actions share an aggregate cap of `2 ELF` including fees, and each case remains at or below `0.01 ELF` including fees.
- `TOKEN-02` and `TOKEN-03` MainChain purchase/create are excluded from Mission 15. A MainChain balance, quote, or existing runtime route does not widen this scope.
- TOKEN-01 verifiedRead is zero-effect evidence: it publishes only allowlisted quote status/symbol/price fields with `effectCount=0`, no transaction reference, and no approval or budget implication.
- Token accounting is independent and begins `UNAPPROVED`. A quote, fee estimate, reserve, balance, or old approval does not authorize Token spend. SEED purchase requires a current quote and a newly explicit approved Token cap that includes worst-case prerequisites and fees.
- Exactly one domain write family may be enabled at a time. `--execute --ack-local-owner --ack-no-mobile` is an explicit operator decision source, but it still creates a durable same-owner `LOCAL` approval record before `prepareId`-only send and public reconciliation.
- Mobile delivery is not used in this acceptance run. This does not remove, bypass, or weaken the human approval boundary.
- The private run ledger is an owner-only regular file outside the repository with exact mode `0600`. Public output is a strict allowlist projection.
- Public outcomes are closed to `PASS`, `BLOCKED_EXTERNAL`, and `NOT_RUN`. A write is `PASS` only with exactly one confirmed public effect and a confirmed txId or AelfScan reference. Automated, dry-run, mocked, schema, provider-contract, configured-flag, or OpenAPI evidence cannot establish live `PASS`.
- External endpoint, funding, liquidity, asset, authority, listing, proposal, quote, or fixture gaps remain `BLOCKED_EXTERNAL`; they never authorize a substitute account, chain, action, or larger value.
- A provider code defect is an implementation/readiness failure, not an external prerequisite. Provider responses are normalized to typed facts and raw provider payload is never published.
- `UNKNOWN`, degraded readiness, cap or budget drift, quote/contract drift, unexpected allowance, provider drift, or sanitizer findings close the write window immediately.
- Closeout restores `GATEWAY_WRITE_MODE=disabled`, all domain write flags to `false`, and `GATEWAY_APPROVAL_PROVIDER=nyxid`, then reruns read-only doctors and preserves durable evidence.

Publication destinations are reserved at [JSON evidence](docs/live-transaction-evidence.json) and [bilingual Markdown evidence](docs/live-transaction-evidence.md). Until the controlled run publishes confirmed public evidence, these links describe destinations rather than live results; no automated result is rewritten as `PASS`.

## Approval and Token Lifecycle

The shipped Token lifecycle supports staged per-intent approvals. The read-only quote needs no approval. Mission 15 exercises TOKEN-01 read evidence and eligible tDVV TOKEN-04 behavior only; MainChain TOKEN-02/TOKEN-03 remain excluded. The Gateway does not ship a composite one-approval Manifest.

Confirmed purchase is not repeated if create fails. Confirmed create is not repeated if synchronization or issue fails. Exact or lower allowance is recorded as a separate effect, and an allowance revoke is a separately authorized operator action.

## Read-Only Quick Start

Requirements: Node.js 20+, pnpm 11, Bun 1.x, and `jq`.

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm dev
```

Production configuration belongs in environment/configuration or a secret manager. Keep `GATEWAY_WRITE_MODE=disabled` and all domain write flags false until a separately authorized operating procedure explicitly opens a bounded window.

Read-only checks:

```bash
pnpm verify:catalog
pnpm docs:api:check
pnpm doctor:domain-providers
pnpm doctor:nyxid-approval
```

The live runner is read-only unless `--execute` is explicitly supplied with a reviewed closed case plan and a private ledger location. This README intentionally does not provide a copy-paste live-write command.

## OpenAPI / MCP Operations

The section below is generated from runtime OpenAPI and `nyxIdV030RequiredCatalogOperations`. NyxID maps each `operationId` to a typed tool. The generator validates the runtime catalog and updates only the two authoritative locale READMEs.

<!-- BEGIN GENERATED:NYXID_OPENAPI_CATALOG -->
### NyxID Exact Catalog (77)

| Method | Path | operationId |
| --- | --- | --- |
| GET | `/health` | `getAelfGatewayHealth` |
| GET | `/chains` | `getAelfChains` |
| POST | `/wallets` | `createAelfWallet` |
| GET | `/wallet-provisions/{provisioningId}` | `getAelfWalletProvisioning` |
| GET | `/wallets` | `listAelfWallets` |
| GET | `/wallets/{walletId}` | `getAelfWallet` |
| POST | `/wallets/{walletId}/active` | `setAelfActiveWallet` |
| GET | `/balances` | `getAelfBalance` |
| GET | `/wallets/{walletId}/portfolio` | `getAelfPortfolio` |
| GET | `/wallets/{walletId}/tokens` | `getAelfTokenList` |
| POST | `/transfers/prepare` | `prepareAelfTransfer` |
| POST | `/transfers/send` | `sendAelfTransfer` |
| POST | `/contracts/view` | `viewAelfContract` |
| POST | `/contracts/write/prepare` | `prepareAelfContractWrite` |
| POST | `/contracts/write/send` | `sendAelfContractWrite` |
| POST | `/ca/recover/prepare` | `prepareAelfCaRecover` |
| POST | `/ca/recover/send` | `sendAelfCaRecover` |
| POST | `/ca/guardians/prepare` | `prepareAelfGuardianMutation` |
| POST | `/ca/guardians/send` | `sendAelfGuardianMutation` |
| POST | `/ca/auth/sessions` | `startAelfCaAuthorization` |
| POST | `/ca/auth/sessions/{sessionId}/challenges` | `sendAelfCaChallenge` |
| POST | `/ca/auth/sessions/{sessionId}/proofs` | `submitAelfCaGuardianProof` |
| GET | `/ca/auth/sessions/{sessionId}` | `getAelfCaAuthorizationStatus` |
| GET | `/approvals/{approvalId}` | `getAelfApproval` |
| POST | `/approvals/{approvalId}` | `decideAelfApproval` |
| GET | `/transactions/{txId}` | `getAelfTransactionResult` |
| GET | `/explorer/search` | `searchAelfscan` |
| GET | `/explorer/address/{address}` | `getAelfscanAddressDetail` |
| GET | `/explorer/transactions/{txId}` | `getAelfscanTransactionDetail` |
| GET | `/explorer/blocks/{blockId}` | `getAelfscanBlockDetail` |
| GET | `/explorer/statistics` | `getAelfscanStatistics` |
| GET | `/explorer/tokens/{tokenId}` | `getAelfscanTokenDetail` |
| GET | `/explorer/nfts/{collection}/{tokenId}` | `getAelfscanNftDetail` |
| GET | `/explorer/contracts/{contractAddress}/events` | `listAelfscanContractEvents` |
| GET | `/admin/audit-events` | `listAelfAuditEvents` |
| GET | `/admin/audit-events/export` | `exportAelfAuditEvents` |
| GET | `/admin/metrics` | `listAelfGatewayMetrics` |
| GET | `/admin/operator-readiness` | `getAelfOperatorReadiness` |
| GET | `/defi/awaken/quotes` | `getAelfAwakenSwapQuote` |
| GET | `/defi/awaken/pairs` | `getAelfAwakenPair` |
| GET | `/wallets/{walletId}/defi/awaken/positions` | `getAelfAwakenLiquidityPositions` |
| POST | `/defi/awaken/swaps/prepare` | `prepareAelfAwakenSwap` |
| POST | `/defi/awaken/swaps/send` | `sendAelfAwakenSwap` |
| GET | `/dao/network/proposals` | `listAelfDaoNetworkProposals` |
| GET | `/dao/network/proposals/{proposalId}` | `getAelfDaoNetworkProposal` |
| GET | `/dao/proposals/{proposalId}/context` | `getAelfDaoProposalContext` |
| GET | `/dao/proposals/{proposalId}/discussions` | `listAelfDaoProposalDiscussions` |
| POST | `/dao/organizations/prepare` | `prepareAelfDaoOrganization` |
| POST | `/dao/organizations/send` | `sendAelfDaoOrganization` |
| POST | `/dao/proposals/prepare` | `prepareAelfDaoProposal` |
| POST | `/dao/proposals/send` | `sendAelfDaoProposal` |
| POST | `/dao/votes/prepare` | `prepareAelfDaoVote` |
| POST | `/dao/votes/send` | `sendAelfDaoVote` |
| GET | `/nfts/collections/{symbol}` | `getAelfNftCollection` |
| GET | `/nfts/items/{symbol}` | `getAelfNftItem` |
| GET | `/nfts/items/{symbol}/market` | `getAelfNftMarketDetail` |
| GET | `/nfts/items/{symbol}/quote` | `getAelfNftPriceQuote` |
| GET | `/nfts/collections/seed-quotes/{symbol}` | `getAelfNftCollectionSeedQuote` |
| POST | `/nfts/collections/prepare` | `prepareAelfNftCollectionCreate` |
| POST | `/nfts/collections/seeds/purchase/prepare` | `prepareAelfNftCollectionSeedPurchase` |
| POST | `/nfts/collections/seeds/purchase/send` | `sendAelfNftCollectionSeedPurchase` |
| POST | `/nfts/collections/send` | `sendAelfNftCollectionCreate` |
| POST | `/nfts/items/prepare` | `prepareAelfNftItemCreate` |
| POST | `/nfts/items/send` | `sendAelfNftItemCreate` |
| POST | `/nfts/listings/prepare` | `prepareAelfNftListing` |
| POST | `/nfts/listings/send` | `sendAelfNftListing` |
| POST | `/nfts/purchases/prepare` | `prepareAelfNftPurchase` |
| POST | `/nfts/purchases/send` | `sendAelfNftPurchase` |
| POST | `/nfts/transfers/prepare` | `prepareAelfNftTransfer` |
| POST | `/nfts/transfers/send` | `sendAelfNftTransfer` |
| GET | `/tokens/seeds/quote` | `getAelfTokenSeedQuote` |
| POST | `/tokens/seeds/purchase/prepare` | `prepareAelfTokenSeedPurchase` |
| POST | `/tokens/seeds/purchase/send` | `sendAelfTokenSeedPurchase` |
| POST | `/tokens/create/prepare` | `prepareAelfTokenCreate` |
| POST | `/tokens/create/send` | `sendAelfTokenCreate` |
| POST | `/tokens/issues/prepare` | `prepareAelfTokenIssue` |
| POST | `/tokens/issues/send` | `sendAelfTokenIssue` |
<!-- END GENERATED:NYXID_OPENAPI_CATALOG -->

Every agent-facing send request accepts exactly `{prepareId}` with no extra properties. Route, contract, amount, recipient, allowance, and provider payload cannot be replaced at send time.

## Compatibility

- The first 38 operations remain the v0.2 compatibility subset through `nyxIdRequiredCatalogOperations`.
- The 65-operation Mission 10/11 records are historical snapshots and are not rewritten as Mission 12 evidence.
- Runtime validation, generated API documentation, doctors, and current release gates use the exact 77-operation contract.
- `README_EN.md` is retained for old links and points to this file; it is not a third catalog source.

## Key Safety Configuration

| Setting | Required posture |
| --- | --- |
| `GATEWAY_WRITE_MODE` | `disabled` by default and after closeout |
| `GATEWAY_APPROVAL_PROVIDER` | `nyxid` durable default; temporary `local` only inside the controlled same-owner window |
| Domain write flags | All `false` by default; at most one enabled during acceptance |
| Private live ledger | Owner-only regular file outside the repository, mode `0600` |
| Normal budget | At most `2 ELF` including fees plus each smaller case cap |
| Token budget | Independent, quote-bound, and initially `UNAPPROVED` |

See the [Operator Guide](docs/nyxid-aelf-gateway-operator-guide.md) for complete configuration, readiness, incident, and rollback guidance.

## Explicitly Unsupported or Pending

- Agent-facing private-key, mnemonic, keystore, credential, or wallet-secret export.
- Arbitrary raw transactions, raw contract send/forward, signer bytes, or generic provider/MCP dispatch.
- Unlimited or recurring approval, unbounded allowance, or unrelated mainnet DApp writes.
- A generalized multi-transaction/composite Manifest or one-approval Token lifecycle.
- Mobile delivery as part of the Mission 12 acceptance path.
- Substituting accounts, chains, assets, fixtures, or higher values when external prerequisites are absent.
- Treating automated verification as a live-chain `PASS`.

## Verification

```bash
pnpm exec vitest run tests/contract/completion-audit.test.ts tests/contract/readme-api-sync.test.ts
pnpm docs:api:check
pnpm verify:catalog
pnpm secret:scan
pnpm verify:release
```

The full release gate may require separately supplied local infrastructure such as the real PostgreSQL test DSN. Tests and catalog checks do not perform live writes.

## Documentation

- [Live Transaction Acceptance Runbook](docs/live-transaction-acceptance.md)
- [Operator Guide](docs/nyxid-aelf-gateway-operator-guide.md)
- [Mission 12 / v0.3.0 Live Checklist](docs/v0.3.0-agent-capabilities-live-checklist.md)
- [Workflow and Approval Catalog](docs/workflow-approval-catalog.md)
- [Workflow Interaction Guide](docs/workflow-interaction-guide.md)
- [Public Output Boundary](docs/output/README.md)
- [Planned JSON Evidence](docs/live-transaction-evidence.json)
- [Planned Bilingual Evidence](docs/live-transaction-evidence.md)
- [Historical v0.3.0 Capability Evidence](docs/v0.3.0-agent-capabilities-live-evidence.md)
- [Historical v0.2.0 Release Evidence](docs/v0.2.0-release-evidence.md)
- [Security Review](docs/security-review.md)
- [Security Reporting](SECURITY.md)

## License

[MIT](LICENSE)
