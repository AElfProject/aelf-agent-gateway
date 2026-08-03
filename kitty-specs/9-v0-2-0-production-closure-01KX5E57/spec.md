# Feature Specification: 9.v0.2.0 Production Closure and Security Hardening

**Mission ID**: `01KX5E5700XAN7XHTNVJCR8H8P`  
**Mission Type**: software-dev  
**Status**: Confirmed - ready for planning  
**Created**: 2026-07-10  
**Source**: Approved 0.2.0 production-closure plan and `docs/project-review-2026-07-10.md`  
**Target Branch**: `codex/9-v0-2-0-production-closure`

## Intent Summary

当前 Gateway 已具备较完整的本地控制面、OpenAPI、审批、审计与 provider seam，但审查实证表明同一 `prepareId` 并发 send 会触发两次 signer 调用，真实 EOA bridge 不在仓库内，CA/portfolio/contract provider 未装配，AELF 与 tDVV 共用单一 node URL，身份仍依赖可伪造 headers。该状态只能作为 local contract/security prototype，不能承载真实资金。

本 mission 交付 0.2.0 production pilot：NyxID user/agent 可以使用 Gateway-curated wallet、balance、portfolio、Explorer、transfer、contract 和 CA 能力；所有链上写操作继续遵循 `prepare -> human approval -> send(prepareId only)`；Gateway 与本地 signer worker 使用 durable dispatch protocol，保证并发、超时和进程重启不会产生第二份 signed transaction 或第二笔业务副作用。生产身份必须通过 NyxID JWT/JWKS 验证，第三方 endpoint、feature flag 和 secret source 必须配置化。

Primary actor 是已通过 NyxID 认证的钱包 owner；trigger 是 agent 调用一个 curated OpenAPI/MCP operation；desired outcome 是在不暴露 signing/recovery secrets 的前提下完成可审计的钱包读写；关键 invariant 是一个 immutable `prepareId` 最多对应一个确定性 txId 和一份 signed bytes。

## Users and Jobs To Be Done

| Actor | Job To Be Done | Success Outcome |
| --- | --- | --- |
| NyxID wallet owner | 让 agent 查询和操作 EOA/CA wallet，但保留最终写入控制权 | 所有写入先看到 immutable summary 并人工 approve；send 不接受可变业务字段 |
| NyxID agent | 使用 typed Gateway tools 完成 wallet、Explorer、transfer、contract、CA auth/guardian/recover 工作流 | Catalog 精确、错误可恢复、不会看到 private key、keystore 或 raw signed tx |
| Operator/Admin | 配置 provider、链节点、身份与风险策略，发现并恢复在途 dispatch | Readiness 按 capability 报告；write kill switch 可立即停止新写入 |
| Security/Reviewer | 证明身份、幂等、secret 和 catalog 边界在并发及崩溃下成立 | Contract/security/failpoint/Postgres tests 和 live evidence 全部通过 |

## Primary Scenarios

### Exactly-once governed write

1. Agent 创建 transfer、contract write、CA recover 或 guardian mutation intent，Gateway 在单一 DB transaction 中写入 intent 与 approval。
2. Owner 审批后，Gateway 在单一 DB transaction 中同时终结 approval 并推进 intent。
3. 第一个 send 原子创建 dispatch claim；并发 send 只能得到 existing result 或 `SEND_IN_PROGRESS`，不能调用 signer。
4. Worker 先生成 signed bytes 和 deterministic txId，将 signed bytes 加密落盘并 fsync，再允许 submit。
5. Gateway 或 worker 在任意 failpoint 重启后，只能查询或重新提交同一 signed bytes；不得重新签名。
6. Node 接受后，Gateway 持久化 public txId/status；poller 继续完成 mined/failed reconciliation。

### Wallet provisioning

1. `POST /wallets` 要求 owner-scoped `idempotencyKey`，先创建 provisioning record，再调用 worker。
2. EOA worker 创建 encrypted local wallet；Gateway 只收到 public address metadata 和 opaque storage reference。
3. CA provisioning 返回 `AUTH_REQUIRED`，agent 使用 curated CA auth session operations 完成 challenge/proof flow。
4. CA registration/recovery 完成后，worker 保存 encrypted manager keystore，Gateway 原子创建 active public wallet profile。
5. Provider 或 DB 中途失败时，相同 idempotency key 恢复同一 provisioning，不创建 orphan wallet/keystore。

### CA authorization and wallet-type routing

1. CA wallet write intent 创建后，agent 为该 `prepareId` 启动 owner-bound、purpose-bound、TTL-bound auth session。
2. Agent 请求 guardian challenge 并提交 single-use verification proof；verification code 只允许作为 `writeOnly` request value 短暂传输。
3. Gateway DB 只保存 masked metadata、opaque provider reference 和计数；worker encrypted journal 保存必要 proof material。
4. CA send 只有在 approval 与 auth session 都 READY 时执行；transfer 和 contract write 必须按 wallet type 走 CA manager-forward signer。
5. Session 过期、target/payload hash 不匹配或 proof 重放时失败关闭。

### Verified NyxID identity

1. Production request 同时通过 Gateway bearer、NyxID identity JWT 和 configured delegation scope 验证。
2. `sub` 成为唯一 owner identity source；unverified `X-NyxID-*` headers 不能覆盖 token claims。
3. Admin route 额外要求 verified `sub` 位于 configured admin allowlist；roles/scopes headers 不参与授权。
4. `trusted_headers` 只允许 non-production loopback development；production 配置该模式时启动失败。

### Complete provider routing

1. AELF 和 tDVV 使用独立 RPC URL；chainId 选择确定的 adapter，不能向同一普通 node 添加 chain query 参数模拟双链。
2. AelfScan、portfolio/token、contract view、fee/readiness 使用 concrete adapter，并在 provider 下线时返回 traceable retriable error。
3. Enabled capability 的 readiness 不得在 provider missing 时显示 ready。

## Domain Language

| Term | Canonical Meaning | Avoid / Notes |
| --- | --- | --- |
| Wallet provision | Idempotent workflow that creates and persists one EOA/CA public profile | Not the wallet secret itself |
| Dispatch claim | Durable exclusive right for one `prepareId` to prepare/submit a transaction | Not an in-memory mutex |
| Signed dispatch | Worker-journal record containing encrypted signed bytes and deterministic txId | Never returned to Gateway or agent |
| Submit | Broadcast the already-signed bytes associated with a dispatch | Never means sign again |
| CA auth session | Short-lived owner/purpose/target-bound proof collection workflow | Not a reusable guardian credential |
| Identity assertion | RS256 NyxID JWT verified through configured JWKS, issuer and audience | Headers are metadata only |
| Capability readiness | Per-provider proof that configuration and health prerequisites are available | Not a blanket process health flag |
| Exact catalog | Explicit allowlist of every agent-facing operationId | Unknown IDs fail closed |

## Functional Requirements

| ID | Requirement | Status | Acceptance Criteria |
| --- | --- | --- | --- |
| FR-001 | Package version and release docs must identify the delivery as 0.2.0. | Confirmed | `package.json`, README and release evidence agree on `0.2.0`. |
| FR-002 | Existing 33 operationIds must remain available with their existing paths and successful response semantics unless this spec explicitly extends them. | Confirmed | OpenAPI compatibility test compares the 0.1 baseline and permits only approved additions. |
| FR-003 | The catalog must add `getAelfWalletProvisioning` and four curated CA auth operations, for an exact total of 38 operationIds. | Confirmed | Exact allowlist test fails on missing, duplicate, forbidden or unknown IDs. |
| FR-004 | `POST /wallets` must require an owner-scoped idempotency key and create at most one provider wallet/profile for one key and payload. | Confirmed | Concurrent/restart tests prove one provider create and one active profile. |
| FR-005 | Wallet provisioning must expose bounded public states and a polling operation without exposing storageRef or provider secrets. | Confirmed | 201 returns active wallet; 202 returns provisioning reference; polling is owner-isolated. |
| FR-006 | Intent creation and approval creation/attachment must be one atomic repository operation for transfer, contract write and CA writes. | Confirmed | Injected failure at every step leaves either both records or neither. |
| FR-007 | Approval decision and intent transition must be one atomic repository operation. | Confirmed | No state can expose approval APPROVED while intent remains PENDING_APPROVAL after failure. |
| FR-008 | All four send flows must acquire a durable exclusive dispatch claim before invoking any signer. | Confirmed | 100 concurrent sends invoke transaction preparation exactly once. |
| FR-009 | Worker must persist encrypted signed bytes and deterministic txId before network submission. | Confirmed | Failpoint after signing and before submit resumes with same txId and signed digest. |
| FR-010 | Retry/recovery must never create a second signed transaction for an existing dispatch. | Confirmed | Worker rejects payload hash mismatch and only resubmits journaled bytes. |
| FR-011 | Send requests must remain `prepareId`-only and may return 202 `SEND_IN_PROGRESS` while an existing dispatch is unresolved. | Confirmed | Additional fields fail schema validation; concurrent request receives no mutable send surface. |
| FR-012 | Runtime must include a repository-owned long-running local provider worker with a narrow typed RPC contract. | Confirmed | Production startup can launch/connect to the worker without an external untracked bridge executable. |
| FR-013 | EOA create/balance/fee/transfer/contract-write must use the pinned official Portkey EOA package behind the worker boundary. | Confirmed | Provider contract tests and configured runtime smoke tests pass. |
| FR-014 | CA registration/recovery/guardian/transfer/contract-write must use the pinned official Portkey CA package and wallet-type routing. | Confirmed | CA profile performs each applicable tDVV flow without invoking EOA signer. |
| FR-015 | CA auth session must support start, challenge, proof submission and status with owner, target, purpose and expiry binding. | Confirmed | Cross-owner, cross-purpose, expired and replayed proof requests fail closed. |
| FR-016 | Verification codes and guardian proofs must not be echoed or persisted in Gateway DB, response, logs or audit. | Confirmed | Security tests scan each boundary and worker only returns masked/opaque status. |
| FR-017 | Portfolio/token and contract view routes must have concrete runtime providers. | Confirmed | Default configured server no longer returns provider-seam 503 for healthy official providers. |
| FR-018 | AELF and tDVV node routing must use independent configured RPC URLs. | Confirmed | Adapter contract test verifies each chain hits only its configured node. |
| FR-019 | Explorer routes must use the pinned official AelfScan SDK through a response-normalizing adapter. | Confirmed | Existing public response schemas pass provider contract and live read smoke tests. |
| FR-020 | Production auth must verify NyxID JWT signature, issuer, audience, expiry and configured delegation scope. | Confirmed | Invalid token matrix returns 401/403 before service/provider calls. |
| FR-021 | Admin authorization must use a configured allowlist of verified NyxID subject IDs. | Confirmed | Spoofed role/scope headers cannot grant admin access. |
| FR-022 | Production runtime must provide an emergency write-disable mode. | Confirmed | All prepare/send/provisioning/challenge mutations fail closed while reads and readiness remain available. |
| FR-023 | Operator readiness must report storage, worker, node-by-chain, AelfScan, EOA, CA, auth and dispatch recovery status separately. | Confirmed | Missing dependency names the failed capability and cannot produce blanket ready. |
| FR-024 | README, operator guide, security review, completion audit and generated API list must describe shipped 0.2.0 behavior and remaining live gates. | Confirmed | Documentation drift check and catalog generator pass. |

## Non-Functional Requirements

| ID | Requirement | Status | Measurement |
| --- | --- | --- | --- |
| NFR-001 | Duplicate on-chain business effects for one prepareId must be zero. | Confirmed | Concurrency, two-instance Postgres and failpoint suites produce one txId/signed digest/provider submit. |
| NFR-002 | Secret exposure count must remain zero at Gateway-owned persistence and output boundaries. | Confirmed | Secret scanner plus API/DB/log/audit/OpenAPI/HTML tests report 0 findings. |
| NFR-003 | All public errors must include or correlate to a Trace ID without returning provider internals. | Confirmed | Error integration tests assert trace correlation and sanitized messages. |
| NFR-004 | Provider calls must have configurable timeout and bounded circuit-breaker behavior. | Confirmed | Tests open/half-open/close the circuit without blocking unrelated reads. |
| NFR-005 | Repository operations must remain O(1) or O(log n) for idempotency, dispatch and owner lookup. | Confirmed | Unique/index definitions exist; no unbounded application scan is introduced. |
| NFR-006 | Coverage must be at least 85% lines/functions/statements and 80% branches globally. | Confirmed | CI coverage gate fails below thresholds. |
| NFR-007 | Dispatch, auth and redaction modules must reach at least 95% lines and 90% branches. | Confirmed | Per-module coverage thresholds are enforced. |
| NFR-008 | Live Postgres repository and multi-instance dispatch tests must run in CI without an optional skip. | Confirmed | CI provisions Postgres service and test reports no skip. |
| NFR-009 | Enabled read capabilities must degrade independently when one third-party service is unavailable. | Confirmed | Failure tests show unrelated routes remain healthy and readiness identifies the failed provider. |
| NFR-010 | Worker socket and data files must be owner-only. | Confirmed | Runtime creates directories as 0700 and socket/journal files as 0600; startup rejects broader permissions in production. |
| NFR-011 | Unknown or forbidden operationIds must never reach NyxID catalog output. | Confirmed | Catalog mutation test injects an unknown ID and must fail. |
| NFR-012 | Automated release gates must include build, type/lint, full/contract/security/provider, exact catalog, coverage, Postgres, audit and load smoke. | Confirmed | CI definition and local aggregate command run the complete matrix. |

## Constraints

| ID | Constraint | Status | Rationale |
| --- | --- | --- | --- |
| C-001 | Private key, mnemonic, wallet password, raw keystore, raw signed transaction, provider token and signer internals must never enter agent-facing output, Gateway DB, logs, audit, docs or tests. | Confirmed | Preserves the local signing boundary. |
| C-002 | Verification code may transit only the approved `writeOnly` proof request and worker memory; it must be single-use, short-lived, redacted before logging/audit and excluded from request-body retention. | Confirmed exception | Product owner selected agent-driven CA registration; this narrows but intentionally changes the earlier no-agent-input boundary. |
| C-003 | No raw Portkey, aelf command, generic signer or provider MCP tools may be exposed through Gateway OpenAPI. | Confirmed | Gateway remains the policy anti-corruption layer. |
| C-004 | Every chain write must retain prepare, human approval and prepareId-only send. | Confirmed | Core wallet safety invariant. |
| C-005 | Provider endpoints, feature availability and secrets must be environment/config driven. | Confirmed | No third-party hardcoding or secret literals. |
| C-006 | Database migration must be expand-only for the 0.2.0 rollout; do not physically remove legacy tables/columns. | Confirmed | Supports controlled rollback after dispatch drain. |
| C-007 | Mainnet CA and contract write are not required for pilot acceptance; tDVV must exercise the complete write matrix. | Confirmed | Limits irreversible production risk while proving functionality. |
| C-008 | Wallet backup/import/export/delete, arbitrary raw contract send, eBridge, DEX, DAO, hardware wallet, MPC and mobile approval remain out of scope. | Confirmed | Prevents uncontrolled expansion. |
| C-009 | Do not push or create a remote PR until a remote and destination branch are explicitly confirmed. | Confirmed | Repository currently has no configured remote. |

## Public Interface Additions

| Method | Path | operationId | Purpose |
| --- | --- | --- | --- |
| GET | `/wallet-provisions/{provisioningId}` | `getAelfWalletProvisioning` | Poll owner-scoped EOA/CA provisioning |
| POST | `/ca/auth/sessions` | `startAelfCaAuthorization` | Start a target-bound CA authorization session |
| POST | `/ca/auth/sessions/{sessionId}/challenges` | `sendAelfCaChallenge` | Request a bounded guardian challenge |
| POST | `/ca/auth/sessions/{sessionId}/proofs` | `submitAelfCaGuardianProof` | Submit single-use writeOnly proof input |
| GET | `/ca/auth/sessions/{sessionId}` | `getAelfCaAuthorizationStatus` | Read masked proof/session readiness |

## Dependencies

| Dependency | Pinned Version | Role |
| --- | --- | --- |
| `@portkey/eoa-agent-skills` | `1.2.6` | EOA wallet, asset, transfer and contract primitives |
| `@portkey/ca-agent-skills` | `2.3.0` | CA auth, wallet, guardian, transfer and manager-forward primitives |
| `@blockchain-forever/aelf-node-skill` | `0.1.3` | Chain/node and contract read integration |
| `@aelfscan/agent-skills` | `0.2.2` | Explorer read integration |
| NyxID OIDC/JWKS | Hosted or self-hosted | Verified identity/delegation assertions |
| SQLite/Postgres | Existing backends | Atomic provisions, sessions, approvals and dispatches |
| Bun | `>=1.1` | Isolated provider worker runtime/build |

## Risks and Mitigations

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Crash after node accepts transaction but before Gateway finalizes | Critical duplicate risk | Persist encrypted signed bytes and txId before submit; only resubmit identical bytes |
| CA high-level SDK combines signing and submission | Critical duplicate risk | Worker uses low-level aelf signed transaction/build/send primitives behind pinned compatibility tests |
| Verification code appears in agent/NyxID retention | High account-control risk | writeOnly schema, no examples/body logging, single-use TTL, NyxID retention/redaction checklist and explicit security test |
| Two Gateway processes race on Postgres | Critical duplicate risk | Database unique claim and conditional transaction, not process mutex |
| SDK response or API changes | High availability risk | Exact versions, anti-corruption adapters, provider contract tests and readiness |
| Rollback while dispatch is in flight | Critical state risk | Emergency write-disable, drain/reconcile all dispatch rows, then rollback binary |
| External live accounts unavailable | Medium evidence risk | Code/automated gates complete independently; live release evidence remains visibly blocked, never fabricated |

## Success Criteria

| ID | Outcome | Status | Measurement |
| --- | --- | --- | --- |
| SC-001 | One prepareId cannot cause two signer preparations or business effects. | Confirmed | 100-way concurrency and crash matrix pass on SQLite and Postgres. |
| SC-002 | All original 33 operations and five curated additions are exact, documented and runnable when configured. | Confirmed | 38/38 catalog and provider readiness pass. |
| SC-003 | EOA and CA wallet types route reads and writes to their correct providers. | Confirmed | Black-box EOA/CA workflow tests assert externally observable outcomes. |
| SC-004 | Production identity cannot be forged with headers plus Gateway bearer. | Confirmed | Header spoof matrix cannot cross owner/admin boundaries. |
| SC-005 | AELF/tDVV routing cannot send a request to the wrong configured node. | Confirmed | Chain-specific adapter and live read evidence pass. |
| SC-006 | Secret and recovery material does not leak through Gateway-owned surfaces. | Confirmed | Security gate reports zero findings. |
| SC-007 | tDVV complete flow and AELF controlled EOA flow have sanitized operator evidence. | Operator-gated | Live checklist passes after credentials/assets are supplied. |

## Acceptance Scenarios

1. Two or 100 simultaneous sends for the same approved transfer result in one dispatch preparation and one txId.
2. Gateway restarts after claim, worker signing, txId persistence, node acceptance and before final status; every retry uses the same signed digest.
3. Approval persistence fails at any write boundary; no orphan intent or terminal approval mismatch remains.
4. Concurrent wallet create with one key produces one provider wallet/profile; DB failure resumes the same provision.
5. CA registration progresses through provision, challenge, proof and ACTIVE wallet without returning manager/private material.
6. CA transfer and contract write use CA manager-forward behavior and never invoke EOA signer.
7. Expired, replayed, cross-owner or payload-mismatched CA proof session cannot authorize send.
8. Production request with valid bearer but missing/invalid JWT is rejected before repository/provider access.
9. Verified non-admin subject with forged admin headers cannot read admin audit/readiness data.
10. AELF query reaches only AELF RPC URL and tDVV query reaches only tDVV RPC URL.
11. An injected unknown operationId causes catalog verification failure.
12. Provider outage returns bounded retriable error and leaves unrelated capabilities available.
13. Write-disable blocks every mutation without blocking health, catalog, reads or operator diagnostics.
14. Live Postgres test runs rather than skipping when CI executes the aggregate release gate.
15. README API list is generated/verified against runtime OpenAPI and contains exactly 38 operations.

## Definition of Done

- Spec, research, plan, tasks, implementation, independent review, acceptance and merge artifacts follow Spec Kitty governance.
- Every WP has at least one implementation commit and reviewer approval.
- Package/version docs identify `0.2.0`; exact catalog contains 38 operations.
- Full automated release gate passes with coverage thresholds and no skipped live Postgres contract test.
- Concurrency/failpoint evidence proves one signed dispatch per prepareId.
- Security gate proves zero Gateway-owned secret leaks and verified identity enforcement.
- README, operator guide, security review, completion audit and rollback/live checklists match shipped behavior.
- Live tDVV/AELF evidence is recorded only when external credentials and assets are actually available; otherwise the mission reports the exact operator-gated blocker.
