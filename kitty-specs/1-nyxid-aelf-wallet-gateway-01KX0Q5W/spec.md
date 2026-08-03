# Feature Specification: 1.NyxID aelf Wallet Gateway

**Mission ID**: `01KX0Q5WPMDMYA0ECA3BZ5Y789`  
**Mission Type**: software-dev  
**Status**: Draft - ready for planning  
**Created**: 2026-07-08  
**Source Brief**: `/Users/project-owner/Downloads/NyxID+本地aelfWalletGateway方案.md`

## Intent Summary

我们要交付一个 `NyxID aelf Wallet Gateway`：让 AI agent 可以通过 NyxID 暴露的受控工具安全操作 aelf 钱包，完成创建钱包、查询余额、读取交易和发起转账等流程；同时确保私钥、助记词、keystore password、签名逻辑和真实上游凭据都留在用户本地或受控环境内，不进入 NyxID、不进入 prompt、不暴露给 agent。

首个完整 mission 覆盖从 MVP 到生产硬化的闭环：NyxID 接入、Credential Node 私网/localhost 路由、本地 Gateway、EOA 钱包能力、Explorer 只读能力、转账审批、风控、审计、安全验证，以及后续 CA/合约 allowlist 的扩展边界。

## Users & Jobs To Be Done

### Primary Actors

| Actor | Job To Be Done | Success Outcome |
| --- | --- | --- |
| 普通用户 | 让 AI 帮助完成 aelf 钱包创建、余额查询、交易查询和安全转账 | 用户获得可用钱包与交易能力，同时私钥从未暴露给 agent |
| 高级用户 | 管理本地钱包配置、链、地址白名单和未来 CA 能力 | 高风险能力受控启用，错误操作被阻止或需要强审批 |
| Admin | 配置 NyxID service、Credential Node、权限、限额和审计策略 | AI 工具可被按用户/agent 范围授权和追踪 |
| AI Agent | 通过 NyxID 调用受控工具完成用户意图 | Agent 只能看到允许的公开数据和操作摘要 |

### Primary User Story

作为普通用户，我希望在 AI 对话里创建和使用 aelf 钱包、查询余额并发起小额转账，同时确信 AI 不会接触私钥/助记词，也不能跳过我的确认直接广播链上交易。

### Primary Scenario

1. Admin 完成 NyxID service 和 Credential Node 配置，使 Gateway 仅通过受控通道被 agent 调用。
2. 用户要求 AI 创建 aelf 钱包。
3. Agent 调用受控工具，Gateway 在本地创建并保存加密钱包引用，只返回公开地址。
4. 用户要求查询余额或交易，Agent 调用只读工具并返回结果。
5. 用户要求转账时，Gateway 先生成待审批交易意图，展示 from/to/chain/symbol/amount/fee/risk/expiresAt。
6. 用户审批后，Agent 只能提交原 `prepareId`，Gateway 再执行签名、广播和交易结果查询。
7. 系统记录审计事件、traceId、审批结果和交易状态，且日志/响应中没有任何 secret。

### Main Exception Scenario

如果 agent、用户输入或外部服务触发高风险条件，例如地址格式错误、余额不足、金额超过限额、审批过期、链/Token 不受支持、Explorer 或节点不可用，Gateway 必须返回明确错误和 traceId；任何写操作在审批缺失、审批过期或 payload 不匹配时不得签名或广播。

## Domain Language

| Term | Canonical Meaning | Avoid / Notes |
| --- | --- | --- |
| Gateway | 本地 `aelf-wallet-gateway`，负责策略、审批、审计和本地签名边界 | 不等同于新钱包产品 |
| Wallet 操作 | 涉及本地钱包状态或链上写入的能力 | 写操作必须走审批 |
| Explorer 操作 | AelfScan/aelf 节点只读查询 | 不得消费 signer/private key context |
| prepare/send | 所有链上写操作的两阶段控制 | `send` 不得重新接收金额、地址等可变参数 |
| secret | private key、mnemonic、keystore password、raw keystore、Authorization、delegation token | 不得进入 prompt、NyxID、日志、DB 或 API response |

## Functional Requirements

| ID | Requirement | Status | Acceptance Criteria |
| --- | --- | --- | --- |
| FR-001 | 系统必须提供 NyxID 可发现的 aelf wallet gateway service，使 AI agent 能看到被允许的钱包和查询工具。 | Confirmed | NyxID catalog/client 可以列出健康检查、链信息、钱包、余额、交易和 Explorer 查询操作。 |
| FR-002 | 系统必须支持通过 Credential Node 或等效私网路由访问本地 Gateway，使 Gateway 可以仅监听 localhost/private network。 | Confirmed | Gateway 无需公网入站端口即可被 NyxID 路由调用；node 离线时返回明确错误。 |
| FR-003 | 系统必须支持 EOA 钱包创建，并只向 agent 返回公开钱包元数据和 aelf 地址。 | Confirmed | 创建钱包响应包含 walletId、walletType、baseAddress、AELF/tDVV 地址和 `secretExported=false`；不包含 privateKey、mnemonic 或 raw keystore。 |
| FR-004 | 系统必须支持按 NyxID 用户列出钱包、获取单个钱包和识别可用链。 | Confirmed | 用户只能看到自身可访问的钱包；链列表至少区分 AELF 与 tDVV。 |
| FR-005 | 系统必须支持查询 ELF 余额，并同时返回 human amount、raw amount 和 decimals。 | Confirmed | 查询结果可区分 chainId、address、symbol、amount、rawAmount、decimals；ELF decimal 处理准确。 |
| FR-006 | 系统必须支持 AelfScan/Explorer 只读查询，包括地址详情、交易详情和搜索。 | Confirmed | Explorer 查询不会要求 signer，也不会产生签名、广播或钱包状态变化。 |
| FR-007 | 系统必须把转账拆成 prepare 和 send 两个用户可理解的阶段。 | Confirmed | `prepare` 返回待审批摘要；`send` 只接受 `prepareId`，不接受重新填写的 to/amount/symbol/chain。 |
| FR-008 | 系统必须在 prepare 阶段校验地址、链、Token、金额、余额、费用估算、限额和风控策略。 | Confirmed | 无效地址、unsupported chain/symbol、余额不足、超限或策略拒绝不会生成可发送交易。 |
| FR-009 | 系统必须提供人工审批能力，审批页或审批 API 显示转账摘要、风险等级和过期时间。 | Confirmed | 未审批、拒绝、过期或 payload mismatch 的 transfer intent 不会被签名或广播。 |
| FR-010 | 系统必须支持查询交易结果，并能把广播后的 txId 与 intent/audit 关联。 | Confirmed | 用户可通过 txId + chainId 查询 pending/mined/failed 等状态，重复 send 不重复广播。 |
| FR-011 | 系统必须记录业务级 audit event，覆盖 who/what/when/wallet/risk/approval/tx/trace。 | Confirmed | 每次受控工具调用都产生 audit 记录；高风险写操作包含审批和 tx 状态。 |
| FR-012 | 系统必须提供 admin-only 策略管理边界，用于配置限额、允许链、允许 Token、合约 allowlist 和审计查看。 | Confirmed | 普通 agent 不能调用 admin-only 操作；策略变更可审计。 |
| FR-013 | 系统必须默认禁止 secret 导出、agent import private key、backup wallet、delete wallet、raw contract send、unlimited approve、CA recover 和 guardian 修改。 | Confirmed | 这些能力不会出现在 agent 可调用工具集中；若本地提供，也必须与 MCP 暴露面隔离。 |
| FR-014 | 系统必须为 V1/V2 保留 CA 钱包、guardian、合约 view/write allowlist、portfolio、address book、mobile approval、cross-chain/eBridge、DEX 和硬件/MPC signer 的扩展路径。 | Confirmed | 规划产物明确哪些能力在 MVP、V1、V2，且高风险能力默认关闭。 |

## Non-Functional Requirements

| ID | Requirement | Status | Measurement |
| --- | --- | --- | --- |
| NFR-001 | Secret 暴露数量必须为 0。 | Confirmed | 自动化测试和安全审查验证 API response、日志、DB、audit、OpenAPI examples 中不出现 privateKey、mnemonic、keystore password、Authorization、delegation token 或 raw keystore。 |
| NFR-002 | 100% 写操作必须经过 prepare、approval、send 状态机。 | Confirmed | 所有链上写入口测试覆盖无审批、审批过期、审批拒绝、payload mismatch、重复 send。 |
| NFR-003 | 100% 外部请求必须有 traceId 并映射到 audit event。 | Confirmed | 集成测试检查成功与失败响应都包含 traceId，日志/audit 可按 traceId 关联。 |
| NFR-004 | 金额处理不得使用浮点误差路径。 | Confirmed | 单元测试覆盖小数、精度过高、0、负数、大额和 raw amount 转换；错误转换数为 0。 |
| NFR-005 | 高频校验逻辑在默认策略规模下必须保持线性或常数复杂度。 | Confirmed | 地址、链、Token、allowlist、limit 校验在 1,000 条策略数据内保持可接受交互延迟。 |
| NFR-006 | 第三方服务不可用时必须优雅失败。 | Confirmed | 节点、Explorer、NyxID node routing、wallet provider 不可用时返回明确错误码和可重试标记，主进程不崩溃。 |
| NFR-007 | MVP 核心只读操作对用户保持快速反馈。 | Confirmed | 健康检查、链列表、本地钱包列表在正常环境下 95% 请求低于 500ms；远端查询 95% 请求低于 5s 或返回可解释错误。 |
| NFR-008 | 安全相关代码必须有测试优先覆盖。 | Confirmed | 风控、审批状态机、secret redaction、权限头解析、idempotency、错误映射均有失败优先测试记录。 |

## Constraints

| ID | Constraint | Status | Rationale |
| --- | --- | --- | --- |
| C-001 | AI agent 只能通过 NyxID 暴露的受控工具访问 Gateway。 | Confirmed | 防止 agent 直接接触 signer、wallet file 或上游凭据。 |
| C-002 | 私钥、助记词、keystore password 和签名逻辑不得进入 NyxID。 | Confirmed | NyxID 负责身份、代理和工具包装，不成为钱包 secret 持有方。 |
| C-003 | MVP 默认 EOA；CA register/recover、guardian 和合约 allowlist 作为后续受控增强。 | Confirmed | 降低首个可验证闭环复杂度，避免 CA 写测试和 guardian 流程风险前置。 |
| C-004 | Explorer 能力永远 read-only。 | Confirmed | Explorer 查询不得触发签名、广播或状态变更。 |
| C-005 | Gateway 必须从 NyxID 注入的身份上下文推导用户/agent 权限，不信任 agent 自传 userId。 | Confirmed | 防止身份伪造和越权访问钱包。 |
| C-006 | 生产或准生产链上写测试必须使用 allowlisted tiny amount 和人工审批。 | Confirmed | 降低真实资产损失风险。 |
| C-007 | Git 和交付必须遵守 Spec Kitty：1 mission 至少一个新分支，1 WP 至少一个 implementation commit，review/fix 追加 commit。 | Confirmed | 保持需求、实现、评审和验收可追踪。 |

## MVP Scope

### In Scope

- NyxID service registration readiness
- Credential Node localhost/private routing readiness
- Gateway REST surface and machine-readable tool contract
- EOA wallet create/list/get
- Chain list and ELF balance query
- Transfer prepare/send with approval
- Transaction result query
- AelfScan address/transaction/search read-only query
- Risk policy, amount conversion, idempotency, audit and traceId
- Secret redaction and security tests

### Out of Scope for MVP

- Agent-facing private key/mnemonic export
- Agent-facing wallet backup/import/delete
- Arbitrary contract send
- Unlimited approve
- Cross-chain/eBridge
- Default CA register/recover
- Guardian modification
- DEX swap and DAO/governance operations

## Assumptions

- Hosted NyxID and self-hosted NyxID are both acceptable, but wallet signing credential must remain local/private in either deployment.
- AELF and tDVV are the initial supported chains.
- ELF is the initial supported token, with additional Token/NFT portfolio deferred to V1.
- The user wants this mission to pursue the full product shape, but implementation may be phased through Kitty work packages and follow-up missions if acceptance audit finds gaps.
- Open-source and long-term maintained packages/repos are preferred when selecting technical components during planning.

## Dependencies

| Dependency | Role | Expected Use |
| --- | --- | --- |
| NyxID | Agent auth, MCP tool exposure, credential injection, private routing | Expose Gateway operations to Claude/Cursor/Codex-like clients without raw secrets |
| NyxID Credential Node | Local/private service access | Route NyxID calls to localhost/private Gateway |
| Portkey EOA | MVP wallet lifecycle and signer integration | Create encrypted local EOA wallet, query balance, sign allowed transfers |
| Portkey CA | V1/V2 account abstraction extension | CA register/recover, guardian and manager flows after MVP |
| aelf node capability | Chain state and tx result | Read chain status and transaction results |
| AelfScan | Explorer read-only surface | Address, transaction, token/NFT, statistics and search queries |

## Risks

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Secret leakage through logs, responses, examples or audit | Critical asset compromise | Zero-secret invariant, redaction tests, denylisted fields, security review before accept |
| Agent bypasses user intent between approval and send | Unauthorized transaction | `send` accepts only `prepareId`; payload hash and owner checks required |
| Wrong chain or exchange deposit path | Funds not credited or lost | Chain suffix validation, tDVV-to-exchange warning/deny policy, explicit chain in approval |
| Third-party node/explorer instability | Poor UX or false transaction state | Clear error codes, retryable metadata, tx polling state, graceful degradation |
| Scope expands before MVP proves safety | Delayed delivery and larger attack surface | MVP/V1/V2 boundaries and default-off high-risk tools |

## Success Criteria

| ID | Outcome | Status | Measurement |
| --- | --- | --- | --- |
| SC-001 | Admin can connect the Gateway to NyxID and make the approved tool set visible to an AI client. | Confirmed | A demo client can discover health, wallet, balance, transfer and Explorer tools without exposing forbidden tools. |
| SC-002 | A user can create an EOA wallet and query balances on supported chains without any secret appearing in the conversation or API response. | Confirmed | End-to-end demo plus automated secret scan pass with 0 findings. |
| SC-003 | A user can prepare, approve, send and verify a transfer while retaining final control over signing. | Confirmed | Attempted send without approval fails; approved send returns txId/status; duplicate send does not duplicate broadcast. |
| SC-004 | Operators can audit every high-risk operation. | Confirmed | For each transfer prepare/send, audit contains user/agent, operation, wallet, chain, risk, approval status, txId/status and traceId. |
| SC-005 | The mission can be acceptance-reviewed against the original方案文档 with no untracked MVP gaps. | Confirmed | Final audit maps every MVP requirement in the source document to implementation evidence or a follow-up Kitty mission. |

## Acceptance Scenarios

1. **Wallet creation without secret exposure**: Given a signed-in NyxID user asks an agent to create an aelf wallet, when the agent invokes the create wallet tool, then the response contains only public wallet metadata and no secret fields.
2. **Balance query**: Given a wallet exists, when the user asks for ELF balances, then the agent can query AELF and tDVV and return human/raw amount with decimals.
3. **Transfer blocked before approval**: Given a prepared transfer exists but the user has not approved it, when the agent calls send, then the system returns an approval-required error and does not sign.
4. **Transfer approved and sent**: Given the user approved an unexpired transfer intent, when the agent calls send with the prepareId, then the Gateway signs locally, broadcasts once, returns txId/status and writes audit.
5. **Explorer is read-only**: Given the agent queries address or transaction details, when the Explorer service responds, then the Gateway returns read-only data and no signer context is loaded.
6. **Forbidden tools absent**: Given the AI client lists available tools, then private key export, mnemonic display, raw contract send and unlimited approve are absent.

## Edge Cases

- Invalid aelf address or chain suffix
- Unsupported chainId or Token symbol
- Amount is zero, negative, too precise or above policy limit
- Insufficient balance or failed fee estimation
- Duplicate idempotency key with same payload or conflicting payload
- Approval denied, expired or owned by another user
- Node, Explorer, Credential Node or wallet provider unavailable
- Transaction pending for longer than expected
- Attempt to pass private key, mnemonic or userId from agent input

## Definition of Done

- Spec, plan, task packages, implementation commits, review records and acceptance artifacts exist under Spec Kitty governance.
- Relevant tests and static checks pass for each work package.
- Security review confirms no wallet secret exposure path in agent-facing surfaces.
- Original方案文档 has a requirement-by-requirement completion audit.
