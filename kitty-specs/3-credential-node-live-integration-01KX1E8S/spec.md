# Feature Specification: 3.Credential Node Live Integration and NyxID Catalog Verification

**Mission ID**: `01KX1E8SWB147PE7R6MNBETCJG`  
**Mission Type**: software-dev  
**Status**: Draft - ready for planning  
**Created**: 2026-07-09  
**Source Brief**: `/Users/project-owner/Downloads/NyxID+本地aelfWalletGateway方案.md`

## Intent Summary

本 mission 补齐原始方案中仍处于 deferred 的 NyxID Credential Node production-routing 缺口：让 `aelf-wallet-gateway` 不只是有 operator docs，而是具备可验证的 NyxID custom service / Credential Node / MCP catalog 集成契约、自动化本地私网路由模拟、安全 credential injection 验证、live checklist evidence 模板和 completion audit 更新。

目标不是把 NyxID hosted secrets、node registration token、Gateway bearer token 或 wallet signing credential 写进仓库，也不是扩大 agent 可见工具面。目标是让 operator 能在真实 NyxID 环境中按同一套命令注册 Credential Node 和 custom service，并在没有真实 hosted credentials 的 CI 环境中用本地 contract harness 证明：OpenAPI catalog 可被 NyxID 包装、node-routed 请求能访问 localhost Gateway、Credential Node 只注入 Gateway bearer credential、wallet signer secrets 不进入 NyxID 或 agent-facing response。

因为真实 hosted NyxID live registration 需要操作者账号、registration token、node id 和外部服务状态，本 mission 不把 live hosted write 伪装成自动测试完成。它必须提供 manual live verification checklist 和 evidence template；自动测试只覆盖可在仓库内确定性验证的 contract、routing、redaction 和 failure behavior。

## Users & Jobs To Be Done

### Primary Actors

| Actor | Job To Be Done | Success Outcome |
| --- | --- | --- |
| Operator/Admin | 注册 NyxID Credential Node 和 custom service，并验证 Gateway 仍只监听 localhost/private network | 有一套安全命令、配置检查、catalog 验证和 live evidence 模板 |
| 普通用户 | 通过 NyxID MCP tools 使用 Gateway 钱包能力 | Agent 能发现既有 safe operationIds，无法看到 signing secrets |
| AI Agent | 通过 NyxID catalog 调用 Gateway tools | 只能调用 OpenAPI 暴露的安全工具，不能访问 raw Portkey / signer / backup/import |
| Reviewer/Security | 审查 node routing 和 credential injection 边界 | 自动测试和文档证明 bearer credential 与 wallet signing credential 分离 |

### Primary Scenario

1. Operator 启动本地 Gateway，绑定 `127.0.0.1` 或私网地址。
2. Operator 在 NyxID 中注册 Credential Node，node 通过 outbound WebSocket 连接 NyxID。
3. Operator 使用 Gateway OpenAPI URL 注册 custom service，并指定 `--via-node NODE_ID`。
4. Credential Node 在本机向 Gateway 注入 Gateway bearer credential，转发 NyxID MCP tool request。
5. NyxID catalog 能列出 `createAelfWallet`、`getAelfBalance`、`prepareAelfTransfer`、`sendAelfTransfer` 等既有 safe operationIds。
6. Gateway 响应包含 traceId/audit 证据，但不包含 private key、mnemonic、wallet password、raw keystore、Authorization、NyxID delegation token 或 signer internals。
7. Operator 保存 live verification evidence，不把真实 token 或 wallet material 放入仓库。

### Main Exception Scenario

如果 Credential Node offline、node id 错误、Gateway token 未注入、OpenAPI catalog 缺失 operationId、Gateway 被错误绑定到公网、NyxID credential 配置试图承载 wallet signing credential，系统必须 fail closed 或给出明确 operator error。自动化测试应覆盖本地模拟路由和配置校验；真实 hosted failure 通过手工 checklist 记录。

## Domain Language

| Term | Canonical Meaning | Avoid / Notes |
| --- | --- | --- |
| Credential Node | NyxID 私网/localhost outbound node route | 不等同于 Gateway，也不持有 wallet signing credential |
| Custom Service | NyxID wrapping Gateway OpenAPI as MCP tools | 只注入 Gateway bearer credential |
| Node-routed request | NyxID 经 node 转发到 Gateway 的 request | Evidence 可包含 node id，但不得包含 tokens |
| Gateway bearer credential | Credential Node 注入给 Gateway 的 HTTP auth | 与 wallet password/private key 完全分离 |
| Wallet signing credential | private key、mnemonic、wallet password、raw keystore、signer env | 永远不进入 NyxID service credentials |
| Catalog verification | 确认 NyxID/MCP 可见 operationIds 与 Gateway safe OpenAPI 一致 | 不新增 raw signer/backup/import/delete tools |

## Functional Requirements

| ID | Requirement | Status | Acceptance Criteria |
| --- | --- | --- | --- |
| FR-001 | 系统必须提供 NyxID custom service registration contract，覆盖 endpoint URL、OpenAPI URL、bearer auth、via-node 和 safe placeholders。 | Confirmed | 文档和机器可读 contract 均给出命令模板；不包含真实 token；secret scan 通过。 |
| FR-002 | 系统必须提供 Credential Node routing configuration contract，说明 node registration、node id、local Gateway URL、credential injection 和 daemon lifecycle。 | Confirmed | operator guide/checklist 覆盖 register/list/service add/credentials add/daemon install/start/health checks。 |
| FR-003 | 系统必须提供本地自动化 routing harness，模拟 node-routed request 访问 localhost Gateway 并注入 Gateway bearer credential。 | Confirmed | 集成测试经模拟 node route 调用 `/health`、`/openapi.json`、read-only route；Gateway authorization 通过；wallet signer secrets 不参与。 |
| FR-004 | 系统必须验证 NyxID catalog 可见 operationIds 与 Gateway safe OpenAPI 一致。 | Confirmed | contract test 或 script 比对 operationIds；包含 expected safe operationIds；forbidden backup/import/delete/raw signer/raw contract/CA recover operationIds 仍 absent。 |
| FR-005 | 系统必须验证 Credential Node 只注入 Gateway bearer credential，不携带 wallet signing credential。 | Confirmed | tests 覆盖 headers/env/payload redaction；fixtures 中 forbidden fields 不出现；`pnpm test:security` 覆盖新增 docs/checklist/scripts。 |
| FR-006 | 系统必须提供 live NyxID hosted verification checklist 和 evidence template。 | Confirmed | checklist 要求记录 node id、catalog output、routed_via/node_id audit evidence、MCP client config checks，并明确不得记录真实 secret。 |
| FR-007 | 系统必须为 node offline、Gateway unavailable、auth missing、catalog drift 提供明确 operator troubleshooting。 | Confirmed | docs 和 tests 覆盖 failure cases；error output 含 traceId 或 operator-safe reason，不泄漏 credential。 |
| FR-008 | 系统必须更新 completion audit/security review，把 Credential Node live integration 从 deferred 推进为 contract-ready 或 operator-live verified 状态。 | Confirmed | `docs/completion-audit.md` 和 `docs/security-review.md` 引用本 mission evidence；如果没有真实 hosted run，明确标记为 operator-live checklist pending。 |
| FR-009 | 系统不得扩大 agent-facing Gateway tool set。 | Confirmed | OpenAPI operationIds 与已批准 safe surface 一致；没有 raw Portkey, wallet backup/import/delete, unlimited approve, arbitrary contract send, CA recover, guardian mutation。 |
| FR-010 | 系统必须保留 Gateway local/private network deployment invariant。 | Confirmed | docs/config checks 明确 `127.0.0.1`/private binding；tests or scripts reject or warn on public bind for Credential Node mode unless operator explicitly overrides. |

## Non-Functional Requirements

| ID | Requirement | Status | Measurement |
| --- | --- | --- | --- |
| NFR-001 | Credential exposure count must remain 0 for repository artifacts and automated test outputs. | Confirmed | `pnpm test:security` and secret scan pass after adding node docs/checklists/scripts. |
| NFR-002 | Node-routed smoke tests must be deterministic and require no real NyxID account. | Confirmed | Local harness uses Fastify inject or loopback HTTP adapter with fake node metadata and safe fake Gateway token. |
| NFR-003 | Real hosted NyxID validation must be manual/operator gated. | Confirmed | No CI test consumes real registration token, node token, hosted bearer, wallet password, or chain funds. |
| NFR-004 | Catalog drift must fail loudly. | Confirmed | OperationId verifier exits non-zero if safe operations are missing or forbidden operations appear. |
| NFR-005 | Security docs must distinguish Gateway bearer credential from wallet signing credential. | Confirmed | Security review has a dedicated boundary section; NyxID credential storage is limited to Gateway bearer credential. |
| NFR-006 | All operator-facing errors must preserve traceability without revealing secrets. | Confirmed | Failure responses include traceId or safe operator reason; logs redact Authorization and NyxID delegation headers. |

## Constraints

| ID | Constraint | Status | Rationale |
| --- | --- | --- | --- |
| C-001 | NyxID service credentials must never contain wallet password, private key, mnemonic, raw keystore, or signer env values. | Confirmed | Wallet signing must stay local/private behind Gateway runtime. |
| C-002 | This mission must not require real NyxID hosted credentials in CI. | Confirmed | Public/open-source test environments cannot safely carry these secrets. |
| C-003 | This mission does not implement CA guardian, contract write allowlist, Postgres, UI, cross-chain/eBridge, DEX, hardware/MPC, or signer daemon. | Confirmed | Those remain later follow-up missions from the completion audit. |
| C-004 | Live verification evidence must be sanitized before committing. | Confirmed | Evidence template uses placeholders and explicit redaction rules. |
| C-005 | Prefer official NyxID/aelf CLI/repo contracts when current and available. | Confirmed | Planning must research NyxID repo/docs and aelf command/skills before implementation decisions. |

## In Scope

- NyxID custom service command contract and catalog verification artifacts
- Credential Node route configuration and daemon lifecycle runbook
- Local deterministic Credential Node routing simulator/harness
- Gateway bearer injection boundary tests
- Catalog operationId drift checker
- Live hosted verification checklist and sanitized evidence template
- Security review and completion audit updates

## Out of Scope

- Storing or using real NyxID registration tokens in repository or CI
- CA wallet registration/recover and guardian flows
- Arbitrary contract writes or contract view allowlist
- Postgres, audit UI, mobile approval, tx poller workers
- eBridge/cross-chain, Awaken DEX, DAO/governance
- Hardware wallet, MPC, or external signer daemon

## Assumptions

- Operator has or can obtain NyxID hosted/self-hosted access and a node registration token outside the repository.
- Gateway remains the only component that talks to wallet signer runtime.
- The first two missions' OpenAPI operationIds remain the safe baseline.
- If current NyxID CLI syntax differs from the source方案 examples, planning must record the updated official syntax and adapt docs/scripts accordingly.

## Risks

| Risk | Impact | Mitigation |
| --- | --- | --- |
| NyxID CLI or Credential Node syntax changed since source方案 | Operator docs become stale | Research current NyxID repo/docs; encode commands as templates and tests where possible |
| Live node validation cannot run without credentials | False completion claim | Keep automated contract evidence separate from manual live checklist evidence |
| Gateway bearer token confused with wallet signing secret | Critical credential leakage | Dedicated docs/tests proving only Gateway bearer is NyxID credential |
| Catalog exposes unsafe operationId | Agent can access forbidden capability | OperationId verifier fails on forbidden tools |
| Public bind accidentally used for local signer host | Wallet service exposed | Config check warns/fails unless explicit operator override exists |

## Success Criteria

| ID | Outcome | Status | Measurement |
| --- | --- | --- | --- |
| SC-001 | Operator can follow a single runbook to register Credential Node and custom service with safe placeholders. | Confirmed | Runbook/checklist includes every command from registration through MCP config. |
| SC-002 | CI can prove the node-routed request model without real NyxID credentials. | Confirmed | Local routing harness integration tests pass. |
| SC-003 | NyxID catalog operationIds match the Gateway safe surface. | Confirmed | Catalog/OpenAPI verifier passes and rejects forbidden operationIds. |
| SC-004 | Credential injection boundary is secure. | Confirmed | Security tests prove NyxID/Gateway bearer material is redacted and wallet signing secrets never appear. |
| SC-005 | Completion audit advances Credential Node from deferred docs-only to contract-ready/manual-live-verifiable status. | Confirmed | `docs/completion-audit.md` updated with evidence and remaining manual live requirement. |

## Acceptance Scenarios

1. **Local node-routed smoke**: Given Gateway requires bearer auth, when the local Credential Node harness injects the configured bearer and forwards a request, then Gateway responds with traceId and safe public data.
2. **Missing credential**: Given the harness omits Gateway bearer credential, when it forwards a protected request, then Gateway rejects with safe auth error and no secret details.
3. **Catalog match**: Given generated OpenAPI, when the catalog verifier extracts operationIds, then safe operationIds are present and forbidden operationIds are absent.
4. **Credential boundary**: Given NyxID custom service templates, when secret scan runs, then no node registration token, bearer token, wallet password, private key, mnemonic, raw keystore, or delegation token appears.
5. **Live checklist**: Given an operator has NyxID hosted/self-hosted access, when they run the checklist, then they can record sanitized node id, catalog output, routed audit evidence, and MCP config result without committing secrets.
6. **Public bind guard**: Given Credential Node mode is intended, when Gateway host is public or ambiguous, then the operator check warns or fails unless an explicit override is documented.

## Edge Cases

- Credential Node daemon online but Gateway offline
- Node id exists but service registration points at wrong localhost URL
- Gateway bearer token configured in NyxID hosted service instead of node-local credential store
- NyxID catalog cache still shows an old OpenAPI document
- MCP client config points at a different NyxID service slug
- Operator pastes a token into evidence by accident
- Gateway returns OpenAPI with a newly added unsafe operationId

## Definition of Done

- Spec, plan, tasks, implementation, review, acceptance and mission review artifacts exist under Spec Kitty governance.
- At least one implementation commit exists per WP.
- `pnpm test`, `pnpm build`, `pnpm lint`, `pnpm test:contract`, `pnpm test:security`, and Credential Node/catalog verification commands pass.
- Operator docs, security review, completion audit, and manual live checklist are synchronized.
- No repository artifact or automated output contains wallet signing credentials, NyxID registration token, Gateway bearer token value, Authorization header value, delegation token, private key, mnemonic, wallet password, or raw keystore.
