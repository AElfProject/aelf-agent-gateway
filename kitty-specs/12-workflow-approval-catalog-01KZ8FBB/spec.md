# Mission 12: aelf Workflow Approval Catalog / aelf 工作流审批目录

## Intent Summary / 意图摘要

**Primary actor / 主要用户**: a wallet owner who delegates bounded aelf tasks to a NyxID agent, plus the operator who must prove what the Gateway can execute safely. / 将有边界的 aelf 任务委托给 NyxID agent 的钱包所有者，以及负责证明 Gateway 可安全执行哪些能力的 operator。

**Trigger / 触发条件**: the owner asks the agent to complete a user outcome such as transferring assets, swapping on Awaken, creating and issuing a token, trading an NFT, or participating in DAO governance. / 用户要求 agent 完成转账、Awaken 兑换、创建并发行 Token、NFT 交易或 DAO 治理等结果。

**Desired outcome / 期望结果**: one authoritative catalog distinguishes current runtime behavior from implemented and future capability, then defines the minimum safe number of human approvals for each complete workflow. / 用一份权威目录区分当前运行能力、代码已有能力与未来能力，并为每个完整工作流定义最少且安全的人工审批次数。

**Invariant / 核心不变量**: one human approval may authorize several child transactions only when an immutable, bounded workflow manifest lets every child be proven inside the approved chain, targets, amounts, recipients, methods, deadline, fee and risk limits. One approval never means one signature or one blockchain transaction. / 一次人工审批只有在不可变且有边界的 workflow manifest 能证明每笔子交易均处于已批准的链、目标、金额、接收方、方法、期限、费用和风险限制内时，才可以覆盖多笔交易；一次审批不等于一次签名或一笔链上交易。

## Background / 背景

The Gateway currently exposes 65 curated operations in the current codebase, while the service running from the legacy local checkout exposes a smaller surface. Existing write services generally create one approval per prepared transaction. This is safe but creates repeated prompts for naturally composite tasks such as allowance plus swap, SEED purchase plus token creation plus issue, or collection creation plus item mint plus listing.

当前代码库暴露 65 个 curated operation，而从旧本地目录运行的服务仍是较小接口面。现有写服务通常每个 prepared transaction 创建一次审批，安全但会让 allowance + swap、购买 SEED + 创建 Token + Issue、创建 Collection + Mint + Listing 等天然复合任务反复弹窗。

## Goals / 目标

- Publish a bilingual, evidence-backed catalog of known wallet and aelf DApp workflows. / 发布中英文对照、可追溯证据的钱包与 aelf DApp 工作流目录。
- Record current runtime, current code, provider-skill and target capability separately. / 分别记录当前运行实例、当前代码、provider skill 与目标能力。
- Replace transaction-count thinking with bounded task authorization where safe. / 在安全场景中以有边界任务授权替代按交易次数审批。
- Make reapproval, partial failure, resume and cancellation behavior explicit. / 明确重新审批、部分失败、恢复与取消规则。
- Give Mission 11 a stable product contract for NyxID Mobile approval projection. / 为 Mission 11 的 NyxID Mobile 审批投影提供稳定产品契约。

## Non-goals / 非目标

- Implement workflow orchestration, new routes, database tables or provider calls. / 不实现编排、新接口、数据库表或 provider 调用。
- Enable currently disabled mainnet writes or spend test assets. / 不启用当前关闭的主网写能力，也不消费测试资产。
- Treat raw provider/MCP tools as Gateway-approved capabilities. / 不把任意 provider/MCP tool 当作 Gateway 已批准能力。
- Define unbounded, indefinite or silently extensible agent authority. / 不定义无限额度、无限期限或可静默扩展的 agent 权限。
- Replace CA guardian verification, auction settlement, DAO lifecycle rules or chain consensus with Nyx approval. / 不用 Nyx 审批替代 CA guardian 验证、拍卖结算、DAO 生命周期规则或链共识。

## Users and Jobs / 用户与任务

| User | Job to be done | Success signal |
| --- | --- | --- |
| Wallet owner | Understand the complete outcome, maximum cost and irreversible effects before approving | One clear approval card for one bounded task |
| NyxID agent | Execute all allowed child actions without unnecessary prompts | Deterministic manifest and machine-readable next action |
| Gateway operator | Know what is running, implemented, disabled or missing | Every workflow has an evidence-backed status |
| Reviewer | Verify that fewer prompts do not widen authority | Reapproval and failure boundaries are explicit |
| Integrator | Identify the next curated Gateway capability to build | Gap and priority columns map to provider skills |

## Approval Options / 审批方案

| Option | Model | Benefit | Cost | Decision |
| --- | --- | --- | --- | --- |
| A | One human approval for every prepared transaction | Smallest authorization unit | Repeated prompts and poor task comprehension | Keep as compatibility fallback |
| B | One human approval for one immutable bounded workflow | Matches user intent while retaining child exactly-once dispatch | Requires parent manifest, child binding and recovery state | **Recommended default** |
| C | Standing policy for repeated actions | Lowest friction for recurring tasks | Largest abuse and drift surface | Future opt-in only; never inferred |

## Capability Status Vocabulary / 能力状态词汇

| Status | Meaning |
| --- | --- |
| `RUNNING` | Verified on the currently running local service, not merely present in source |
| `IMPLEMENTED_DEFAULT_OFF` | Curated code and tests exist, but production/live write configuration is disabled or external authority is missing |
| `IMPLEMENTED_READ_ONLY` | Curated read behavior exists and cannot create a chain side effect |
| `GENERIC_ONLY` | A generic allowlisted contract write could technically call it, but there is no domain workflow contract |
| `SKILL_AVAILABLE` | A fixed official skill package exposes the primitive, but Gateway does not curate it |
| `PLANNED` | Product contract is defined but no implementation exists |
| `OUT_OF_SCOPE` | Intentionally excluded because it violates security or product boundaries |
| `BLOCKED_EXTERNAL` | Code exists but live proof needs funds, permissions, assets or provider availability outside the repository |

## Functional Requirements / 功能需求

| ID | Status | Requirement / 需求 |
| --- | --- | --- |
| FR-001 | Confirmed | Catalog all 65 current-code operationIds exactly once and map each to a user workflow or platform operation. / 65 个 operationId 必须逐一且只映射一次。 |
| FR-002 | Confirmed | Separate the legacy running service surface from the clean current-code surface. / 分开标记旧运行实例与当前干净代码库。 |
| FR-003 | Confirmed | Cover the fixed skill set: aelf node, AelfScan, Portkey EOA, Portkey CA, Awaken, eForest and TomorrowDAO. / 覆盖 7 个固定版本 skill。 |
| FR-004 | Confirmed | Include wallet lifecycle, transfer, contract, Awaken, NFT, SEED/Token creation, DAO, CA, explorer and operational workflows. / 覆盖已知主要业务域。 |
| FR-005 | Confirmed | Record each workflow's current approval count and sequence, including prerequisites. / 记录当前审批次数、顺序及 prerequisite。 |
| FR-006 | Confirmed | Recommend an approval class for every write workflow: single-action, bounded composite, asynchronous/conditional or standing-policy. / 每个写工作流必须归入一种审批类型。 |
| FR-007 | Confirmed | State optimized human approval count separately from child transaction and signature count. / 分别记录人工审批、子交易与签名数量。 |
| FR-008 | Confirmed | Define the immutable workflow manifest fields needed to prove child authorization. / 定义不可变 workflow manifest 字段。 |
| FR-009 | Confirmed | Define domain-specific approval card fields for transfer, Awaken, NFT, Token creation, DAO, CA and generic contract actions. / 定义各业务审批卡片字段。 |
| FR-010 | Confirmed | Define universal and domain-specific reapproval triggers. / 定义通用与领域特定重新审批条件。 |
| FR-011 | Confirmed | Define partial-failure, restart, retry, expiry, cancellation and compensation behavior. / 定义部分失败与恢复语义。 |
| FR-012 | Confirmed | Identify workflows that cannot safely use one approval and explain why. / 标出不能安全一次审批的工作流及原因。 |
| FR-013 | Confirmed | Distinguish EOA, CA and unsupported wallet behavior for every write workflow. / 标记 EOA、CA 和不支持的钱包类型。 |
| FR-014 | Confirmed | Identify external prerequisites such as allowance, balance, SEED ownership, NFT ownership, DAO eligibility and guardian proof. / 标记外部前置条件。 |
| FR-015 | Confirmed | Provide an implementation priority based on user value, frequency, risk and current provider readiness. / 给出实施优先级。 |
| FR-016 | Confirmed | Link the catalog from the bilingual README without claiming planned behavior is shipped. / 在双语 README 中链接目录，且不把计划能力写成已上线。 |
| FR-017 | Confirmed | Give at least one optimized step-by-step interaction for every workflow family. / 每个工作流族至少提供一个优化交互步骤。 |
| FR-018 | Confirmed | Treat one approval as one one-time workflow request; it must not become a reusable unrestricted grant. / 一次审批是一次性工作流请求，不得变成无限授权。 |

## Non-functional Requirements / 非功能需求

| ID | Status | Requirement / 需求 |
| --- | --- | --- |
| NFR-001 | Confirmed | Requirement and operation coverage reports must be 100%; no public operation may be unmapped. |
| NFR-002 | Confirmed | Every capability-status claim must cite current source, live evidence or a fixed official package/source revision. |
| NFR-003 | Confirmed | Chinese and English readers must receive equivalent normative meaning. |
| NFR-004 | Confirmed | The document must contain zero private keys, tokens, passwords, local personal paths, private identifiers or raw signed transactions. |
| NFR-005 | Confirmed | Approval cards must use bounded summaries and never include raw provider payloads or generic unreviewed parameters. |
| NFR-006 | Confirmed | A reviewer must be able to determine approval count, child count, failure boundary and reapproval triggers for a workflow in under two minutes. |
| NFR-007 | Confirmed | Unknown provider behavior, dynamic targets or ambiguous recovery must fail closed and be labelled explicitly. |
| NFR-008 | Confirmed | The catalog must use stable workflow IDs so implementation and tests can reference entries without relying on prose titles. |

## Constraints / 约束

| ID | Status | Constraint / 约束 |
| --- | --- | --- |
| C-001 | Confirmed | This mission changes documentation and planning artifacts only. |
| C-002 | Confirmed | Existing child writes retain `prepare -> authorization check -> send` and send accepts immutable identifiers only. |
| C-003 | Confirmed | Existing exactly-once dispatch remains per child transaction. |
| C-004 | Confirmed | NyxID remains a human decision channel, never a signer or broadcaster. |
| C-005 | Confirmed | Mainnet write flags and provider allowlists remain authoritative. |
| C-006 | Confirmed | One workflow approval cannot authorize a different chain, wallet, recipient, contract, method, asset or economic bound. |
| C-007 | Confirmed | Quote-driven workflows must expire no later than the bound quote or workflow deadline. |
| C-008 | Confirmed | Auctions, cross-chain finality, DAO timelocks and guardian processes may require staged approval when future effects are unknowable. |
| C-009 | Confirmed | Generic contract writes never inherit a broad DApp approval merely because they use the same contract. |
| C-010 | Confirmed | Provider skill availability is evidence of a primitive, not evidence that Gateway safely exposes it. |

## Deliverables / 交付物

**Iteration mode**: mission-specific gap filling. / 针对当前任务的缺口补齐。

**Selected Divio types**: reference, explanation and how-to. A tutorial is deferred because this mission defines behavior but does not ship the orchestrator. / 选择 reference、explanation 与 how-to；由于本 Mission 不实现 orchestrator，tutorial 延后。

**Generator**: none. Markdown is authored from checked source and validated against the runtime catalog. / 不使用文档生成器，Markdown 以已检查源码为依据，并与 runtime catalog 对照验证。

1. `docs/workflow-approval-catalog.md` - bilingual reference catalog, capability status and 65/65 operation mapping.
2. `docs/workflow-approval-model.md` - bilingual explanation of bounded task authorization, manifests and recovery.
3. `docs/workflow-interaction-guide.md` - bilingual current-versus-optimized interaction flows.
4. `kitty-specs/12-workflow-approval-catalog-01KZ8FBB/research.md` - source decisions and evidence summary.
5. `kitty-specs/12-workflow-approval-catalog-01KZ8FBB/research/source-register.csv` - fixed sources and revisions.
6. README links in both language entry points.
7. Coverage and secret-scan evidence.

## Acceptance Criteria / 验收标准

- All 65 operationIds are mapped exactly once.
- Every known write workflow has current and optimized approval counts.
- Every composite workflow has a bounded manifest and explicit reapproval triggers.
- Running, implemented-default-off, generic-only, skill-available and planned statuses are never conflated.
- Awaken allowance+swap and SEED purchase+create+issue demonstrate one bounded approval with multiple exactly-once children.
- Auction, cross-chain and long-lived governance examples demonstrate staged approval where one prompt is unsafe.
- A second reviewer finds no unsupported capability claim, secret exposure or approval downgrade.
- `pnpm secret:scan`, Markdown/link checks available in the repository and Spec Kitty documentation validation pass.

## Risks and Mitigations / 风险与缓解

| Risk | Mitigation |
| --- | --- |
| Official skill package is broader than Gateway | Preserve `SKILL_AVAILABLE` versus Gateway status columns |
| Legacy service is mistaken for current source | Keep a dedicated running-instance column and evidence timestamp |
| Fewer prompts silently widen authority | Require immutable manifest hash, exact targets and economic caps |
| Dynamic quote or auction drifts | Expire or stage approval; never auto-expand bounds |
| Partial completion causes duplicate effects | Child-level exactly-once keys and persisted workflow state |
| Bilingual docs drift | Keep normative tables shared and translate explanatory prose section by section |

## Metrics / 指标

- North Star: `bounded_workflow_completion_without_unplanned_reapproval_rate`.
- Guardrails: `unauthorized_child_dispatch_total = 0`, `workflow_manifest_mismatch_total = 0`, `duplicate_onchain_effect_total = 0`.
- Documentation: `operation_mapping_coverage = 65/65`, `write_workflow_reapproval_rules_coverage = 100%`, `secret_findings = 0`.

## Dependencies / 依赖

- Mission 11 NyxID Mobile approval provider and projection contract.
- Current Gateway source and v0.3.0 live evidence.
- Fixed versions from the official aelf Skills Hub catalog.
- External DApp contracts, quotes, permissions and chain state remain runtime dependencies, not documentation assumptions.

## Rollback / 回滚

Documentation changes can be reverted without database or runtime rollback. If later implementation cannot satisfy a catalog entry, mark it `PLANNED` or `SKILL_AVAILABLE`; never weaken authorization semantics or rewrite history to claim it shipped.
