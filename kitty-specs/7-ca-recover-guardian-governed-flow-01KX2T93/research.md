# Research: 7.CA Recover and Guardian Governed Flow

**Date**: 2026-07-09  
**Mission**: `7-ca-recover-guardian-governed-flow-01KX2T93`  
**Scope**: Portkey CA recover / guardian mutation support inside local NyxID aelf Wallet Gateway.

## Decision Summary

Mission 7 should implement CA recover and guardian mutation as Gateway-curated prepare/approval/send operations, not as direct exposure of external CA tools. The current Gateway already has a proven safety pattern for transfer and contract-write operations: default-off policy, immutable prepare payload, approval event, local approval UI, send body restricted to `prepareId`, provider seam, tx/audit result. CA recover and guardian mutation should reuse that pattern.

## Sources Reviewed

| Source | Type | Finding | Impact |
| --- | --- | --- | --- |
| `AElfProject/aelf-skills` README and routing matrix | Official GitHub repository | aelf skill routing separates wallet/chain/NFT/contract/CA capabilities and routes CA register/recover/guardian work to Portkey CA tooling. | Confirms CA work is a specialized capability and should not be treated as ordinary contract write. |
| `Portkey-Wallet/ca-agent-skills` README | Official GitHub repository | The CA skill advertises wallet creation/import/login, guardian management, recovery, transfer and contract call/send capabilities, and requires local wallet directory/password style configuration. | Confirms raw CA tool surface is too powerful for direct NyxID exposure. |
| `AElfProject/aelf-command` README | Official GitHub repository | CLI supports wallet creation, private key output, mnemonic handling, encrypted key store and command-driven chain operations. | Confirms command-line tooling is operator/dev tooling, not an agent-facing Gateway API. |
| Existing Gateway code | Local source | Transfer and contract write flows already implement prepare/approval/send, payload hash, approval page, audit and send-only schema. | Prefer reuse over inventing a parallel CA transaction framework. |
| Original plan document | Local source | MVP forbids backup/export, arbitrary send and default CA recover; V1 asks for CA registration/recover and guardian flow; high-risk operations require human local approval. | Mission 7 can graduate recover/guardian from deferred to governed provider seam, while live proof remains operator-gated. |

## Findings

### Raw CA tools are too broad for NyxID agent exposure

Portkey CA tooling is designed for a powerful local operator/developer environment. It includes recovery, guardian mutation, contract call/send and wallet lifecycle actions. Those capabilities overlap with operations the original Gateway plan explicitly forbids by default: raw signer payloads, wallet import/export/backup, arbitrary contract send, CA recover and guardian mutation without a governed flow.

Decision: Do not expose raw CA operation IDs such as `portkeyCaRecover`, `recoverPortkeyCaWallet`, `mutatePortkeyGuardian`, `portkeyCaForwardCall`, `backupAelfWallet`, `importAelfWallet` or `exportAelfPrivateKey`.

### Existing Gateway prepare/send architecture is the right safety primitive

`TransferService` and `ContractWriteService` already use owner validation, payload hashing, idempotency, approval events, approval expiry, terminal-state checks, provider seam execution and public tx results. Reusing this architecture keeps the implementation understandable and testable.

Decision: Add a `CaOperationService` that follows the same lifecycle:

1. Validate identity, wallet ownership, CA metadata and policy gate.
2. Reject secret-bearing inputs before persistence.
3. Build canonical public payload and `payloadHash`.
4. Persist intent with CRITICAL risk and approval event.
5. Render approval through existing local approval page.
6. Send only after approval, with `{ prepareId }` as the complete body.
7. Normalize provider result and mark terminal state.

### Persistence should favor existing intent model if possible

The existing `tx_intents` table already stores operation, chain, wallet, from/to, symbol, amount, memo, payload hash, approval, status, txId and errors. CA recover/guardian can map public summary data into `toAddress`, `symbol` and `memo`, but overloading these fields can reduce clarity. A separate CA operation intent table would be semantically cleaner but adds SQLite/Postgres migration parity and more repository surface.

Decision: During implementation, first evaluate whether extending `tx_intents.operation` with `CA_RECOVER` and `CA_GUARDIAN_MUTATION` can preserve clear public summaries and approval UI. If the mapping becomes ambiguous, add a narrow `ca_operation_intents` table. Either choice must keep provider raw payload out of storage.

### Secret filtering must cover both inputs and provider outputs

Existing `containsSecretMaterial` and redaction tests already catch private keys, mnemonic, raw keystore, manager key, guardian secret and password-like material. CA recover/guardian adds new sensitive field names: verification code, guardian recovery code, manager private material and provider authorization values.

Decision: Add CA-specific input validation and extend tests/scan patterns if needed. Provider output must be normalized before returning or persisting; if it contains secret material, treat it as a provider invalid response.

### Live CA mutation evidence remains outside automated CI

Real CA recover/guardian mutation requires operator-owned wallets, guardian setup, provider credentials and careful chain/funds selection. CI must not create or mutate real wallets.

Decision: Automated completion can claim "governed provider seam complete" only. Real hosted/mainnet recover or guardian mutation remains a manual checklist item with sanitized evidence.

## Assumptions

- Existing wallet profile CA metadata (`caHash`, `caAddress`, chain addresses) is enough to identify CA wallet public state for prepare validation.
- A provider seam can eventually wrap maintained Portkey CA tooling, but the Gateway should not depend on that package at route/service level.
- Existing local approval UI can be extended to render a third summary type without introducing a frontend build.
- Existing audit metadata is sufficient for dashboard rows; CA-specific public summary can be represented through operation/risk/status/payload hash.

## Open Questions Resolved For Plan

| Question | Resolution |
| --- | --- |
| Should raw Portkey CA skill be installed and exposed through NyxID? | No. Use a Gateway provider seam only. |
| Should send endpoints accept recover/guardian parameters again? | No. Send accepts `prepareId` only. |
| Should CA operations be enabled by `PORTKEY_CA_ENABLED` alone? | No. Add narrower `PORTKEY_CA_RECOVERY_ENABLED` and `PORTKEY_CA_GUARDIAN_MUTATION_ENABLED`. |
| Should live provider success be required for CI? | No. Mock provider in CI; operator-gated live evidence stays manual. |

## Implementation Guidance

- Prefer extending `PortkeyCaAdapter` rather than adding a second CA adapter.
- Add a dedicated `src/domain/ca-operation.ts` for action enums, canonical payload hash and secret/public-field validation.
- Keep schemas strict with `additionalProperties: false`.
- Catalog verifier must validate prepareId-only send schemas for CA send operations just like transfer/contract write.
- Approval page should render CA summaries by type guard and never show raw provider JSON.
