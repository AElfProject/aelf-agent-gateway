# Feature Specification: 4.CA Guardian and Contract Allowlist Write Flow

**Mission ID**: `01KX1JG3094HNPF4PT1656CMCC`  
**Mission Type**: software-dev  
**Status**: Draft - ready for planning  
**Created**: 2026-07-09  
**Source Brief**: `/Users/project-owner/Downloads/NyxID+本地aelfWalletGateway方案.md`
**Previous Evidence**: `docs/completion-audit.md`, `docs/security-review.md`

## Intent Summary

本 mission 关闭原始方案中仍处于 follow-up 的 V1 高风险能力缺口：Portkey CA wallet lifecycle / guardian readiness，以及 contract view/write allowlist。目标不是把所有原始 Portkey CA、aelf-node 或 contract send 能力直接暴露给 agent，而是把这些能力收口到 Gateway 的安全模型中：默认关闭、显式配置、allowlist、prepare -> approval -> send、审计、traceId、secret redaction 和 catalog drift verification。

本 mission 必须继续保持核心产品原则：NyxID 和 agent 不接触 private key、mnemonic、wallet password、raw keystore、guardian recovery secret、raw signer payload 或原始 contract send。CA 和合约写入如果启用，也只能经过 Gateway 的 policy/approval/audit 边界；`send*` 类操作只接受不可变 `prepareId`，不能接受 agent 在确认后重新提交的地址、金额、合约方法或参数。

由于 Portkey CA 的注册、recover 和 guardian mutation 依赖外部验证码、guardian/manager 状态和真实链环境，本 mission 不把真实 mainnet CA recover 或 guardian mutation 写入 CI。自动化必须覆盖 adapter/provider boundary、policy、schema、approval state machine、forbidden catalog operationIds、secret redaction 和 deterministic mock provider；真实 CA/contract live write 只通过 operator-gated tiny-amount/manual checklist 记录 sanitized evidence。

## Users & Jobs To Be Done

| Actor | Job To Be Done | Success Outcome |
| --- | --- | --- |
| 普通用户 | 让 AI 在不接触密钥的前提下使用受控 CA 钱包和 allowlisted 合约操作 | 能看到 CA/合约操作摘要并人工审批，agent 不能越权发送 |
| 高级用户 | 配置 CA provider、guardian policy、合约 allowlist、approve cap 和地址限制 | 高风险能力默认关闭，启用后每条路径都有可验证 guardrail |
| Admin | 审计 CA/contract 写入能力、catalog surface、policy 和日志 | 可以证明只有安全 operationIds 暴露，所有写入有 approval/audit/trace |
| AI Agent | 通过 NyxID 调用 Gateway 的 typed tools | 只能调用 Gateway curated tools，不能访问 raw Portkey CA/contract send |
| Reviewer/Security | 审查 CA 和合约写入是否绕过 signer/approval/allowlist | 自动化测试和文档证明高风险路径 fail closed |

## Primary Scenarios

### CA wallet creation / registration readiness

1. Admin 显式启用 `PORTKEY_CA_ENABLED=true` 并配置受控 CA provider boundary。
2. 用户请求创建 CA wallet profile。
3. Gateway 调用 Portkey CA adapter/provider 创建或登记 CA public metadata。
4. Gateway 只保存/返回 public CA metadata：walletId、walletType=CA、baseAddress、caHash、caAddress、chain addresses、storageRef。
5. Gateway 不返回邮箱验证码、guardian secret、manager key、private key、mnemonic、wallet password 或 raw keystore。
6. 如果 CA provider 未配置、外部 CA flow 需要 operator/manual step、或 provider 返回 secret-bearing payload，Gateway fail closed 并记录安全审计。

### Guardian/recover readiness and strict boundary

1. Admin 配置 guardian policy：默认禁止 recover 和 guardian mutation。
2. Gateway 提供 domain/provider interfaces 和 policy checks，用于 future operator-approved guardian/recover flow。
3. Agent-facing catalog 不暴露 `recoverAelfWallet`、`mutateAelfGuardian`、raw CA forward call 或 raw manager call。
4. 如果后续需要 recover/guardian mutation，必须通过新的 prepare/approval/send contract 和单独 human-approved mission 扩展；本 mission 只能实现 readiness、policy deny、audit 和 docs，不得偷偷开放 raw recover。

### Contract view allowlist

1. Admin 配置 `CONTRACT_VIEW_ALLOWLIST`，包含 chainId、contract、method、schema/risk metadata。
2. Agent 调用 read-only contract view tool。
3. Gateway 验证 chain/contract/method/params schema 在 allowlist 中。
4. Gateway 调用 aelf node view path 或受控 provider，返回 redacted public result。
5. View path 不创建 approval，不调用 signer，不写 tx intent，不广播交易。

### Contract write allowlist

1. Admin 配置 `CONTRACT_WRITE_ENABLED=true` 和 `CONTRACT_WRITE_ALLOWLIST`，限定 chainId、contract、method、params schema、risk、approve cap。
2. Agent 调用 `prepareAelfContractWrite`，提交 chainId、contract、method 和 params。
3. Gateway 验证 allowlist、params schema、risk policy、approve cap、wallet ownership、idempotency 和 fee estimate。
4. Gateway 创建 `CONTRACT_WRITE` tx intent 和 approval event，返回 human-readable summary、payloadHash、riskLevel、expiresAt。
5. 用户审批后，agent 只能调用 `sendAelfContractWrite({ prepareId })`。
6. Gateway 验证 approval、owner、payloadHash、expiry、terminal status 和 idempotency 后，调用受控 provider/sign+broadcast 一次。
7. Duplicate send 返回既有 txId/status，不重复广播。

## Domain Language

| Term | Canonical Meaning | Avoid / Notes |
| --- | --- | --- |
| Portkey CA wallet | Portkey contract-account style wallet with public CA metadata and manager/guardian semantics | 不等同于 EOA，不允许把 manager key 暴露给 agent |
| Guardian flow | CA 注册、recover 或 guardian mutation 相关的人类/外部确认流程 | 本 mission 默认不把 recover/mutation 暴露成 agent tool |
| Contract view | Read-only contract method invocation | 必须走 view/read path，不需要 signer/approval |
| Contract write | 状态改变的合约调用 | 必须 prepare -> approval -> send |
| Allowlist | Admin 配置的 chain/contract/method/schema/risk 白名单 | 不是字符串包含匹配，必须结构化校验 |
| Approve cap | Allowlisted approve 的最大 human amount/raw amount | 禁止 unlimited approve |
| Raw contract send | agent 直接指定任意 contract/method/params 并发送 | 仍为 forbidden |

## Functional Requirements

| ID | Requirement | Status | Acceptance Criteria |
| --- | --- | --- | --- |
| FR-001 | 系统必须把 CA provider 从默认禁用推进到受控可配置能力，并在未启用/未配置时 fail closed。 | Confirmed | `PORTKEY_CA_ENABLED=false` 默认拒绝 CA 操作；启用但 provider 缺失返回 traceable `CA_WALLET_PROVIDER_UNAVAILABLE`；测试覆盖。 |
| FR-002 | 系统必须支持创建或登记 CA wallet public profile，并只返回 public metadata。 | Confirmed | CA response/DB/audit 不包含 private key、mnemonic、manager key、guardian secret、wallet password、raw keystore 或 provider internals。 |
| FR-003 | 系统必须为 CA recover 和 guardian mutation 保留 policy/readiness boundary，但不得把 raw recover/mutation 暴露给 NyxID catalog。 | Confirmed | Forbidden operationIds 仍包括 `recoverAelfWallet` 和 `mutateAelfGuardian`；docs 说明需要后续 human-approved extension 才能开放。 |
| FR-004 | 系统必须提供结构化 contract view allowlist。 | Confirmed | View request 只有 chain/contract/method/params 符合 allowlist 才执行；未命中返回 `CONTRACT_NOT_ALLOWED` 或等价错误；不会调用 signer。 |
| FR-005 | 系统必须提供结构化 contract write allowlist。 | Confirmed | Write request 必须命中 chainId + contract + method + params schema + risk policy；未命中 fail closed；字符串-only allowlist 不足以通过验收。 |
| FR-006 | 系统必须把 contract write 拆成 `prepareAelfContractWrite` 和 `sendAelfContractWrite`。 | Confirmed | prepare 创建 `CONTRACT_WRITE` intent 和 approval；send body 只允许 `prepareId` 且 `additionalProperties=false`。 |
| FR-007 | 系统必须禁止 unlimited approve，并为 approve-like 方法强制 cap。 | Confirmed | Allowlist 中 approve/authorization 类方法必须配置 cap；超 cap 或 missing cap 返回 policy denied；测试覆盖。 |
| FR-008 | 系统必须复用 transfer approval/idempotency 安全门禁。 | Confirmed | pending/denied/expired/wrong-owner/payload-mismatch/duplicate-send 行为与 transfer path 一致；signer/provider 只在 approved+unexpired 后调用。 |
| FR-009 | 系统必须记录 CA/contract 操作 audit 和 metrics。 | Confirmed | Audit 包含 operationId、walletId、chainId、riskLevel、approval、txId/status、traceId；metrics 包含 prepare/send/view/denied/failure counters。 |
| FR-010 | 系统必须更新 NyxID catalog contract，只加入经过批准的 safe operationIds。 | Confirmed | Required operationIds 增加 CA public create/get 或 allowlisted contract view/prepare/send；forbidden raw/backup/import/recover/guardian/raw-send 仍 absent。 |
| FR-011 | 系统必须提供 operator docs、manual checklist 和 security review 更新。 | Confirmed | 文档覆盖 CA/guardian boundary、allowlist config、approve cap、manual live validation、rollback；secret scan pass。 |
| FR-012 | 系统必须更新 completion audit，把 mission 4 缺口推进为 implemented evidence 或明确剩余风险。 | Confirmed | `docs/completion-audit.md` 和 audit checker 引用 mission 4 证据，并继续列出真实 live recover/guardian mutation 的 operator-gated边界。 |

## Non-Functional Requirements

| ID | Requirement | Status | Measurement |
| --- | --- | --- | --- |
| NFR-001 | Secret exposure count remains 0. | Confirmed | `pnpm test:security` and secret scan cover CA/contract docs, schemas, provider fixtures and audit output. |
| NFR-002 | High-risk writes require human approval 100% of the time. | Confirmed | No contract write send test reaches provider without approved, unexpired intent. |
| NFR-003 | Contract allowlist checks are deterministic and structured. | Confirmed | Unit tests cover chain, contract, method, params schema, approve cap and risk edge cases. |
| NFR-004 | View and write paths stay separated. | Confirmed | View tests assert signer/broadcast/approval are never called; write tests assert approval is required. |
| NFR-005 | External package risk is isolated behind adapters. | Confirmed | Business services do not import raw Portkey CA or aelf-node package internals directly. |
| NFR-006 | Production mode fails closed. | Confirmed | Missing CA provider, missing allowlist, unsafe wildcard config, missing approval or provider unavailable produce traceable errors. |

## Constraints

| ID | Constraint | Status | Rationale |
| --- | --- | --- | --- |
| C-001 | Agent cannot provide private key, mnemonic, wallet password, manager key, guardian secret, raw keystore, raw signed tx or signer path. | Confirmed | Prevent prompt injection and accidental secret disclosure. |
| C-002 | NyxID cannot store wallet signing or guardian credentials. | Confirmed | NyxID remains MCP/credential-injection layer for Gateway bearer only. |
| C-003 | Raw Portkey CA tools and raw aelf contract send are not agent-facing APIs. | Confirmed | Gateway must curate and validate all high-risk operations. |
| C-004 | Real CA recover/guardian mutation and real contract write live tests are manual/operator-gated. | Confirmed | CI must not consume real funds, guardian secrets or external verification codes. |
| C-005 | Prefer official/maintained open-source packages and repos. | Confirmed | Planning must research Portkey CA, aelf-node/aelf-command, and current package maintenance before implementation. |
| C-006 | Mission 4 does not implement Postgres, audit UI, tx poller, portfolio, cross-chain/eBridge, DEX, hardware wallet, MPC or external signer daemon. | Confirmed | Those remain mission 5/6 per completion audit. |

## In Scope

- CA provider configuration and fail-closed adapter boundary
- CA public wallet profile creation/registration readiness
- Guardian/recover policy deny/readiness boundary and docs
- Contract view allowlist and read-only route/service/provider boundary
- Contract write allowlist, prepare/send route, tx intent, approval, idempotency and signer/provider boundary
- Approve cap enforcement for approve-like methods
- NyxID catalog contract update for safe operationIds and forbidden raw capabilities
- Unit/integration/contract/security tests
- Operator guide, security review, completion audit and manual checklist updates

## Out of Scope

- Agent-facing wallet backup/import/delete/export private key/show mnemonic
- Agent-facing CA recover, guardian mutation, raw manager forward call, raw CA contract call
- Unlimited approve or arbitrary contract send
- Real mainnet CA recover/guardian mutation in CI
- Postgres migration, audit UI, mobile approval dashboard, tx poller workers
- Token/NFT portfolio, daily/weekly spend limit UI, address book UI
- eBridge/cross-chain, Awaken DEX, DAO/governance
- Hardware wallet, MPC and external signer daemon implementation

## Assumptions

- Existing transfer approval state machine can be generalized for `CONTRACT_WRITE` without weakening transfer invariants.
- CA public metadata can reuse the existing `wallet_profiles` schema fields (`walletType`, `caHash`, `caAddress`, `storageRef`) without a destructive migration.
- Contract allowlist can start as env/config-backed structured JSON for this mission; mission 5 can move runtime mutation/admin UI to a durable policy store.
- If a real Portkey CA package cannot be safely loaded in Node 20, this mission may use the same adapter/bridge pattern as the EOA runtime provider while preserving deterministic tests.

## Dependencies

| Dependency | Role | Expected Use |
| --- | --- | --- |
| Portkey CA capability | CA wallet public metadata and future guardian/recover boundary | Adapter/provider only; no raw tools exposed |
| aelf node / aelf-command capability | Contract view/write and tx result | View path for reads, sign/broadcast provider for approved writes |
| Existing approval/repository services | Write gate and persistence | Reuse tx intent and approval event protections |
| Existing secret scanner and catalog verifier | Safety gates | Extend to new CA/contract operationIds and forbidden fields |

## Risks

| Risk | Impact | Mitigation |
| --- | --- | --- |
| CA provider returns manager key or recovery material | Critical secret leakage | Strict response sanitizer, tests with secret-bearing fixtures, fail closed |
| Contract allowlist is too broad | Unauthorized writes or unlimited approve | Structured allowlist, approve cap, no wildcard, review tests |
| View path accidentally uses send path | Unapproved chain write | Separate provider interfaces and integration tests asserting no signer calls |
| send contract write accepts mutable payload | Agent can change params after approval | Send body only `prepareId`, payloadHash verification |
| External CA/contract package instability | Build/runtime break | Adapter isolation, research artifact, deterministic mock provider |
| Human live checklist leaks real values | Secret disclosure | Sanitized evidence template and secret scan coverage |

## Success Criteria

| ID | Outcome | Status | Measurement |
| --- | --- | --- | --- |
| SC-001 | CA wallet public profile can be created/recorded through Gateway when explicitly enabled. | Confirmed | Integration test returns CA metadata with `secretExported=false` and no secret fields. |
| SC-002 | Guardian/recover remains safely bounded. | Confirmed | Forbidden catalog operationIds remain absent; policy/docs make mutation/recover manual future work. |
| SC-003 | Contract view is allowlisted and read-only. | Confirmed | Tests prove allowlisted view succeeds and signer/approval are not called. |
| SC-004 | Contract write is allowlisted and approval-gated. | Confirmed | Tests prove prepare creates intent, send requires approved prepareId, duplicate send is idempotent. |
| SC-005 | Approve-like operations cannot be unlimited. | Confirmed | Tests reject missing cap, cap overflow and wildcard approve. |
| SC-006 | Security review and completion audit advance mission 4 evidence. | Confirmed | Docs cite code/test evidence and remaining mission 5/6 follow-ups. |

## Acceptance Scenarios

1. **CA disabled**: Given default policy, when `createAelfWallet({ walletType: "CA" })` or equivalent CA route is called, then Gateway returns a safe disabled error and no provider call happens.
2. **CA enabled with public metadata**: Given CA provider is configured, when a CA wallet is created/registered, then response and DB store public metadata only.
3. **CA secret-bearing response**: Given provider response contains private key, mnemonic, manager key, guardian secret or raw keystore, when Gateway normalizes it, then operation fails closed and no secret is returned or persisted.
4. **Guardian/recover not exposed**: Given generated OpenAPI, then `recoverAelfWallet`, `mutateAelfGuardian`, raw manager calls and raw CA contract calls are absent from the NyxID catalog.
5. **Contract view allowlist**: Given method is allowlisted, when agent calls view, then Gateway returns redacted public result without signer/approval; non-allowlisted view fails closed.
6. **Contract write prepare**: Given method and params match allowlist, when agent calls prepare, then Gateway creates a `CONTRACT_WRITE` intent with payloadHash, approval and risk summary.
7. **Contract write send**: Given approval is missing/denied/expired/wrong-owner/payload-mismatch, when send is called, then provider is not called; given approved intent, provider is called once.
8. **Approve cap**: Given an approve-like method exceeds configured cap or has no cap, when prepare runs, then Gateway returns policy denied.
9. **Catalog drift**: Given OpenAPI contains forbidden raw contract or guardian operationIds, then catalog verifier fails.
10. **Secret scan**: Given new docs/checklists/fixtures, when `pnpm test:security` runs, then no secret leakage is reported.

## Edge Cases

- CA provider enabled but not installed or incompatible
- CA provider requires an external verification code not available to CI
- CA metadata has malformed caHash/caAddress/baseAddress
- Contract allowlist has duplicate entries, wildcard method, unknown chain or invalid schema
- Contract method is named `Approve`, `SetAllowance`, `Authorize` or similar and needs cap enforcement
- Contract view provider throws provider internals containing secret-looking strings
- Approved contract write provider throws before txId is known
- Duplicate send after txId persisted
- Generated OpenAPI accidentally exposes raw signer or forbidden CA operationIds

## Definition of Done

- Spec, plan, tasks, implementation, review, acceptance and mission review artifacts exist under Spec Kitty governance.
- At least one implementation commit exists per WP.
- Relevant unit, integration, contract and security tests pass.
- `pnpm test`, `pnpm build`, `pnpm lint`, `pnpm test:contract`, `pnpm test:security`, `pnpm exec tsx scripts/verify-nyxid-catalog.ts`, and `pnpm exec tsx scripts/audit-original-plan.ts` pass.
- Operator docs, security review and completion audit are synchronized.
- No repository artifact, API response, DB record, audit event, log, test output or OpenAPI example contains wallet signing credentials, guardian secrets, manager keys, private key, mnemonic, wallet password, raw keystore, raw signed tx, Authorization header value or NyxID delegation token.
