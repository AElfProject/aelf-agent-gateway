# Research: CA Guardian and Contract Allowlist Write Flow

## Source Baseline

- Local source plan: `/Users/project-owner/Downloads/NyxID+本地aelfWalletGateway方案.md`
- Current completion gap: `docs/completion-audit.md` lists CA wallet registration/recover, guardian flow, and contract view/write allowlist as mission 4 follow-ups.
- Current code state: `src/adapters/portkey-ca-adapter.ts` and `src/adapters/contract-write-adapter.ts` are default-off seams; no Gateway route currently exposes CA recover/guardian mutation or contract write.

## External Dependency Check

### aelf skill hub

Reference: https://github.com/AElfProject/aelf-skills

The hub currently lists the maintained aelf ecosystem packages used by the original方案:

- `@portkey/ca-agent-skills@2.3.0` for Portkey CA registration/auth/guardian/transfer operations.
- `@portkey/eoa-agent-skills@1.2.6` for EOA wallet/asset operations.
- `@blockchain-forever/aelf-node-skill@0.1.3` for aelf node querying and contract execution.
- `@aelfscan/agent-skills@0.2.2` for read-only explorer data.

Decision: keep using official/maintained ecosystem packages as the reference source, but do not expose their raw tools directly to agents. Gateway remains the anti-corruption layer.

### Portkey CA skill

Reference: https://github.com/Portkey-Wallet/ca-agent-skills

Relevant findings:

- Portkey CA capability includes wallet registration/recovery/guardian flows, transfer operations, wallet lock/unlock/status, manager sync status, contract view, and manager forward call.
- The docs explicitly separate read-only contract view from state-changing forward calls: read-only methods should use view-call; state-changing methods should use forward-call.
- Security docs describe encrypted manager key storage and private-key memory lifecycle, but also mention MCP conversation password handling. That raw MCP pattern is not acceptable for this Gateway product because agent prompts must never carry wallet passwords.

Decision: implement a Gateway CA adapter/provider boundary that accepts or produces only public metadata. Wallet passwords, manager keys, guardian secrets, raw keystore and verification codes remain outside agent-visible APIs. Guardian recover/mutation stays policy-denied/readiness-only in this mission.

### aelf node skill / aelf-command

References:

- https://github.com/AElfProject/aelf-node-skill
- https://github.com/AElfProject/aelf-command

Relevant findings:

- aelf node capability covers chain reads, transaction results, contract metadata, contract view and send transaction.
- Default public nodes include `AELF` and `tDVV`, matching the source方案.
- The contract execution distinction reinforces this mission's split between view and write routes.

Decision: contract view/write provider interfaces should support aelf node-style view/send behavior, but Gateway must enforce allowlist, approval and send-only-prepareId before any write provider is called.

## Options Considered

| Option | Verdict | Rationale |
| --- | --- | --- |
| Expose `@portkey/ca-agent-skills` raw MCP tools through NyxID | Rejected | Violates original product boundary; raw tools include guardian/contract operations and password-sensitive flows. |
| Add Gateway-curated CA and contract routes behind provider interfaces | Selected | Preserves policy, approval, audit, catalog and secret-redaction boundaries. |
| Implement full live CA recover/guardian mutation now | Rejected | Requires external verification/guardian state and live chain conditions; safer as a later human-approved mission once readiness and policy boundaries exist. |
| Store contract allowlist as env/config JSON for this mission | Selected | Keeps mission scoped; runtime policy mutation UI/store is mission 5. |
| Store contract allowlist in SQLite/Postgres now | Rejected for mission 4 | Adds admin policy persistence and migration scope that belongs to mission 5. |

## Architecture Decisions

1. **CA public profile only**: Mission 4 may create/register CA wallet public metadata when explicitly enabled, but must not expose recover/guardian mutation as agent tools.
2. **Structured allowlist**: Contract allowlist entries must include chainId, contract address, method, method type, params schema/rules, risk level and optional approve cap. Plain string allowlist is insufficient.
3. **View/write split**: Contract view is read-only and never creates tx intent or approval. Contract write always creates `CONTRACT_WRITE` intent and approval.
4. **Send immutability**: `sendAelfContractWrite` body contains only `prepareId`; payloadHash is verified from stored intent.
5. **Provider isolation**: CA and contract execution details stay behind narrow provider interfaces. Direct imports from external packages are acceptable only in adapters or operator bridge code.
6. **Manual live evidence**: Real CA recover, guardian mutation and live contract write evidence must be sanitized and operator-gated.

## Open Questions / Follow-Up

- Exact Portkey CA live registration/recover UX depends on operator environment and may require future live evidence.
- Runtime mutation of allowlists, address book, daily spend limits and audit UI remains mission 5.
- External signer daemon, hardware wallet/MPC and broader cross-chain/DEX actions remain mission 6.

