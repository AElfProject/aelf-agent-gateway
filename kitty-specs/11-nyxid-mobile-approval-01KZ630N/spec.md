# Feature Specification: 11. NyxID Mobile Approval Integration

**Mission ID**: `01KZ630NHGZN3ZSWXBR9M15MES`  
**Mission Type**: software-dev  
**Status**: Confirmed - ready for research and planning  
**Created**: 2026-08-04  
**Source**: Product-owner request to make NyxID Mobile Push the default optional approval channel  
**Mission Target Branch**: `codex/11-nyxid-mobile-approval`  
**Planning Base**: `codex/10-v0-3-0-agent-defi-dao-nft`  
**Coordination Branch**: `kitty/mission-11-nyxid-mobile-approval-01KZ630N`

## Intent Summary / 意图摘要

本 mission 只修改 aelf Agent Gateway，不修改或 fork NyxID。Gateway 将使用 NyxID 已有的 Tool Approval API、Mobile Push、Web Console 与 approval status API，把所有受治理写操作的现有本地 approval 关联到 NyxID approval request。用户在手机批准后，Gateway 才允许同一 owner 的 agent 使用原 `prepareId` 调用 send；手机批准本身不自动签名或广播。

This mission changes only aelf Agent Gateway and does not modify or fork NyxID. The Gateway will use NyxID's existing Tool Approval API, Mobile Push, Web Console, and approval status API to correlate every governed write's existing local approval with a NyxID approval request. After the user approves on mobile, the same owner's agent may call send with the original `prepareId`; mobile approval never signs or broadcasts by itself.

Primary actor 是在本地部署 Gateway、已登录 NyxID Mobile 和专用 NyxID CLI profile 的单一 wallet owner。Trigger 是该 owner 的 agent 完成任意受治理 write prepare。Desired outcome 是手机展示由 Gateway 从 immutable intent 生成的脱敏摘要，用户 Approve/Deny 后 Gateway 可靠同步决定，同时保留 exactly-once dispatch、owner isolation 和 secret redaction。

The primary actor is a single wallet owner who runs a local Gateway and is signed in to both NyxID Mobile and a dedicated NyxID CLI profile. The trigger is completion of any governed write prepare by that owner's agent. The desired outcome is a sanitized mobile summary projected by the Gateway from the immutable intent, reliable synchronization of Approve or Deny, and preservation of exactly-once dispatch, owner isolation, and secret redaction.

关键 invariant 是：NyxID 只是 human decision channel，不是 signer 或 transaction builder；每个 external decision 必须绑定 exact owner、`approvalId`、typed `ApprovalSubject`、approval binding hash 和 expiry。当前交易写入使用 `TX_INTENT` subject，其 `subjectId` 等于原 `prepareId`；`authorizationHash` 是对 subject type/id、operation、immutable payload hash、projection version 与 projection hash 的 canonical SHA-256，而不是仅复制 payload hash。NyxID 无法验证、不可达、账号不匹配或状态不明确时不得进入 signer。

The key invariant is that NyxID is only the human decision channel, never the signer or transaction builder. Every external decision is bound to the exact owner, `approvalId`, typed `ApprovalSubject`, approval binding hash, and expiry. Current governed writes use a `TX_INTENT` subject whose `subjectId` is the original `prepareId`; its `authorizationHash` is the canonical SHA-256 over subject type/id, operation, immutable payload hash, projection version, and projection hash, rather than a copy of the payload hash. An unverifiable, unreachable, mismatched, or ambiguous NyxID state must never reach the signer.

## Users and Jobs To Be Done / 用户与任务

| Actor | Job / 任务 | Success Outcome / 成功结果 |
| --- | --- | --- |
| Local wallet owner | 让 AI 发起写操作，但在手机上检查并批准具体行为 | 手机上能辨认 operation、金额/资产、目标、链、费用、风险、expiry 和 payload hash；拒绝后不签名 |
| NyxID agent | 发起 prepare，等待 owner 决定，再使用同一 `prepareId` 调用 send | Agent 无法决定 approval、替换 payload 或接触 token/private key/signed bytes |
| Gateway operator | 选择默认 NyxID 或显式 local provider，诊断登录、Push 和 poller 状态 | 配置错误明确 fail closed；read-only 能力不因审批 provider 故障而中断 |
| Reviewer | 证明外部审批不会绕过 durable dispatch 或泄漏 secret | owner mismatch、crash window、duplicate delivery、status ambiguity 与 redaction tests 全部通过 |

## Product Options and Decision / 方案比较与结论

| Option | Benefits / 优点 | Costs and Risks / 成本与风险 | Decision |
| --- | --- | --- | --- |
| NyxID service-level proxy approval only | 几乎不改 Gateway；NyxID 自动阻塞 proxy call | send body 只有 `prepareId`，Mobile 无法看到可信的 5 ELF/recipient/fee 摘要；Gateway 也拿不到 signed approval attestation | Rejected |
| Gateway-owned NyxID Approval Adapter | Mobile 显示 Gateway 生成的 immutable summary；可绑定现有 approval state machine | 需要专用 human session token source、durable correlation、poller 和 crash recovery | Selected |
| Modify NyxID for delegated `approval:create` and idempotency | 多用户与跨实例模型最干净 | 用户明确禁止修改 NyxID；跨仓库发布依赖不可控 | Out of scope |

## Scope / 范围

### Included / 纳入

- 新增 configurable Approval Provider boundary：`nyxid` 与 `local`。
- `nyxid` 是默认 provider；`local` 必须显式配置。
- 使用专用 NyxID CLI profile 的 access/refresh token files 调用现有 hosted 或 self-hosted NyxID API。
- 在现有 approval 与 immutable intent transaction 中新增 durable external approval delivery/correlation record。
- 引入 provider-independent `ApprovalSubject` contract；本 mission 只执行 `TX_INTENT` subject，并为后续 bounded Workflow Manifest 保留 fail-closed extension point。
- 支持当前全部 governed write families：EOA transfer、contract write、CA operations、Awaken swap、TomorrowDAO proposal/vote 与 NFT lifecycle writes。
- Mobile Push 为默认必需 notification capability；同一 NyxID approval 也可在 Web Console/Telegram 决定。
- 同步 inline delivery、background delivery/recovery poller、send-time status refresh 与 readiness/doctor。
- 保留 local HTML/JSON approval 作为 explicit fallback；NyxID mode 禁止本地决定。
- 更新 OpenAPI optional fields、README/README_EN、Operator Guide、security/completion review 与 sanitized live evidence。

### Deferred or excluded / 延后或排除

- 修改 NyxID backend、mobile app、API schema、scope 或 idempotency contract。
- Lark/Feishu approval notification adapter。
- 多 owner token vault、organization-admin fan-out 或 SaaS approval broker。
- 分布式多主机共享/轮换 NyxID refresh token；首期支持单机 deployment 和同机 Gateway instances。
- Mobile Approve 后自动广播；agent 仍须显式调用 send。
- NyxID grant mode、always approve、long-lived transaction authorization 或 policy auto-approval。
- 在 Gateway DB、audit、logs、OpenAPI examples 或 API responses 中存储/显示 NyxID access/refresh token。
- 新增 raw transaction、generic tool arguments、arbitrary contract calls 或任何 wallet secret surface。

## Canonical Workflows / 标准流程

### 1. Setup and readiness / 配置与就绪

1. Operator 使用独立 profile 登录与 Mobile 相同的 NyxID owner account，例如 `nyxid login --profile aelf-gateway-approval`。
2. Gateway 从 explicit profile directory 读取 `base_url`、`access_token`、`refresh_token` 和 `user_id`；目录必须为 owner-only，token files 必须为 `0600` 或更严格。
3. Gateway 向 NyxID 验证 session、notification settings、`push_enabled` 和至少一个 registered device；不得打印 token 或 device token。
4. Profile access-token `sub` 成为该 local deployment 的 external approval owner。Prepare identity `sub` 不一致时，write fail closed。
5. Readiness 分别报告 provider、session、push device、delivery worker 和 decision poller；read-only Gateway operations 保持可用。

### 2. Prepare and Mobile delivery / 准备与手机推送

1. Agent 调用任意现有 `*/prepare`，Gateway 完成 schema、policy、wallet、chain、fee/quote 与 immutable payload checks。
2. Gateway 在同一 DB transaction 中创建/复用 intent、local approval 和 external approval delivery row；unique keys 防止同一 approval 被两个 Gateway instances 同时派发。
3. Gateway 使用 allowlisted projector 从 immutable public preview 生成 canonical NyxID tool arguments。不得直接序列化完整 request、intent 或 provider payload。
4. Gateway 使用 `tool_name` 表达 exact curated operation，使用 persisted `ApprovalSubject.subjectId` 作为 `tool_call_id`，固定 `approval_mode=per_request` 与 `is_destructive=true`；当前 `TX_INTENT.subjectId` 即 `prepareId`。
5. Commit 后 bounded delivery 尝试创建 NyxID request。成功后持久化 `nyxRequestId`、external expiry、status 和 delivery evidence；Mobile Push/Web Console 随即显示审批。
6. NyxID create timeout/5xx/401 后，prepare 不得假装 approval ready。相同 `idempotencyKey` 的 retriable call 必须恢复同一 intent 和 delivery。

### 3. Decision and send / 决策与发送

1. Owner 在 NyxID Mobile、Web Console 或 Telegram 查看详情并 Approve/Deny。
2. Background poller 使用 exact `nyxRequestId` 查询状态；Gateway 将 `approved/rejected/expired` 单向映射到 terminal local approval transition。
3. Agent 查询现有 approval endpoint，看到 channel、delivery state、external expiry 和 final decision；access token 或 raw Nyx response 不回显。
4. Agent 调用现有 `*/send` 且 body 仍只含 `prepareId`。
5. Send 在 durable dispatch claim 前执行 bounded external status refresh。只有 owner、payload hash、expiry 和 Nyx decision 全部匹配且 local approval 已 APPROVED 才可继续。
6. Worker 签名、journal、submit 和 reconcile 流程保持不变；NyxID 不接收 private key 或 signed transaction。

### 4. Crash and ambiguity recovery / 崩溃与不确定状态恢复

1. Delivery row 在 external call 前原子 claim，带 lease owner 与 expiry；并发实例只有一个 claimant。
2. 如果进程在 Nyx create 成功但 `nyxRequestId` 持久化前崩溃，恢复器使用 exact owner 与 persisted `tool_call_id=subjectId` 扫描 bounded pending/history pages；当前交易 subject 的 ID 即 `prepareId`。
3. 找到唯一匹配请求时恢复 correlation；零匹配时 lease 到期后重试 create；多个匹配时标记 `AMBIGUOUS` 并阻止 send，等待 operator 处理。
4. Nyx status timeout 或未知值保持 local approval pending/unknown，不映射为 approved。
5. Gateway expiry 与 Nyx expiry 取更早者；任一侧过期都阻止签名。

### 5. Explicit local fallback / 显式本地回退

1. Operator 设置 `GATEWAY_APPROVAL_PROVIDER=local` 并重启。
2. 新 prepare 使用现有 local HTML/JSON approval；existing Nyx-correlated approvals 保留原 provider binding，不可被 local route 批准。
3. 切换 provider 前停止接受新 writes，并等待 delivery/dispatch claims 无在途记录。
4. Provider 切换不删除 intent、approval、external correlation、audit 或 wallet data。

## Domain Language / 领域语言

| Term | Canonical Meaning / 规范含义 |
| --- | --- |
| Approval Provider | 决定 human approval 从 NyxID 还是 local UI 获得的 Gateway boundary；不是 signer provider |
| External approval delivery | Durable record that correlates one local `approvalId` with one NyxID request and its delivery/status lifecycle |
| Public approval projection | 从 immutable intent 中按 operation allowlist 生成的脱敏、有限、可显示摘要；不是原始 intent dump |
| Approval owner | NyxID CLI profile access-token 的 verified `sub`，必须等于 incoming verified NyxID identity `sub` |
| Decision channel | NyxID mobile, web, or telegram that recorded the decision; all map to the same Nyx request |
| Delivery ambiguity | Gateway cannot prove whether zero, one, or multiple Nyx requests correspond to a local approval after a crash |
| Explicit fallback | Operator deliberately selects `local`; Nyx failure never silently causes fallback |
| Send-time refresh | Final bounded status query before durable dispatch claim; not a request to approve or recreate an approval |

## User Scenarios and Acceptance / 用户场景与验收

### Scenario A: Mobile approval succeeds

Given the configured NyxID profile belongs to the verified wallet owner and Push is ready, when the owner's agent prepares a 0.01 ELF tDVV transfer, then the owner receives one recognizable approval in NyxID Mobile, approves it, and the agent can send only the original `prepareId`. The resulting transaction is signed and submitted once.

当 profile、owner 与 Push 均 ready 时，owner 的 agent prepare 一笔 0.01 ELF tDVV transfer，手机收到一条可辨认审批。Owner 批准后，agent 只能使用原 `prepareId` send，最终只签名和提交一次。

### Scenario B: Mobile denial or expiry blocks signing

Given a pending governed write, when the owner denies it or the Nyx/Gateway deadline expires, then every send attempt returns a terminal non-retriable approval error and signer/broadcaster call counts remain zero.

### Scenario C: NyxID is unavailable

Given NyxID is the bound provider, when create, refresh, or status calls time out or return an unauthorized/invalid response, then the write remains unsendable, the response includes a Trace ID and safe remediation, and read-only Gateway operations remain available. The Gateway never switches to local approval automatically.

### Scenario D: Crash after external creation

Given NyxID created a request but the Gateway crashed before saving the external ID, when the Gateway restarts, then it recovers the unique request by owner plus `prepareId`, presents the same decision state, and does not create a second active approval. Multiple matches are quarantined and block send.

### Scenario E: Explicit local fallback

Given the operator deliberately selects `local` before creating a new prepare, when the local owner approves through the existing local flow, then send behaves exactly as before. A previously Nyx-bound approval cannot be approved through the local route after the configuration switch.

### Edge Cases / 边界场景

- Mobile app is installed but Push is disabled at OS or NyxID account level.
- The profile has a valid access token but missing, expired, reused, or unreadable refresh token.
- Access and refresh files are updated between read and use or have different owners/permissions.
- Gateway and NyxID expiry differ; the earlier deadline wins.
- Owner approves at the same instant Gateway expiry is committed.
- Owner approves in Web Console while Mobile still shows a stale pending notification.
- Poller observes timeout after NyxID recorded approval; send-time refresh must recover without guessing.
- Two Gateway processes claim the same delivery or refresh the same profile concurrently.
- A prepare retry arrives after external creation but before correlation persistence.
- A malicious agent submits external request IDs, summaries, provider fields, or mutable send payloads.
- An operation has no safe allowlisted display projection; write readiness for that operation must be blocked.
- Provider configuration changes while existing local and Nyx approvals remain pending.

## Key Entities / 关键实体

| Entity | Meaning and invariant |
| --- | --- |
| Approval Subject | Closed typed authorization target with immutable `subjectId` and `authorizationHash`; Mission 11 executes `TX_INTENT`, while unknown/unsupported kinds fail closed |
| Local Approval | Existing owner-scoped human decision record bound to one Approval Subject; current records remain bound to one immutable intent and `prepareId` |
| External Approval Delivery | Durable lifecycle and correlation between one Local Approval and one NyxID request |
| Approval Projection | Bounded public representation whose digest is bound to the immutable intent |
| NyxID Approval Session | Dedicated local owner session used only to create/read external approvals and notification readiness |
| Delivery Lease | Time-bounded single-claim ownership used to serialize create/recover/poll work |
| Approval Decision Evidence | External request ID, terminal status, decision channel/time and correlation hashes; never an auth token |

## Functional Requirements / 功能需求

| ID | Status | Requirement / 需求 | Acceptance Criteria / 验收标准 |
| --- | --- | --- | --- |
| FR-001 | Confirmed | Add an `ApprovalProvider` abstraction with `nyxid` and `local` implementations, separate from intent, signer, and dispatch services. | Architecture tests show routes/services depend on the provider interface and no Nyx API logic enters signer/worker modules. |
| FR-002 | Confirmed | `GATEWAY_APPROVAL_PROVIDER` accepts only `nyxid` or `local` and defaults to `nyxid`. | Missing value selects NyxID; unknown values fail startup; local fallback requires explicit configuration. |
| FR-003 | Confirmed | NyxID provider must use an operator-selected dedicated CLI profile directory and existing NyxID access/refresh session. | Startup rejects missing, symlinked, group/world-readable, malformed, or owner-mismatched token files; token values are never persisted by Gateway storage. |
| FR-004 | Confirmed | Access-token refresh must use NyxID's existing `/api/v1/auth/refresh`, rotate token files atomically, and serialize refresh attempts. | Expired access token plus valid refresh token recovers once; concurrent refreshes do not corrupt files; invalid refresh marks readiness degraded and writes fail closed. |
| FR-005 | Confirmed | Every NyxID-mode prepare must bind the authenticated Gateway owner to the profile token `sub`. | Wrong owner is rejected before external request creation; forged headers and unverified JWTs cannot select another profile. |
| FR-006 | Confirmed | Intent, local approval, and external delivery row must be created/reused atomically. | Transaction failpoints leave all three committed or none; duplicate/concurrent prepare returns one logical approval and delivery. |
| FR-007 | Confirmed | External delivery uses NyxID's existing `POST /api/v1/approvals/requests` without requiring any NyxID modification. | Provider-contract tests match current request/response fields and reject assumptions about delegated create, grants, callbacks, or new Nyx headers. |
| FR-008 | Confirmed | Nyx tool approvals must be per-request and bind `tool_call_id` to the exact persisted `ApprovalSubject.subjectId`; current governed writes use `subjectType=TX_INTENT`, `subjectId=prepareId`, and an `authorizationHash` computed from the subject, operation, immutable payload hash, projection version, and projection hash. | `approval_mode` cannot become grant; unknown subject kinds fail closed; mutating any common or operation-specific projection evidence invalidates the binding; recovery and status checks reject mismatched subject IDs or authorization hashes. |
| FR-009 | Confirmed | A per-operation allowlisted projector must build canonical mobile summaries from immutable stored data. | Transfer, contract, CA, swap, DAO, and NFT fixtures expose only approved public fields and include operation, chain, risk, expiry, payload hash, and relevant human-readable value/target evidence. |
| FR-010 | Confirmed | Memo/content, provider payload, arbitrary params, raw request body, guardian proof, verification code, auth headers, wallet secrets, and signed bytes must never be sent to NyxID. | Redaction and forbidden-field scans cover captured outbound requests for every governed write family. |
| FR-011 | Confirmed | External delivery must be durable, leased, retryable, and single-claim across SQLite/Postgres instances. | Two concurrent instances create or recover one active correlation for the same approval under normal execution. |
| FR-012 | Confirmed | Recovery must reconcile the crash window after Nyx create and before local correlation persistence using exact owner plus `tool_call_id`. | Injected crash test recovers the existing request; multiple matches become `AMBIGUOUS` and never authorize send. |
| FR-013 | Confirmed | Successful external creation persists `nyxRequestId`, external expiry, last status, attempts, timestamps, and sanitized error class. | Gateway DB contains correlation metadata but no token, raw Nyx body, device token, or tool arguments beyond the local canonical projection/hash. |
| FR-014 | Confirmed | Background polling must map Nyx `pending`, `approved`, `rejected`, and `expired` to monotonic local transitions. | Approved cannot revert; rejected/expired cannot become approved; unknown or malformed statuses remain fail-closed. |
| FR-015 | Confirmed | Every send must perform a bounded decision refresh before durable dispatch claim when its approval provider is NyxID. | Stale local `PENDING` can become `APPROVED`; timeout/401/owner mismatch/ambiguous state cannot reach signer or dispatch claim. |
| FR-016 | Confirmed | NyxID mode must reject local HTML/JSON approval decisions for Nyx-bound approvals. | Agent or browser calls to local decide routes return a stable provider-managed error and create no approval transition. |
| FR-017 | Confirmed | Local mode must preserve current approval behavior for approvals created under local provider binding. | Existing local approval contract tests pass; switching the global provider cannot change provider binding of an existing approval. |
| FR-018 | Confirmed | Public approval responses may add optional provider, delivery status, external expiry, and safe approval URL fields without changing existing required fields. | Existing clients remain schema-compatible; URLs contain no bearer token or one-time secret. |
| FR-019 | Confirmed | All current governed write families must use the same provider boundary; partial coverage must not report ready. | Exact inventory test proves every prepare path creates provider-bound approval metadata and every send path enforces it. |
| FR-020 | Confirmed | Readiness and doctor must report Nyx API reachability, profile ownership, token refreshability, push settings/device, delivery worker, poller, and ambiguous counts. | Missing Push/device or dead session marks write readiness degraded while health, docs, and read APIs remain usable. |
| FR-021 | Confirmed | Nyx failures must use stable errors with Trace ID and retry guidance, without silent fallback. | Contract tests cover unavailable, timeout, unauthorized, owner mismatch, expired, rejected, and ambiguous cases. |
| FR-022 | Confirmed | Audit must record provider, local/external approval IDs, decision channel, status and trace correlation without secret payloads. | Operator can correlate prepare, mobile decision and send; audit export remains redacted and bounded. |
| FR-023 | Confirmed | Existing send bodies remain `{prepareId}` with `additionalProperties:false`; no agent-provided approval summary is accepted. | OpenAPI and mutation tests reject amount/address/preview/external decision fields on send. |
| FR-024 | Confirmed | Existing exact NyxID catalog operation count and operation IDs remain unchanged unless generated documentation proves a compatibility-preserving reason. | Catalog test remains exact and no Nyx management/token operation is exposed to agents. |
| FR-025 | Confirmed | Bilingual setup, migration, doctor, mobile acceptance, local fallback, incident and rollback documentation must ship with implementation. | A fresh local deployment can follow docs without putting tokens or real wallet identifiers into checked-in files. |
| FR-026 | Confirmed | The emergency `GATEWAY_WRITE_MODE` guard must block every current mutation, including Awaken, DAO and NFT prepare/send routes. | An exact route-inventory integration test proves disabled mode returns `WRITES_DISABLED` for all 31 current mutation routes while reads remain available. |
| FR-027 | Confirmed | Approval API and local UI summaries must use the same closed, operation-specific projection registry as Mobile delivery. | All 16 governed operations render typed public evidence; unknown or unprojectable operations fail closed and never fall back to transfer-shaped output. |

## Non-Functional Requirements / 非功能需求

| ID | Status | Requirement / 需求 | Measurement / 度量 |
| --- | --- | --- | --- |
| NFR-001 | Confirmed | Unauthorized signing must remain zero. | `unauthorized_sign_total=0`; every negative approval matrix proves signer and broadcaster call counts remain zero. |
| NFR-002 | Confirmed | Duplicate on-chain effect must remain zero. | Existing 100-concurrent-send and five-crash-stage suites pass unchanged after Nyx approval. |
| NFR-003 | Confirmed | Approval correlation ambiguity must never be treated as approval. | `approval_ambiguous_total` may alert but every ambiguous fixture blocks send; release target is zero unresolved rows. |
| NFR-004 | Confirmed | Secrets must remain absent from all observable surfaces. | Access/refresh/device tokens, Authorization headers, wallet secrets and signed bytes have zero findings across API/DB/log/audit/docs/test artifacts. |
| NFR-005 | Confirmed | External calls must be bounded. | Connect plus response timeout defaults to at most 5 seconds; poll interval defaults to 5-10 seconds with exponential backoff and jitter after failures. |
| NFR-006 | Confirmed | Mobile decision propagation must be timely under healthy conditions. | 95% of approved test decisions become locally observable within 10 seconds; send-time refresh removes dependence on background lag. |
| NFR-007 | Confirmed | Token file mutation must be crash-safe. | Atomic write, fsync/rename and permission tests show no partial token file after process termination. |
| NFR-008 | Confirmed | Provider failure must not impair reads. | Nyx outage leaves health/docs and all read-only catalog operations available; only prepare/approval/send readiness degrades. |
| NFR-009 | Confirmed | Owner isolation must apply to external IDs and status reads. | Cross-owner request IDs, profile subjects and approval IDs fail before state transition or provider response disclosure. |
| NFR-010 | Confirmed | New sensitive modules must meet strict coverage. | Approval provider/session/redaction/delivery modules reach at least 95% lines and 90% branches; global gates remain 85%/80%. |
| NFR-011 | Confirmed | Retry load must be controlled. | Pollers use leases, bounded batches and circuit breaking; 1,000 pending rows do not create unbounded concurrency or tight loops. |
| NFR-012 | Confirmed | Public behavior and docs must remain synchronized. | OpenAPI, generated README tables, operator guide, security review and completion audit pass sync checks in the same mission. |

## Configuration Contract / 配置契约

| Variable | Default | Purpose and rule |
| --- | --- | --- |
| `GATEWAY_APPROVAL_PROVIDER` | `nyxid` | `nyxid` or `local`; no automatic fallback |
| `NYXID_APPROVAL_BASE_URL` | profile `base_url` | Explicit override must match expected HTTPS/localhost policy |
| `NYXID_APPROVAL_PROFILE_DIR` | `~/.nyxid/profiles/aelf-gateway-approval` | Dedicated profile directory; symlinks and weak permissions rejected |
| `NYXID_APPROVAL_REQUIRE_PUSH` | `true` | Require push enabled plus at least one device before write readiness |
| `NYXID_APPROVAL_TIMEOUT_MS` | `5000` | Per-call timeout within bounded range |
| `NYXID_APPROVAL_POLL_INTERVAL_MS` | `5000` | Healthy pending status cadence |
| `NYXID_APPROVAL_POLL_BATCH_SIZE` | `50` | Bounded leased poll batch |
| `NYXID_APPROVAL_RECOVERY_PAGE_LIMIT` | `5` | Bounded history scan after uncertain create |
| `NYXID_APPROVAL_CIRCUIT_FAILURE_THRESHOLD` | `5` | Consecutive failures before opening circuit |
| `NYXID_APPROVAL_CIRCUIT_OPEN_MS` | `30000` | Circuit-open duration before probe |

## External Contract Assumptions / 外部契约假设

- NyxID Tool Approval create is currently a human-only endpoint. Delegation tokens, agent API keys and service-account tokens cannot create requests.
- A dedicated NyxID user access token may create a tool approval for its own `sub`; its matching refresh token may rotate through the existing refresh endpoint.
- NyxID status polling returns `pending`, `approved`, `rejected`, or `expired` and is scoped to the original caller/owner.
- Tool Approval create has no caller-supplied idempotency contract and creates unique requests. Gateway must recover via `tool_call_id` and must treat multiple matches as ambiguous.
- Tool arguments may be stored and rendered by NyxID. Gateway must send only a bounded public projection.
- NyxID request expiry is controlled by existing user notification settings. Gateway cannot extend it per request and must honor the earlier external/local expiry.
- Mobile Push availability requires the same account to have push enabled and at least one registered NyxID Mobile device.

## Constraints / 约束

| ID | Status | Constraint / 约束 |
| --- | --- | --- |
| C-001 | Confirmed | This mission may change only the aelf Agent Gateway repository; NyxID code, hosted API, mobile app and contracts remain unchanged. |
| C-002 | Confirmed | Existing governed writes retain `prepare -> human approval -> send`; send accepts only immutable `prepareId`. |
| C-003 | Confirmed | NyxID is a decision channel only and never receives wallet secrets, signer inputs or signed transaction bytes. |
| C-004 | Confirmed | The selected NyxID Tool Approval create endpoint requires a human access session; delegated, agent-key and service-account create are not assumed. |
| C-005 | Confirmed | Initial NyxID mode supports one verified owner per local deployment and requires a dedicated CLI profile for that owner. |
| C-006 | Confirmed | Approval mode is always per-request; grant or reusable authorization is forbidden for governed writes. |
| C-007 | Confirmed | NyxID failure, missing Push readiness or unverifiable status must never silently fall back to local approval. |
| C-008 | Confirmed | Existing approvals retain the provider selected at creation; configuration changes apply only to new approvals. |
| C-009 | Confirmed | Database changes are expand-only and preserve existing approval/audit/intent records during rollback. |
| C-010 | Confirmed | No new NyxID management, token or generic tool operation is exposed in the agent-facing catalog. |
| C-011 | Confirmed | Mainnet write policy and existing per-domain feature flags remain unchanged by the approval-channel integration. |
| C-012 | Confirmed | Public documentation and test evidence contain only placeholders or sanitized public-chain identifiers. |

## Dependencies and Assumptions / 依赖与假设

- The operator has a NyxID account, can sign in to NyxID Mobile, and can create a dedicated local CLI profile for the same account.
- Hosted `https://nyx-api.chrono-ai.fun` or a self-hosted NyxID instance exposes the documented existing approval/session/notification APIs.
- The local machine can reach NyxID over an operator-approved HTTPS endpoint and can protect profile files with owner-only permissions.
- Existing Gateway approval and immutable preview records remain the source of truth for what is approved; NyxID renders a projection and records the human decision.
- A controlled tDVV EOA wallet and recipient remain available for a 0.01 ELF live acceptance transaction.
- Lark/Feishu approval is a separate future integration even though NyxID can connect to Lark as a service/channel.

## Risks and Mitigations / 风险与缓解

| Risk / 风险 | Impact | Mitigation / 缓解 |
| --- | --- | --- |
| Human access/refresh token is required because delegated create is forbidden | High operational sensitivity | Dedicated owner-only profile, token-source abstraction, strict permissions, memory-only access, atomic refresh and zero-output handling |
| Crash after Nyx create but before correlation persistence | Duplicate or orphaned mobile requests | Durable claim, deterministic subject-bound `tool_call_id`, bounded recovery scan, ambiguity quarantine and operator alert |
| Nyx tool arguments leak business/private content | High privacy exposure | Per-operation allowlist projector, no memo/raw params/provider payload, length caps and outbound redaction tests |
| Profile owner differs from incoming wallet owner | Critical cross-owner approval | Verify token `sub` against signed Nyx identity before create/status/send; fail closed |
| Push disabled or no device registered | User cannot make timely decision | Default readiness requires push; doctor prints remediation without device token; Web Console remains observable only when operator explicitly relaxes requirement |
| Nyx status poller is delayed or unavailable | Approval appears stuck | Send-time refresh, bounded retries/circuit, stable retriable status; never infer approval |
| Provider switch changes pending approval meaning | Approval bypass | Persist provider binding per approval; global config affects only newly created approvals |
| Shared profile used by CLI and Gateway refreshes concurrently | Session revocation or token-file race | Require dedicated profile, process/file lock, atomic pair rotation and operator guide warning |
| Local fallback lets an agent call decision API | Human-boundary weakness in fallback mode | Nyx is default; local is explicit and documented for private/dev operation; Nyx-bound approvals always reject local decisions |

## Success Metrics / 成功指标

| Metric | Target |
| --- | --- |
| `unauthorized_sign_total` | `0` |
| `duplicate_onchain_effect_total` | `0` |
| `approval_secret_findings_total` | `0` |
| `approval_ambiguous_unresolved_total` at release | `0` |
| Catalog readiness | Existing exact operation inventory unchanged and ready |
| Healthy approval propagation p95 | `<= 10s` |
| Nyx decision to send payload drift | `0` mismatches accepted |
| Live acceptance | One tDVV EOA transfer approved from NyxID Mobile, one denied case, one duplicate-send check |

## Milestones and Rough Cost / 里程碑与粗估

| Milestone | Outcome | Rough cost |
| --- | --- | --- |
| M0 Emergency write baseline | Exact global mutation guard and regression matrix | 0.5 engineer-day |
| M1 Contract and provider boundary | Config, schemas, adapter interfaces, fake Nyx contract | 1 engineer-day |
| M2 Durable delivery and session lifecycle | Migration, outbox, token refresh, crash recovery | 2 engineer-days |
| M3 Decision enforcement | Poller, send-time refresh, local decision blocking, audit/readiness | 1.5 engineer-days |
| M4 Verification and docs | Security/concurrency/Postgres tests, doctors, bilingual docs | 1.5 engineer-days |
| M5 Live acceptance | Mobile approve/deny and controlled tDVV transfer evidence | 0.5-1 engineer-day |

Total estimate: 6.5-7.5 engineer-days for one engineer, excluding external NyxID outage or App account recovery time.

## Definition of Done / 完成定义

- Spec Kitty specify -> research -> plan -> tasks -> implement/review -> accept completes; each WP has at least one implementation commit.
- No NyxID repository, API contract, mobile application or hosted configuration code is modified by this mission.
- Test-first black-box acceptance covers prepare -> Mobile Push -> decision -> send for approve, deny, expiry, outage, owner mismatch and crash recovery.
- Every current governed write family is either provider-bound and tested or explicitly blocks readiness; there is no silent partial integration.
- `GATEWAY_WRITE_MODE=disabled` centrally blocks every wallet, CA, approval, transfer, contract, Awaken, DAO and NFT mutation; per-domain flags are not treated as a replacement kill switch.
- Local/API and Mobile approval views use the same typed projection evidence; no DApp operation can be represented by the legacy transfer fallback.
- Existing build, lint, full/contract/security/provider-contract/exact-catalog/coverage/Postgres/dependency/load gates pass.
- README/README_EN, Operator Guide, OpenAPI, security review, completion audit, doctor and live checklist describe the same default/fallback behavior.
- Sanitized live evidence proves one Mobile-approved tDVV transfer, one denial, and duplicate send with no secret disclosure.
- Rollback to `GATEWAY_APPROVAL_PROVIDER=local` is documented, tested, and does not delete or reinterpret existing approvals.
