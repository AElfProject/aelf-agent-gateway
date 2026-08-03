# Feature Specification: 2.Portkey SDK Keystore Hardening

**Mission ID**: `01KX18R7MVWTM4KTK9P2WCBA0J`  
**Mission Type**: software-dev  
**Status**: Draft - ready for planning  
**Created**: 2026-07-09  
**Source Brief**: `/Users/project-owner/Downloads/NyxID+本地aelfWalletGateway方案.md`

## Intent Summary

本 mission 补齐第一轮 MVP 留下的关键生产缺口：把 `aelf-wallet-gateway` 从 mock/provider seam 推进到可接入真实 Portkey EOA 能力的形态，同时强化本地 keystore 和 signer 安全边界。

目标不是扩大 agent 可见工具面，而是让现有 `createAelfWallet`、`getAelfBalance`、`prepareAelfTransfer` 和 `sendAelfTransfer` 能在受控配置下使用真实 EOA provider / signer；Gateway 仍只向 NyxID 和 agent 返回公开钱包元数据、余额、审批摘要和 tx 状态。私钥、mnemonic、wallet password、raw keystore、签名内部参数和真实上游凭据必须始终留在本地运行环境内，不进入 API response、OpenAPI examples、DB、audit、logs 或 prompt。

## Users & Jobs To Be Done

### Primary Actors

| Actor | Job To Be Done | Success Outcome |
| --- | --- | --- |
| 普通用户 | 让 AI 创建真实可用的 aelf EOA 钱包并发起经审批的转账 | 用户能拿到公开地址和交易结果，但 secret 不暴露给 agent |
| 高级用户 | 配置本地钱包目录、环境、链和 keystore 保护策略 | 本地 signer 可用，配置错误时 fail closed |
| Admin | 审查 provider 模式、密钥存储、日志和审计安全 | 能证明没有 secret 泄漏，并能回退到安全 mock/local 模式 |
| AI Agent | 通过 NyxID 调用既有 Gateway 工具 | Agent 仍只能看到公开数据和不可变的 prepareId |

### Primary User Story

作为普通用户，我希望 AI 通过 NyxID 帮我创建真实 aelf EOA 钱包、查询余额并在我审批后发送小额 ELF 转账，同时确信 AI 和 NyxID 都无法看到或导出私钥、助记词、wallet password 或 raw keystore。

### Primary Scenario

1. Operator 配置本地 EOA provider 模式、钱包目录、wallet context 路径和 wallet password 来源。
2. Gateway 启动时验证生产安全配置；缺少必要 signer secret 或目录权限不安全时拒绝启用真实 signer。
3. 用户要求 agent 创建钱包；agent 通过 NyxID 调用现有创建钱包工具。
4. Gateway 调用受控 EOA provider 创建本地加密钱包，仅保存公开 wallet metadata 和非敏感 storage reference。
5. 用户查询余额或准备转账时，Gateway 使用公开地址和受控 provider 查询余额、估算费用和校验策略。
6. 用户审批转账后，agent 只提交 `prepareId`；Gateway 从本地 storage reference 解锁 signer，签名并广播一次。
7. Gateway 返回 txId/status，记录 audit/trace；所有日志、DB 和响应都不包含 secret。

### Main Exception Scenario

如果 provider 未安装、钱包目录不可写、wallet password 未配置、keystore 响应含敏感字段、provider 返回不合法地址、signer 广播失败或外部节点不可用，Gateway 必须 fail closed：不创建可用钱包、不签名、不广播，并返回带 traceId 的明确错误。任何 secret-looking provider 输出必须被拦截为安全错误，而不是被持久化或返回给 agent。

## Domain Language

| Term | Canonical Meaning | Avoid / Notes |
| --- | --- | --- |
| Real EOA provider | Gateway 可配置的真实 Portkey EOA wallet capability boundary | 不代表 agent 直接调用原始 Portkey tools |
| Local keystore | 本地加密钱包文件或 provider 管理的 signer storage | 不得进入 DB、audit、logs、response |
| storageRef | Gateway 保存的非敏感 wallet reference | 只能引用公开 metadata 或本地 path/id，不能包含 raw keystore |
| signer secret | wallet password、private key、mnemonic、raw keystore、delegation token 等 | 只能来自本地 env/config/secret source，不接受 agent 输入 |
| fail closed | 安全前置条件不足时拒绝启用或拒绝操作 | 不得静默降级到不安全行为 |

## Functional Requirements

| ID | Requirement | Status | Acceptance Criteria |
| --- | --- | --- | --- |
| FR-001 | 系统必须提供可配置的 EOA provider 模式，使 operator 能在 mock/local-safe 与真实 EOA provider 之间明确选择。 | Confirmed | 默认开发/测试仍可使用 mock；启用真实模式需要显式配置；模式出现在 health/diagnostic 的非敏感字段中。 |
| FR-002 | 系统必须在启动或首次使用真实 signer 前验证本地 keystore 配置。 | Confirmed | 钱包目录、context 路径、network、password 来源缺失或明显不安全时返回启动/操作错误；不会启用半配置 signer。 |
| FR-003 | 系统必须通过真实 EOA provider 创建钱包，同时只返回公开 wallet metadata。 | Confirmed | `createAelfWallet` 返回 walletId、baseAddress、AELF/tDVV 地址、active、secretExported=false；privateKey、mnemonic、wallet password、raw keystore 均不存在。 |
| FR-004 | 系统必须只把非敏感 `storageRef` 和公开地址写入 Gateway DB。 | Confirmed | DB records 不包含 privateKey、mnemonic、wallet password、raw keystore、Authorization 或 delegation token；安全测试直接扫描持久化内容。 |
| FR-005 | 系统必须支持通过真实 provider 或受控链查询能力查询 ELF 余额。 | Confirmed | 真实模式下余额查询可使用公开地址完成；provider 不可用时返回 `BALANCE_PROVIDER_UNAVAILABLE` 或等价可追踪错误。 |
| FR-006 | 系统必须支持真实 transfer fee estimation 或明确的受控降级策略。 | Confirmed | prepare 阶段返回可解释 fee estimate；fee provider 失败时不生成可发送 intent，或明确标记为不可发送。 |
| FR-007 | 系统必须把真实 signer 接入既有 transfer approval 状态机。 | Confirmed | 未审批、拒绝、过期、payload mismatch、wrong owner 和重复 send 的行为与第一轮一致；只有 approved prepareId 能到达 signer。 |
| FR-008 | 系统必须确保真实 signer 广播具备幂等保护。 | Confirmed | 同一 prepareId 重复 send 返回同一 txId/status，不二次调用 signer/broadcast。 |
| FR-009 | 系统必须拦截 provider 返回中的敏感字段。 | Confirmed | 如果 provider response 含 privateKey、mnemonic、walletPassword、raw keystore、Authorization 或 64-byte secret-looking value，操作失败并写安全审计，不返回敏感内容。 |
| FR-010 | 系统必须提供 operator 文档说明真实 EOA 模式的配置、权限、备份、回退和安全验证。 | Confirmed | 文档覆盖必要 env/config、目录权限建议、禁止 agent 输入 secret、tiny-amount write checklist 和故障排查。 |
| FR-011 | 系统必须更新 completion audit，把真实 EOA signer/keystore gap 从 deferred 改为本 mission 的证据或剩余风险。 | Confirmed | audit 表中引用本 mission 文件、测试和文档；未完成项被继续拆到后续 Kitty mission。 |
| FR-012 | 系统不得扩大 agent-facing tool set。 | Confirmed | OpenAPI operationId 列表不新增 private key export、backup/import/delete、raw contract send、raw approve 或 CA recover。 |

## Non-Functional Requirements

| ID | Requirement | Status | Measurement |
| --- | --- | --- | --- |
| NFR-001 | Secret 暴露数量必须为 0。 | Confirmed | API response、OpenAPI examples、logs、audit、DB、test fixtures 和 docs 的 secret scan 为 0 findings。 |
| NFR-002 | 100% signer calls 必须经过已批准且未过期的 prepareId。 | Confirmed | 测试覆盖未审批、拒绝、过期、payload mismatch、wrong owner、重复 send 和 signer unavailable。 |
| NFR-003 | 真实 provider 集成必须通过窄 adapter 边界隔离。 | Confirmed | 业务服务不直接依赖 provider internals；外部 response 先 sanitize 再进入 domain/repository。 |
| NFR-004 | Provider 和 signer 故障必须优雅失败。 | Confirmed | 外部异常映射到明确错误码、traceId 和 retriable 标记；主进程不崩溃，不静默返回空成功。 |
| NFR-005 | 安全敏感逻辑必须 test-first。 | Confirmed | keystore config validation、secret response blocking、signer gate 和 idempotency 先有失败用例再实现。 |
| NFR-006 | 生产模式必须 fail closed。 | Confirmed | `NODE_ENV=production` 且真实 signer 启用时，缺少 bearer token、password source 或安全配置会阻止启动/操作。 |
| NFR-007 | 开源依赖选择必须可审计。 | Confirmed | planning/research artifact 记录官方 repo/npm 包、版本、维护状态、替代方案和安全取舍。 |

## Constraints

| ID | Constraint | Status | Rationale |
| --- | --- | --- | --- |
| C-001 | Agent 不能提供 private key、mnemonic、wallet password、raw keystore 或 signer path。 | Confirmed | 防止 prompt injection 或用户误操作把 secret 交给 agent。 |
| C-002 | NyxID 不保存 wallet signing credential。 | Confirmed | NyxID 仅负责身份、代理、credential injection 和 MCP wrapping。 |
| C-003 | Gateway DB 只能保存公开 wallet metadata 和非敏感 storage reference。 | Confirmed | 数据库泄漏不应直接导致钱包资产失窃。 |
| C-004 | 真实链上写入验证必须使用 allowlisted tiny amount 或手动 checklist，不在自动测试中消费真实资产。 | Confirmed | 避免 CI 或本地自动化误广播真实转账。 |
| C-005 | 本 mission 不实现 CA register/recover、guardian、contract write allowlist、Postgres、approval UI 或 cross-chain。 | Confirmed | 这些是后续 mission；本轮优先关闭 EOA signer 和 keystore 安全缺口。 |
| C-006 | 技术选择优先长期维护的官方/开源 repo 或 npm package。 | Confirmed | 符合原始目标，降低私钥相关供应链风险。 |

## In Scope

- EOA provider mode/config boundary
- Local keystore configuration validation and fail-closed behavior
- Real create-wallet adapter behavior with strict response sanitization
- Real balance/fee/signer seams where supported by selected provider
- Sign+broadcast integration behind existing approval/idempotency state machine
- Security tests for provider response, persistence, logs and OpenAPI surface
- Operator docs and completion audit updates

## Out of Scope

- CA wallet registration/recover
- Guardian management
- Contract view/write allowlist
- Unlimited approve or raw contract send
- Postgres migration
- Audit web UI or mobile approval
- eBridge/cross-chain, DEX swap, DAO/governance
- Hardware wallet, MPC or signer daemon

## Assumptions

- The first mission's Gateway API and transfer approval model remain the baseline contract.
- Real EOA integration can be feature-flagged so local tests stay deterministic and safe.
- Mainnet write verification, if performed, uses an allowlisted wallet and tiny amount with manual approval.
- If the selected provider cannot support a required behavior directly, the plan must document the gap and use an adapter-level fallback that preserves the security invariants.

## Dependencies

| Dependency | Role | Expected Use |
| --- | --- | --- |
| Portkey EOA capability | Wallet lifecycle, balance, fee and signer boundary | Create encrypted local EOA wallet and sign approved transfers without exposing secrets |
| aelf node capability | Chain reads and tx broadcast/result support | Fee estimation, broadcast result, transaction status where needed |
| Existing Gateway approval/audit services | Security gate and traceability | Ensure real signer cannot bypass prepare/approval/send |
| Local filesystem / secret source | Keystore and wallet password boundary | Store encrypted local wallet material outside DB and agent-visible surfaces |

## Risks

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Provider response includes secret fields | Critical secret leakage | Strict sanitizer, denylist, secret scan, failing security tests |
| Misconfigured wallet directory or password source | Locked wallet, failed signing or unsafe storage | Startup/operation validation, operator docs, fail-closed errors |
| Real signer bypasses approval checks | Unauthorized transfer | Keep signer behind existing `prepareId` state machine and idempotency tests |
| External package API changes or weak maintenance | Build break or security exposure | Research artifact records versions, alternatives and adapter isolation |
| Real chain testing accidentally broadcasts value | Asset loss | Manual tiny-amount checklist only; no live write in CI |

## Success Criteria

| ID | Outcome | Status | Measurement |
| --- | --- | --- | --- |
| SC-001 | Operator can enable real EOA mode with explicit local configuration. | Confirmed | Health/diagnostic shows non-sensitive provider mode; invalid config fails closed. |
| SC-002 | User can create a real EOA wallet through the existing NyxID-facing tool without secret exposure. | Confirmed | Response and DB contain public metadata only; security tests pass with 0 secret findings. |
| SC-003 | Approved transfers can be signed through the real signer boundary without changing the agent-facing send contract. | Confirmed | `sendAelfTransfer({ prepareId })` remains the only write-send input; signer is called once after approval. |
| SC-004 | Provider/signer failures are understandable and auditable. | Confirmed | Failure responses include traceId/error code; audit captures status without secret payloads. |
| SC-005 | Original方案 completion audit advances from mock seam to real EOA signer evidence. | Confirmed | `docs/completion-audit.md` cites this mission's implementation, tests and remaining follow-ups. |

## Acceptance Scenarios

1. **Real EOA mode configuration**: Given operator enables real EOA mode, when required local config is valid, then Gateway starts or accepts operations; when config is missing or unsafe, it fails closed.
2. **Wallet creation sanitization**: Given the provider creates a wallet, when Gateway returns the wallet to agent, then only public metadata is visible and secret fields are blocked.
3. **Persistence safety**: Given a wallet was created in real mode, when DB records and audit events are inspected, then no private key, mnemonic, password or raw keystore appears.
4. **Signer approval gate**: Given a transfer intent is pending, denied, expired or owned by another user, when send is attempted, then signer is not called.
5. **Approved broadcast**: Given a transfer intent is approved and unexpired, when send is called with prepareId, then signer/broadcast runs once and returns txId/status.
6. **Failure mapping**: Given provider or signer is unavailable, when wallet/balance/prepare/send uses it, then Gateway returns a traceable error without leaking internals.
7. **Agent tool surface unchanged**: Given OpenAPI is generated, then forbidden secret/import/export/raw-send operations remain absent.

## Edge Cases

- Provider package unavailable or API incompatible
- Wallet directory absent, read-only, symlinked unexpectedly or permissions too broad
- Password source missing, empty or accidentally passed through request body
- Provider returns malformed address or mismatched AELF/tDVV suffix
- Provider emits privateKey/mnemonic/raw keystore fields in success or error payload
- Fee estimate unavailable during prepare
- Signer throws after signing but before txId is known
- Duplicate send after txId persisted
- Production mode with mock signer accidentally enabled

## Definition of Done

- Spec, plan, tasks, implementation, review, acceptance and mission review artifacts exist under Spec Kitty governance.
- At least one implementation commit exists per WP.
- Relevant unit/integration/contract/security tests pass, including secret scan.
- Operator docs and completion audit are updated.
- Security review explicitly covers local keystore, provider response sanitization, signer gate and persistence/log/audit exposure.
