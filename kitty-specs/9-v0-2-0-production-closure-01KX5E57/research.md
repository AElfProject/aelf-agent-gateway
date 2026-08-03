# Research: 0.2.0 Production Closure

## R-01 Exactly-once Blockchain Dispatch

**Decision**: Use a database dispatch claim plus a worker-owned encrypted signed-transaction journal. Split transaction execution into `prepareDispatch` and `submitDispatch`.

**Rationale**: The current check-then-sign-then-update flow calls the signer twice under concurrency. A DB claim closes concurrent/multi-instance races. Persisting deterministic txId and signed bytes before network submit closes the crash window. Re-submitting identical aelf signed bytes retains the same transaction ID and does not create a second business intent.

**Alternatives considered**:

- In-memory mutex: rejected because it does not protect multiple processes or restarts.
- `APPROVED -> SENT` before provider call: rejected because it can permanently mark an unsent transaction as sent.
- Provider call followed by DB update: rejected because it is the demonstrated failure pattern.
- Blind retry after timeout: rejected because a new ref block/signature can produce a second transaction.

## R-02 Dispatch State Placement

**Decision**: Keep existing public `tx_intents.status` values for compatibility and store in-flight execution in additive `tx_dispatches` rows.

**Rationale**: A separate state model exposes the true external-side-effect lifecycle without forcing existing clients or old binaries to parse new intent statuses. New code checks dispatch before approved intent and returns 202 while in progress.

**Alternatives considered**:

- Add `BROADCASTING` directly to intent status: simpler, but expands every public enum and weakens rollback compatibility.
- Database advisory lock only: lock vanishes on connection/process loss and does not retain signed result.

## R-03 Provider Runtime Boundary

**Decision**: Add a long-running Bun worker in this repository, supervised by the Gateway or process manager, with typed newline-delimited JSON RPC over an owner-only Unix socket.

**Rationale**: Official Portkey packages are Bun-first and expose wallet/CA primitives, while the Gateway is Node/Fastify. A long-running worker keeps signer secrets, CA unlocked state and raw transactions outside HTTP memory and supports durable idempotency. It also removes the undeclared `portkey-eoa-gateway-bridge` dependency.

**Alternatives considered**:

- Direct SDK import in Gateway: rejected because it shares secrets and crash domain with HTTP/API code.
- Per-request child process: rejected because it cannot safely coordinate concurrent journal state and repeatedly unlocks keystores.
- Remote signer service: deferred because mTLS/service operations are unnecessary for the local/private pilot.

## R-04 Worker Journal Security

**Decision**: Store signed bytes encrypted with AES-256-GCM using a key obtained through `PORTKEY_WORKER_JOURNAL_KEY_SOURCE=env:<name>`; persist nonce/tag/ciphertext, txId and payload hash; set directory 0700 and files/socket 0600.

**Rationale**: Raw signed transactions must not enter Gateway DB but must survive restart to prevent re-signing. Authenticated encryption detects corruption and limits exposure at rest. The key value is never accepted in config text or returned by readiness.

**Alternatives considered**:

- Plain SQLite journal: rejected by secret boundary.
- Gateway DB ciphertext: rejected because Gateway should not own signer material or journal key.
- Memory-only journal: rejected because restart recovery is a release requirement.

## R-05 Official Provider Mapping

**Decision**: Pin the official catalog versions and translate their SDK models through Gateway adapters:

- EOA: `@portkey/eoa-agent-skills@1.2.6`
- CA: `@portkey/ca-agent-skills@2.3.0`
- Node: `@blockchain-forever/aelf-node-skill@0.1.3`
- Explorer: `@aelfscan/agent-skills@0.2.2`

**Rationale**: These packages cover wallet/assets/transfers/contracts, CA registration/recovery/guardian/manager forward, node operations and explorer domains. Pinning plus anti-corruption adapters prevents upstream response models from leaking into stable Gateway DTOs.

**Alternatives considered**:

- Custom HTTP contracts against website endpoints: rejected because they are not the maintained official SDK surface.
- Expose upstream MCP tools directly: rejected because it bypasses Gateway approval, allowlist, audit and redaction.

## R-06 AELF/tDVV Node Routing

**Decision**: Configure `AELF_NODE_AELF_RPC_URL` and `AELF_NODE_TDVV_RPC_URL`, select by validated chainId, and deprecate `AELF_NODE_BASE_URL` for one version. Production rejects legacy single-URL dual-chain operation unless explicitly declared as a multi-chain proxy.

**Rationale**: Official public nodes are separate endpoints. Adding `chainId` as a query parameter to a normal node does not switch chains and can query or submit against the wrong network.

**Alternatives considered**:

- One URL with query routing: retained only for explicitly configured custom proxies.
- Hardcode official URLs: rejected by configuration/no-hardcoding policy.

## R-07 Wallet Provisioning Consistency

**Decision**: Create an idempotent `wallet_provisions` record before provider side effects. Worker provision commands are keyed by provision ID. A successful provider result and wallet profile creation finalize in one DB transaction.

**Rationale**: Provider-first wallet creation can leave orphan keystores when DB persistence fails. Durable provisioning supplies a recovery handle and supports 202 polling.

**Alternatives considered**:

- Delete orphan keystore on DB failure: rejected because cleanup can fail and may delete a wallet after ambiguous persistence.
- Require all creates to finish synchronously: rejected because CA registration is inherently multi-step.

## R-08 CA Authorization Sessions

**Decision**: Model CA proof collection as a short-lived owner/purpose/target/payload-hash-bound session. Gateway stores masked status and opaque worker reference; worker stores encrypted provider proof material. A session is single-consume.

**Rationale**: CA registration and writes need verifier/guardian proofs, but send must remain prepareId-only. Binding the proof to the prepared payload prevents agent substitution at send time.

**Alternatives considered**:

- Include proof/code in send request: rejected because it widens mutable send input.
- Local-only operator onboarding: safer, but product owner selected agent-driven registration.
- Reusable proof cache: rejected because replay would expand account-control risk.

## R-09 Verification-Code Exception

**Decision**: Permit the code only in the `writeOnly` proof-submission request, with no OpenAPI example, body logging, audit value, DB persistence or response echo. Require NyxID service configuration to disable/redact request-body retention for this field.

**Rationale**: This is the narrowest implementation of the approved agent-driven flow. Codes are single-use and short-lived; guardian proof material remains in the isolated worker.

**Alternatives considered**:

- Code in prompt/docs/examples: forbidden.
- Code in Gateway DB for retry: forbidden.
- Local secure UI: documented as the safer future option but not the selected 0.2 behavior.

## R-10 NyxID Identity Verification

**Decision**: Verify RS256 identity and delegation JWTs with `jose`, configured JWKS URL, issuer, audience and required scope. Use verified `sub` for owner; use a configured subject allowlist for admin. Ignore role/scope headers for authorization.

**Rationale**: NyxID documents short-lived signed identity assertions and public JWKS discovery. Header-only identity is forgeable by anyone who can reach Gateway and knows its bearer token.

**Alternatives considered**:

- Trusted proxy headers in production: rejected; retained only for loopback development.
- Call NyxID userinfo for every request: rejected due latency/availability coupling.
- Self-issued Gateway identity tokens: rejected because NyxID is the identity authority.

## R-11 Provider Failure Isolation

**Decision**: Apply configurable timeout and per-capability circuit breaker in provider adapters. Read failures degrade only the affected capability. Write dispatch failures retain recoverable state and never trigger a new signature.

**Rationale**: Third-party outages must not stall unrelated routes or lose exact-once state. Readiness must report each dependency independently.

**Alternatives considered**:

- Global provider health flag: rejected because it hides partial readiness.
- Automatic failover to arbitrary endpoints: rejected because endpoint trust and chain correctness must be explicit.

## R-12 Testing and Release Evidence

**Decision**: Add deterministic failpoint tests, non-skippable Postgres CI, official-provider contract tests, V8 thresholds, exact catalog mutation tests and separate manual live evidence.

**Rationale**: Existing 216-test suite is strong on schemas and sequential behavior but missed the concurrency race and relies on fake providers. Automated evidence and live external evidence answer different questions and must remain separately visible.

**Alternatives considered**:

- Mocks only: rejected because runtime/provider composition can still be broken.
- Live tests in every PR: rejected because wallet funds, OTPs and hosted credentials are nondeterministic and secret-bearing.
- Treat skipped Postgres as pass: rejected for a production storage claim.
