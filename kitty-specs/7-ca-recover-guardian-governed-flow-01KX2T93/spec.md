# Feature Specification: 7.CA Recover and Guardian Governed Flow

**Mission ID**: `01KX2T932BR9DE6BJ4QZRGV882`  
**Mission Type**: software-dev  
**Status**: Draft - ready for planning  
**Created**: 2026-07-09  
**Source Brief**: `/Users/project-owner/Downloads/NyxID+本地aelfWalletGateway方案.md`
**Previous Evidence**: `docs/completion-audit.md`, `docs/security-review.md`, `kitty-specs/6-local-approval-audit-dashboard-01KX2MXG/mission-review-report.md`  
**External References**: `AElfProject/aelf-skills`, `AElfProject/aelf-command`, `Portkey-Wallet/ca-agent-skills`, `aelfscan.io`

## Intent Summary

本 mission 补齐原始方案 V1 中仍未落地的 Portkey CA recover / guardian governed flow。当前 Gateway 已支持 CA public profile readiness，但 `recoverAelfWallet`、guardian mutation、Portkey CA forward-call 和 raw manager operations 仍被禁止暴露给 NyxID agent。外部 aelf skill 路由也表明 CA register/recover/guardian 属于 Portkey CA skill 范畴，原始 skill 可以触发高风险写操作，因此本地 Gateway 必须继续做安全缓冲层，而不是把原始 tool 直通给 agent。

目标是新增一个 default-off、human-approved、auditable 的 CA 操作流：agent 或 operator 只能提交受限的 prepare 请求，Gateway 生成不可变 payload evidence 和本地 approval，人工通过现有 approval UI 审核后，send 阶段只接受 `prepareId` 并调用配置好的 CA provider seam。所有 manager key、guardian secret、verification code、private key、mnemonic、wallet password、raw keystore、raw signed transaction、provider token 和 raw provider payload 都不得进入 API response、OpenAPI examples、HTML、audit、logs、DB、docs 或 tests。

## Users & Jobs To Be Done

| Actor | Job To Be Done | Success Outcome |
| --- | --- | --- |
| CA wallet owner | 发起或授权 CA recover / guardian 变更，但不让 AI 看到 guardian secret 或 manager key | 能看到可读摘要和 payload hash，人工 approve 后才执行 send |
| Admin/Operator | 配置是否允许 CA recover / guardian mutation，并接入 operator-controlled CA provider | 默认关闭；provider 缺失、禁用或返回 secret 时失败关闭 |
| NyxID agent | 只用 Gateway-curated prepare/send contract，不接触 raw CA tool | OpenAPI 只暴露安全 operationId；send body 只有 `prepareId` |
| Reviewer/Security | 证明 CA 高风险操作没有扩大 signer/secret surface | Catalog verifier、secret scan、approval tests、audit tests 全部通过 |

## Primary Scenarios

### CA recover prepare / approval / send

1. Operator 显式启用 `PORTKEY_CA_RECOVERY_ENABLED=true` 并配置 CA provider seam。
2. 用户或 agent 调用 curated `prepareAelfCaRecover`，提交 CA wallet public identity、目标链、recover method public metadata 和 human-readable reason。
3. Gateway 校验 policy、wallet owner、CA wallet metadata、risk、operation cap 和输入字段，不接受 manager key、guardian secret、verification code、private material 或 raw signed payload。
4. Gateway 持久化 CA operation intent，生成 `prepareId`、`payloadHash`、`approvalId`、`approvalUrl` 和 immutable public summary。
5. 用户在本地 approval page 审核 recover 摘要，approve/deny 后状态进入现有 approval state machine。
6. send 阶段只接受 `{ "prepareId": "..." }`，确认 approval 已通过且未过期后，调用 CA provider seam 的 recover execution。
7. provider 返回 txId 或 public result 后，Gateway 更新 intent/audit；provider error 失败关闭，不泄漏内部 raw payload。

### Guardian mutation prepare / approval / send

1. Operator 显式启用 `PORTKEY_CA_GUARDIAN_MUTATION_ENABLED=true`。
2. 调用 curated `prepareAelfGuardianMutation`，action 限定为 allowlisted `add`、`update`、`remove` 或 equivalent public metadata operation。
3. Gateway 校验 guardian public identifier、action、chain、wallet owner、risk policy 和 payload hash；禁止提交 guardian secret、verification code、private key 或 raw manager operation。
4. approve 后 `sendAelfGuardianMutation` 只使用 `prepareId` 调用 provider seam。
5. audit dashboard 能看到 operation、wallet、chain、risk、approval、txId/status、traceId，但不显示 provider raw request/response。

### Raw CA tool boundary

1. `recoverAelfWallet`、`portkeyCaRecover`、`recoverPortkeyCaWallet`、`mutateAelfGuardian`、`mutatePortkeyGuardian`、`portkeyCaForwardCall` 等 raw operation IDs 继续保持 forbidden。
2. 新增 operationId 必须是 Gateway-curated 名称，并通过 catalog verifier 固定 required/forbidden contract。
3. 新 route 不得允许 arbitrary forward call、raw contract send、backup/import/export/delete 或 unlimited approve。

### Completion audit loop

1. `docs/completion-audit.md` 将 "real CA recover/guardian mutation" 从完全 deferred 更新为 "governed provider seam complete; live provider evidence operator-gated"。
2. `docs/security-review.md` 记录 CA recover / guardian 的 policy、approval、audit、secret redaction 边界。
3. `scripts/audit-original-plan.ts` 增加 Mission 7 evidence 检查。
4. 原始 hosted/mainnet live recover 或 guardian mutation 成功仍只能在 operator 提供 sanitized evidence 后声明。

## Domain Language

| Term | Canonical Meaning | Avoid / Notes |
| --- | --- | --- |
| CA operation intent | Gateway-owned persisted prepare record for recover or guardian mutation | Not a raw Portkey request dump |
| CA recover | Account abstraction recovery action through configured CA provider seam | Not wallet import/export/backup |
| Guardian mutation | Add/update/remove guardian public metadata through configured CA provider seam | Not guardian secret handling |
| CA provider seam | Operator-controlled adapter interface that executes prepared CA operation | Provider internals remain outside Gateway response/logs |
| Public summary | Human-readable operation fields safe for approval UI/audit | No verification code, secret, token, or raw signed tx |
| CA payload hash | Hash of canonical public operation payload used as immutable evidence | Not a signature or raw signed transaction |

## Functional Requirements

| ID | Requirement | Status | Acceptance Criteria |
| --- | --- | --- | --- |
| FR-001 | 系统必须新增 default-off CA recover policy gate。 | Confirmed | Recover prepare/send returns a 403 policy error unless `PORTKEY_CA_RECOVERY_ENABLED=true`; provider missing returns 503. |
| FR-002 | 系统必须新增 default-off guardian mutation policy gate。 | Confirmed | Guardian prepare/send returns a 403 policy error unless `PORTKEY_CA_GUARDIAN_MUTATION_ENABLED=true`; provider missing returns 503. |
| FR-003 | CA recover 必须走 prepare / approval / send。 | Confirmed | Prepare returns `prepareId`, `approvalId`, `approvalUrl`, `payloadHash`, `riskLevel`; send body accepts only `prepareId`. |
| FR-004 | Guardian mutation 必须走 prepare / approval / send。 | Confirmed | Prepare validates action and public guardian identity; send accepts only `prepareId` and requires approved approval event. |
| FR-005 | CA operations 必须持久化并可审计。 | Confirmed | Intent repository records operation type, wallet, chain, risk, status, approvalId, txId, payloadHash and sanitized public summary. |
| FR-006 | Approval UI 必须能渲染 CA operation summary。 | Confirmed | `/approvals/{approvalId}` shows CA recover/guardian public fields, risk, expiry, payloadHash and approve/deny controls without secrets. |
| FR-007 | Catalog 必须只暴露 Gateway-curated CA operation IDs。 | Confirmed | Required IDs include curated prepare/send; forbidden raw CA IDs remain absent; send schemas are `prepareId` only. |
| FR-008 | Provider response 必须进行 secret 检测和 public result normalization。 | Confirmed | Adapter rejects manager keys, guardian secrets, verification codes, private keys, mnemonic, raw keystore, raw signed tx, bearer/token/secret-like values. |
| FR-009 | Existing wallet/transfer/contract write behavior must remain backward compatible. | Confirmed | Existing tests and catalog verification stay green. |
| FR-010 | Docs, security review and original-plan audit must be synchronized. | Confirmed | Operator guide, security review, completion audit, original-plan checker and acceptance matrix cite Mission 7 evidence. |

## Non-Functional Requirements

| ID | Requirement | Status | Measurement |
| --- | --- | --- | --- |
| NFR-001 | Secret exposure count remains 0 across API, HTML, DB, audit, logs, docs and tests. | Confirmed | `pnpm test:security`, redaction tests and secret scanner pass. |
| NFR-002 | CA operation send must be idempotency-safe enough for local/private operation. | Confirmed | Terminal intents cannot be resent; repeated send after txId returns existing public result or fails without provider replay. |
| NFR-003 | High-risk operations are bounded and explicit. | Confirmed | Risk level is `CRITICAL` by default for recover/guardian mutation; approval is mandatory and cannot be bypassed. |
| NFR-004 | No new unbounded scans or long-running provider calls. | Confirmed | Repository queries are indexed/bounded; provider timeout/error maps to retriable service error. |
| NFR-005 | Runtime configuration is environment-driven. | Confirmed | No hardcoded third-party endpoints, secrets, wallet IDs, guardian identifiers, or provider tokens. |

## Constraints

| ID | Constraint | Status | Rationale |
| --- | --- | --- | --- |
| C-001 | Do not expose raw Portkey CA skill/tool directly to NyxID agent. | Confirmed | Raw CA tool can perform sensitive operations outside Gateway policy. |
| C-002 | Do not accept or persist manager keys, guardian secrets, verification codes, wallet password, private key, mnemonic, raw keystore, provider token or raw signed tx. | Confirmed | Preserves wallet and recovery security boundary. |
| C-003 | Do not implement wallet backup/import/export/delete in this mission. | Confirmed | Original MVP excludes backup/export and arbitrary wallet mutation. |
| C-004 | Do not claim live mainnet recovery/guardian mutation success without sanitized operator evidence. | Confirmed | Automated tests use provider seams/mocks only. |
| C-005 | Do not add arbitrary CA forward-call, arbitrary contract send, eBridge, DEX or DAO mutation. | Confirmed | Keep scope to V1 CA recover/guardian governance. |

## In Scope

- Policy config for CA recover and guardian mutation gates
- CA operation domain model and repository-backed persistence
- Portkey CA adapter/provider interface for recover and guardian execution
- Curated routes/schemas for `prepareAelfCaRecover`, `sendAelfCaRecover`, `prepareAelfGuardianMutation`, `sendAelfGuardianMutation`
- Approval event integration and approval page rendering for CA operation summaries
- Audit and metrics integration for prepared/approved/sent/failed CA operations
- Catalog verifier updates proving curated operation IDs and prepareId-only send bodies
- Unit, integration, contract, security and redaction tests
- Operator guide, security review, completion audit and original-plan audit updates

## Out of Scope

- Raw `portkey-ca-agent-skills` exposure to NyxID
- Live hosted/mainnet CA mutation proof without operator-run sanitized evidence
- Wallet backup/import/export/delete or secret recovery storage
- Mobile push approval / public SaaS dashboard
- Arbitrary contract call/send, eBridge/cross-chain, Awaken DEX, DAO/governance
- Hardware wallet, MPC or external signer daemon implementation

## Assumptions

- Existing approval events and local approval page can support a new operation summary shape without introducing a frontend stack.
- CA operation intents can reuse existing repository/storage patterns and audit hooks.
- Provider seam can be tested through mocks and later wired to maintained Portkey CA tooling by operators.
- Existing wallet profiles contain enough public CA metadata (`caHash`, `caAddress`, chain addresses) for recover/guardian prepare validation.

## Dependencies

| Dependency | Role | Expected Use |
| --- | --- | --- |
| `PortkeyCaAdapter` | CA provider boundary | Extend to recover/guardian public operation execution with secret filtering |
| `ApprovalService` | Human approval state machine | Require approved approval before send |
| `AuditService` | Traceable operation evidence | Record prepare/decision/send/failure without raw payload |
| `WalletProfileRepository` | CA wallet ownership and metadata | Validate NyxID owner and CA wallet public identity |
| OpenAPI/catalog verifier | Agent surface safety | Required curated IDs, forbidden raw IDs, prepareId-only send schema |
| Secret scanner/redaction domain | Security gate | Reject secret-bearing inputs/provider outputs and docs/tests leaks |

## Risks

| Risk | Impact | Mitigation |
| --- | --- | --- |
| CA recover or guardian mutation can permanently affect wallet control | Critical | Default-off gates, CRITICAL risk, human approval, prepareId-only send, audit evidence |
| Raw Portkey CA tool leaks into agent catalog | Critical | Catalog forbidden list and verifier test for raw operation IDs |
| Secret-looking data enters public summary or audit | Critical | Input validators, adapter sanitizer, output redaction tests, secret scanner |
| Provider replay after network error | High | Terminal-state checks, txId persistence, provider call only after approved pending intent |
| Insufficient live-provider evidence | Medium | Document operator-gated checklist; do not claim live success in automation |

## Success Criteria

| ID | Outcome | Status | Measurement |
| --- | --- | --- | --- |
| SC-001 | CA recover can be prepared, approved, sent through Gateway-curated flow under explicit policy. | Confirmed | Integration test covers disabled, provider-missing, prepare, approve, send, txId result. |
| SC-002 | Guardian mutation can be prepared, approved, sent through Gateway-curated flow under explicit policy. | Confirmed | Integration test covers allowed actions, invalid action, approve/send, provider result. |
| SC-003 | Raw CA operation IDs remain forbidden. | Confirmed | Contract/catalog test fails if raw recover/guardian/forward-call appears. |
| SC-004 | No secrets leak from inputs, provider response, HTML, audit, logs or docs. | Confirmed | Security tests and secret scan pass with secret-bearing fixtures. |
| SC-005 | Original plan audit recognizes governed CA recover/guardian flow as implemented while live evidence remains operator-gated. | Confirmed | `scripts/audit-original-plan.ts` and docs pass with Mission 7 evidence. |

## Acceptance Scenarios

1. **Recover disabled**: Given default policy, when `prepareAelfCaRecover` is called, then Gateway returns `CA_RECOVERY_DISABLED` and creates no provider call.
2. **Guardian disabled**: Given default policy, when `prepareAelfGuardianMutation` is called, then Gateway returns `CA_GUARDIAN_MUTATION_DISABLED` and creates no provider call.
3. **Recover prepare**: Given CA recover policy enabled and CA wallet metadata exists, when recover prepare is called with public fields, then Gateway stores a CRITICAL intent and returns `prepareId`, `approvalId`, `approvalUrl`, `payloadHash`.
4. **Recover approval/send**: Given recover approval is approved, when send is called with `prepareId`, then provider seam receives a sanitized execution request and Gateway returns public tx result.
5. **Guardian prepare/send**: Given guardian mutation policy enabled, when add/update/remove is prepared and approved, then send executes provider seam and persists public result.
6. **Send schema guard**: Given send body contains fields beyond `prepareId`, when request is validated, then Gateway rejects it and catalog verifier fails if schema widens.
7. **Secret input guard**: Given request contains manager key, guardian secret, verification code, private key, mnemonic or raw signed tx, when prepare is called, then Gateway rejects it and persists no intent.
8. **Secret provider guard**: Given provider response contains secret-bearing material, when send executes, then Gateway rejects response, marks intent failed safely, and leaks no raw value.
9. **Approval UI render**: Given a pending CA operation, when `/approvals/{approvalId}` is opened, then page renders escaped public summary and no secret fields.
10. **Audit/dashboard render**: Given CA operation lifecycle events, when admin opens audit dashboard, then rows show operation/status/risk/approval/txId/traceId without raw payload.
11. **Terminal replay**: Given a CA operation is already sent/failed/denied/expired, when send is retried, then provider is not replayed and state remains consistent.
12. **Completion audit**: Given Mission 7 is complete, original-plan audit and security review both reflect governed CA recover/guardian support and remaining live-provider evidence gate.

## Edge Cases

- CA wallet exists but lacks `caHash` or `caAddress`
- Wallet belongs to another NyxID user
- Chain ID is unsupported
- Guardian action is unsupported or missing required public identity
- Expired approval is sent
- Denied approval is sent
- Provider times out before txId
- Provider returns txId plus secret-looking raw payload
- Public summary includes HTML-like guardian labels or reason text
- Audit repository unavailable or in-memory audit mode is used

## Definition of Done

- Spec, plan, tasks, implementation, review, acceptance, mission review and retrospective artifacts exist under Spec Kitty governance.
- At least one implementation commit exists per WP.
- Relevant unit, integration, contract, UI/security and smoke tests pass.
- `pnpm test`, `pnpm build`, `pnpm lint`, `pnpm test:contract`, `pnpm test:security`, `pnpm exec tsx scripts/verify-nyxid-catalog.ts`, and `pnpm exec tsx scripts/audit-original-plan.ts` pass.
- Operator guide, security review and completion audit are synchronized with Mission 7 evidence.
- No API response, HTML page, DB record, audit event, log, test fixture, OpenAPI example, doc or Spec Kitty artifact contains wallet signing credentials, guardian secrets, manager keys, verification codes, DSN passwords, bearer values, delegation tokens or raw signed transaction material.
