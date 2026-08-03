# Research: Governed EOA DeFi, DAO, and NFT Providers

## Research Questions / 研究问题

1. 官方 packages 的 read 和 write 边界是什么，是否能直接满足 Gateway durable dispatch？
2. 哪些 agent-facing operations 可以形成 typed、curated、可审批的首期范围？
3. provider network/contract defaults 是否能安全映射到 Gateway 的 AELF/tDVV 模型？
4. 现有 worker、intent、approval 和 tx dispatch 能否复用，哪些数据需要扩展？
5. 在只有普通 EOA 与有限 tDVV ELF 的情况下，可以完成哪些 live acceptance？

## Sources / 来源

| Source | Version / Revision | Use |
| --- | --- | --- |
| AElfProject/aelf-skills catalog | generated 2026-03-30, schema 1.3.0 | Official package discovery and version pins |
| `@awaken-finance/agent-kit` | 1.2.4, gitHead `b94e6b4` | Awaken read/write API and network defaults |
| `@tomorrowdao/agent-skills` | 0.2.0, gitHead `b46b5b2` | DAO/governance API, simulation, config, contract semantics |
| `@eforest-finance/agent-skills` | 0.4.3, gitHead `759a03e` | NFT workflows, schemas, service gating and contract mapping |
| aelf-agent-gateway 0.2.0 | public `main` at mission creation | Existing intent, approval, worker journal and exactly-once baseline |

All external findings were verified against the pinned npm tarballs and official repositories. 所有外部结论均以固定 npm tarball 与官方仓库源码交叉确认。

## Provider Findings / Provider 结论

### Awaken 1.2.4

- Read SDK exports `getQuote`, `getPair`, `getTokenBalance`, `getTokenAllowance`, `getLiquidityPositions`, and K-line helpers. These can run without a signer when passed an explicit `NetworkConfig`.
- Write SDK exports `executeSwap`, liquidity helpers, and `approveTokenSpending`. `executeSwap` fetches a fresh route, automatically ensures allowance, signs, broadcasts, and waits through `AelfSigner.sendContractCall` in one call.
- The automatic allowance is `requiredAmount * 10`. This is incompatible with the Gateway's least-authority policy and cannot be reused for governed swaps.
- The package calls tDVV configuration `mainnet` and tDVW configuration `testnet`. Gateway must map by explicit chain ID, never by the provider's environment label alone.
- Defaults include RPC, API, token contract, swap hook, router, and factory addresses. Production writes must require explicit Gateway-approved snapshots instead of silently accepting package defaults.
- The npm artifact exports TypeScript source, so the existing provider bundling pipeline must compile it before Node runtime use.

### TomorrowDAO 0.2.0

- DAO functions cover create/update, proposal create, vote, withdraw, execute, discussion, and proposal-owner context. Network governance adds proposal list/detail and main-chain governance writes.
- `mode: simulate` returns `{chainId, contractAddress, methodName, args}` only. It is useful for typed intent construction but is not an RPC simulation or a guarantee of successful execution.
- `mode: send` resolves a private key, creates a contract instance, invokes the method, and waits for the transaction in one call. It does not expose signed bytes or a resumable pre-submit stage.
- DAO contract addresses are a single default set while RPCs are per chain. `TMRW_CONTRACTS_JSON` can override them, but Gateway must require explicit per-chain DAO address configuration and verify it before enabling writes.
- Network governance proposal list/detail refer to AELF governance, not ordinary TomorrowDAO proposal discovery. The first delivery therefore exposes network proposal reads as named and DAO proposal owner/discussion context without pretending they are the same resource.
- The package accepts generic `args` for many writes. Gateway must define its own typed proposal and vote schemas and exact method enum.

### eForest 0.4.3

- The registry contains 48 workflow/method skills across P0-P2. P0 includes collection/item creation, list, buy, offer/deal/cancel, transfer, price quote, and generic contract/API methods.
- `dispatchForestSkill` plus method-level skills form a broad dynamic surface. Exposing them would bypass Gateway contract, parameter, and value policies; they are not agent-facing APIs.
- `dryRun` reports the selected chain, contract, method, args, and steps but does not perform on-chain simulation.
- Write invocations call `AelfSigner.sendContractCall` directly. The same split-sign limitation applies.
- Read-only config can be resolved without a signer. Full config resolves signer/wallet from explicit/context/env sources, which is forbidden outside the provider worker.
- CMS config can return empty or changing contract data. Gateway snapshots exact addresses and refuses write readiness when required values are absent or ambiguous.
- Several upstream schemas use JavaScript `number` for prices. Gateway uses decimal strings and bounded integer base units to avoid precision loss.

## Exactly-Once Compatibility / Exactly-once 兼容性

The three packages do not expose a public `build -> sign -> persist -> submit` write protocol. Their write helpers combine at least signing and broadcasting, and Awaken also re-quotes and may approve before the target swap. Calling them from a Gateway request handler would create a crash window where the node accepts a transaction before the Gateway can durably record the txId or signed bytes.

三个 packages 都没有公开 `build -> sign -> persist -> submit` 协议。若 Gateway 直接调用 write helper，进程可能在 node 接收后、txId 持久化前崩溃，重试会重新签名或重新解析 route，违反 0.2.0 invariant。

### Options considered / 方案对比

| Option | Benefits | Costs/Risks | Decision |
| --- | --- | --- | --- |
| A. Invoke upstream write helpers directly | Smallest code diff | Breaks durable dispatch, re-quotes at send, broad signer/private-key surface, 10x Awaken approve | Rejected |
| B. Use upstream reads/schemas and implement worker-side deterministic contract plans | Preserves exact catalog, policy and journal; provider semantics remain pinned | More adapter/codegen work; must maintain provider contract tests | Selected |
| C. Ship all new domains read-only until upstream adds split signing | Lowest write risk | Does not satisfy requested vote/proposal/swap/NFT execution | Fallback per capability only |

Selected behavior: a write capability is `ready` only when its deterministic plan can be built, policy-checked, journaled, and submitted through the existing worker protocol. Otherwise that write capability remains `not_ready`; read/quote remains independently available.

## Curated Capability Decision / Curated 能力决策

| Capability | First delivery | Reason |
| --- | --- | --- |
| Awaken quote/pair/positions | Yes | Read-only and sufficient to prepare a bounded swap |
| Awaken exact-input swap | Yes | Core requested use case; can bind min output, route and deadline |
| Awaken add/remove liquidity | Deferred | Multi-token allowances and LP accounting increase blast radius |
| Independent token approve | No | Agent should not receive reusable spending-authority primitive |
| TomorrowDAO proposal create/vote | Yes | Explicitly requested and can be represented as typed contract plans |
| TomorrowDAO execute/withdraw | Deferred | Lifecycle and authorization semantics require separate risk review |
| Network governance/BP/resource | Deferred | Higher privilege and primarily main-chain operational actions |
| NFT collection/item create | Yes | Explicit request; gated by seed/issuer rights and exact metadata digest |
| NFT list/buy/transfer | Yes | Core NFT transaction lifecycle with bounded quantity/price/recipient |
| NFT offer/deal/bid/drop/AI | Deferred | Multi-party, auction, off-chain service, or broader authorization semantics |

## Network and Configuration Decision / 网络与配置决策

- Existing `AELF_NODE_AELF_RPC_URL` and `AELF_NODE_TDVV_RPC_URL` remain the authoritative RPC mapping.
- Provider API URLs and exact contract addresses are configured per domain and chain. Package defaults may seed development read configuration but never establish production write readiness.
- tDVW is not added to the public Gateway chain model in this mission. Provider references to tDVW are rejected unless a later mission adds an explicit Gateway chain contract.
- Mainnet/AELF domain writes default disabled. tDVV writes require domain feature flag, worker readiness, value policy, explicit contracts, and fixture evidence.

## Live Acceptance Feasibility / Live 验收可行性

| Flow | Current feasibility | Required fixture |
| --- | --- | --- |
| Awaken quote/pair | Runnable without wallet secret | Public provider/API availability and a liquid symbol pair |
| Awaken swap | Potentially runnable on tDVV | Input token balance, route liquidity, explicit small max amount, operator-approved recipient/account |
| TomorrowDAO proposal read | Partially runnable | Known proposal ID or API list support matching the requested DAO domain |
| TomorrowDAO proposal create | External blocker likely | DAO membership/proposal rights, target contract/method/value fixture |
| TomorrowDAO vote | External blocker likely | Known open proposal and voting-token balance/allowance |
| NFT reads/quote | Runnable if public API/CMS available | Known collection/item symbol |
| NFT collection/item create | External blocker likely | SEED entitlement, issuer rights, metadata fixture and fees |
| NFT list/buy/transfer | External blocker likely | Owned test NFT, counterparty/listing and payment-token balance |

The funded EOA's existing tDVV ELF is sufficient for fees and possibly a tightly capped swap, but it does not prove DAO voting rights, proposal permissions, SEED ownership, NFT ownership, or market listings. Live evidence must not infer those capabilities from ELF balance alone.

## Security and Operational Decisions / 安全与运维决策

1. No new request or config field accepts private key, mnemonic, password, keystore, auth bearer, signed bytes, or signer context.
2. All new send bodies are strict `{prepareId}` schemas.
3. Provider snapshots are immutable and hashed with the canonical domain intent.
4. Quotes have explicit observed-at and expires-at. Send never refreshes a quote automatically.
5. Allowance is exact by default, may use only a configured cap, and is visible in the approval summary.
6. `GATEWAY_WRITE_MODE=disabled` blocks prepare and send while preserving reads and diagnostics.
7. Generic upstream skills are denied by exact catalog and architecture tests.
8. Logs, audit, API responses, docs, and test fixtures contain public IDs only and are scanned by the existing secret gate.

## Research Conclusion / 研究结论

The requested EOA capability expansion is feasible without changing the core trust model, but only through a Gateway-owned domain layer and deterministic worker plans. Official packages remain authoritative compatibility inputs for read APIs, schemas, network semantics, and contract behavior; they are not trusted as an end-to-end transaction boundary. Implementation should be split into provider foundation, governed read/prepare contracts, deterministic write dispatch, and live evidence work packages.

所请求的能力可以在不改变 trust model 的前提下实现，但必须增加 Gateway-owned domain layer 与 worker deterministic plan。官方包作为 read/schema/contract semantics 的兼容依据，而不是直接作为端到端交易执行边界。
