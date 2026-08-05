---
work_package_id: WP01
title: Approval Provider Contracts and Projections
dependencies:
- WP08
requirement_refs:
- FR-001
- FR-002
- FR-008
- FR-009
- FR-010
- FR-019
- FR-023
- FR-024
- FR-027
- NFR-004
- NFR-009
- NFR-010
- C-001
- C-003
- C-006
- C-010
tracker_refs: []
planning_base_branch: codex/11-nyxid-mobile-approval
merge_target_branch: codex/11-nyxid-mobile-approval
branch_strategy: Planning artifacts for this mission were generated on codex/11-nyxid-mobile-approval. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/11-nyxid-mobile-approval unless the human explicitly redirects the landing branch.
subtasks:
- T001
- T002
- T003
- T004
- T005
agent: "codex:codex-auto-review:reviewer-renata:reviewer"
history: []
agent_profile: node-norris
authoritative_surface: src/domain/
create_intent:
- src/config/approval-provider.ts
- src/domain/approval-provider.ts
- src/domain/approval-projection.ts
- tests/unit/approval-provider-config.test.ts
- tests/unit/approval-projection.test.ts
- tests/contract/approval-provider-contract.test.ts
execution_mode: code_change
owned_files:
- src/config/approval-provider.ts
- src/domain/approval-provider.ts
- src/domain/approval-projection.ts
- tests/unit/approval-provider-config.test.ts
- tests/unit/approval-projection.test.ts
- tests/contract/approval-provider-contract.test.ts
role: implementer
tags: []
shell_pid: "82955"
---

# WP01: Approval Provider Contracts and Projections

## ⚡ Do This First: Load Agent Profile

Use the `/ad-hoc-profile-load` skill to load the agent profile specified in the frontmatter, and behave according to its guidance before parsing the rest of this prompt.

- **Profile**: `node-norris`
- **Role**: `implementer`
- **Agent/tool**: `codex`

If no profile is specified, run `spec-kitty agent profile list` and select the best match for this work package's `task_type` and `authoritative_surface`.

---

## Objective

建立 Mission 11 的 provider-independent approval contract、严格配置解析和 versioned public projection registry。产物必须让 WP02/WP03 能依赖稳定 domain types，并证明所有当前 governed writes 都有安全、有限、canonical 的 NyxID outbound projection。

## Context

- 本 WP 依赖 WP08 emergency write guard，是 WP02 persistence 与 WP03 NyxID adapter 的共同前置包。
- NyxID 仅是 human decision channel；不得进入 signer、transaction builder 或 wallet secret boundary。
- Provider binding 使用持久化值；环境变量只决定新 approval，且 `nyxid` 是默认值，`local` 必须显式选择。
- Provider port 只能接收 owner-scoped persisted context；不得接收 raw request、agent-supplied decision、provider snapshot、private key、proof 或 signed bytes。
- Nyx create contract 固定 `tool_call_id=ApprovalSubject.subjectId`、`is_destructive=true`、`approval_mode=per_request`；当前 `TX_INTENT.subjectId=prepareId`，不暴露 grant 或 reusable authorization。
- Projection 从 immutable public evidence 构建；禁止 generic object spread、raw intent dump 或未知字段 copy-through。
- 当前 authoritative governed-write inventory 是 `src/db/schema.ts` 的 `txDispatchOperations`，共 16 项；legacy `APPROVE` 不属于该 inventory。
- 当前 agent-facing NyxID catalog compatibility baseline 是 `src/domain/nyxid-catalog-contract.ts` 的 65 项，WP01 不得改变 catalog、route schema 或 operation ID。
- 只允许修改 frontmatter 的六个 `owned_files`；读取既有 domain/schema/catalog 文件用于对照可以，但不得顺手编辑。
- 严格执行 ATDD/TDD：每个 behavior 先写 RED test，确认 failure reason 正确，再写最小 production code，最后 refactor。

### Subtask T001: Contract and Config RED Tests

**Purpose**: 先冻结 provider、status、error、config 和 projection 的外部行为，防止实现阶段凭隐式假设扩展 NyxID contract。

**Steps**:

1. 在 `tests/contract/approval-provider-contract.test.ts` 写 RED contract tests：
   - 断言 provider kinds 精确为 `LOCAL | NYXID`，decision statuses 精确为 `PENDING | APPROVED | REJECTED | EXPIRED`。
   - 断言 stable error inventory、HTTP status 与 `retriable` policy 与 frozen adapter contract 完全一致；class-dependent policy 必须在 error instance 上解析为 concrete Boolean。
   - 用一个 compile-time `satisfies ApprovalProvider` fake 固定 `prepareDelivery`、`refreshDecision`、`readReadiness` 三个 port methods。
   - 固定 outbound delivery shape：persisted `ApprovalSubject.subjectId` 成为 `toolCallId`，mode 只能是 `per_request`，destructive 永远为 `true`；当前 `TX_INTENT` fixture 仍证明 `toolCallId=prepareId`。
   - 冻结 `ApprovalSubject` closed union 与 fail-closed 扩展点：`TX_INTENT` 可执行，未安装 projector/persistence 的 `WORKFLOW_MANIFEST` 返回 `APPROVAL_SUBJECT_UNSUPPORTED`，不得伪装成 intent。
   - 断言 public/provider objects 不含 `nyxRequestId`、token、owner claims、device metadata、raw Nyx body 或 decision injection fields。
2. 在 `tests/unit/approval-provider-config.test.ts` 写 table-driven RED tests：
   - 空环境得到完整默认值；`GATEWAY_APPROVAL_PROVIDER=local` 是唯一显式 fallback。
   - 未知 provider、宽松 boolean、非整数、NaN、Infinity、越界值和空 profile path 全部 fail startup。
   - 每个 numeric setting 覆盖 `min-1`、`min`、`max`、`max+1`，避免只测 happy path。
   - Base URL 覆盖 HTTPS、loopback HTTP、credentials、query、fragment 和非 HTTP(S) scheme。
   - Approval-specific raw access/refresh/device-token env aliases 不得成为返回配置的一部分。
3. 在 `tests/unit/approval-projection.test.ts` 先放置一个最小 RED fixture，要求缺失 registry 或缺失 `TRANSFER` projector 时明确失败。
4. 运行 focused tests 并记录它们因缺失新 modules/exports 而 RED，而不是 syntax、fixture 或 unrelated failure。

**Files**:

- `tests/contract/approval-provider-contract.test.ts`（新建，约 120–170 行）
- `tests/unit/approval-provider-config.test.ts`（新建，约 120–170 行）
- `tests/unit/approval-projection.test.ts`（新建 RED skeleton，后续 T004/T005 扩充）

**Validation**: `pnpm exec vitest run tests/unit/approval-provider-config.test.ts tests/unit/approval-projection.test.ts tests/contract/approval-provider-contract.test.ts` 必须先出现预期 RED；保存 failure evidence 后才进入 T002。

### Subtask T002: Domain Provider, Status, and Error Types

**Purpose**: 在 domain 层提供最小、provider-independent contract，使后续 persistence、adapter、worker 与 send guard 依赖抽象而非 Nyx HTTP 实现。

**Steps**:

1. 在 `src/domain/approval-provider.ts` 定义并导出 closed readonly inventories 与对应 union types：
   - `approvalProviderKinds`: `LOCAL`, `NYXID`。
   - decision statuses: `PENDING`, `APPROVED`, `REJECTED`, `EXPIRED`；unknown/malformed 不得成为 approved-like status。
   - decision channels: `mobile`, `web`, `telegram`, `unknown`，仅作为 sanitized evidence。
2. 定义 closed `ApprovalSubject` union（`TX_INTENT | WORKFLOW_MANIFEST`）和 `PersistedApprovalContext`。Context 只含 exact owner、`approvalId`、typed subject、governed operation、chain、risk、local expiry、immutable payload hash 和已验证 projection evidence；`TX_INTENT` 强制 `subjectId=prepareId`。`authorizationHash` 必须通过 shared canonical helper 对 subject type/id、operation、payload hash、projection version 和 projection hash 计算/验证。不放 token、raw body、provider payload、proof、signed bytes 或 mutable send fields。
3. 按 frozen contract 定义 `ApprovalProvider`、`DeliveryProjection`、`ApprovalDecisionSnapshot` 与 `ApprovalProviderReadiness`：
   - Readiness 只输出 kind、ready/degraded 状态和 stable safe reason codes。
   - Delivery projection 包含 projection version/hash、curated tool name、exact tool call ID、canonical arguments、destructive flag 与 per-request mode；不包含 network response ID。
4. 定义 exact stable error codes：`APPROVAL_PROVIDER_UNAVAILABLE`、`APPROVAL_SESSION_REQUIRED`、`APPROVAL_PUSH_NOT_READY`、`APPROVAL_OWNER_MISMATCH`、`APPROVAL_SUBJECT_UNSUPPORTED`、`APPROVAL_DELIVERY_PENDING`、`APPROVAL_DELIVERY_AMBIGUOUS`、`APPROVAL_EXTERNALLY_MANAGED`、`APPROVAL_REJECTED`、`APPROVAL_EXPIRED`、`APPROVAL_PROVIDER_PROTOCOL_ERROR`。
5. 为 error metadata 建立 exhaustive mapping，固定 HTTP/retriable policy；`APPROVAL_PROVIDER_PROTOCOL_ERROR` 使用 class-dependent policy，instance 未显式分类时默认 non-retriable，且 fixed-policy code 拒绝 override。错误 message 必须 safe，且不要保留可能被序列化的 raw upstream body、URL query、Authorization、owner ID 或 request ID。
6. 保持本文件 pure domain：不得 import Fastify、filesystem、fetch、Drizzle 或 repository；不得实现 Local/Nyx adapter。
7. 让 T001 contract tests GREEN，并用 exhaustive `never`/record typing 确保增加 enum 值时编译失败。

**Files**:

- `src/domain/approval-provider.ts`（新建，约 140–220 行）
- `tests/contract/approval-provider-contract.test.ts`（补全 type/error contract assertions）

**Validation**: 运行 `pnpm exec vitest run tests/contract/approval-provider-contract.test.ts` 和 `pnpm typecheck`；确认所有 error/status cases exhaustive，且 domain module 无 infrastructure imports。

### Subtask T003: Strict Approval Provider Configuration

**Purpose**: 实现 fail-closed 配置加载器，保证默认 NyxID、显式 local fallback、bounded external calls 与无 secret-in-env surface。

**Steps**:

1. 在 `src/config/approval-provider.ts` 定义 `ApprovalProviderConfig` 与 `loadApprovalProviderConfig(env = process.env)`；返回 domain kind `NYXID | LOCAL`，不把 lowercase env spelling 泄漏进 domain。
2. 固定 defaults：
   - provider `nyxid`；profile directory 为当前 home 下 `.nyxid/profiles/aelf-gateway-approval`；`requirePush=true`。
   - timeout `5000`、poll interval `5000`、poll batch `50`、recovery page limit `5`。
   - circuit failure threshold `5`、circuit open duration `30000`。
3. 固定 inclusive bounds：timeout `1000..15000`、poll interval `1000..60000`、batch `1..100`、recovery pages `1..20`、failure threshold `1..50`、circuit open `1000..300000`。
4. `GATEWAY_APPROVAL_PROVIDER` 只接受 trimmed lowercase `nyxid` 或 `local`；不得 unknown-value fallback。`NYXID_APPROVAL_REQUIRE_PUSH` 只接受 exact `true|false`。只有 key 真正 absent 时才能使用 default；任何显式空串/全空白 provider、boolean 或 numeric setting 必须 fail startup。
5. `NYXID_APPROVAL_BASE_URL` 缺失时保留为 optional、由 profile 提供；显式值只允许 HTTPS，开发例外仅限 loopback HTTP。拒绝 credentials、query、fragment、unsupported scheme，并稳定 normalize trailing slash。
6. Profile path 只做纯配置级 normalize/length/NUL/absolute-path 检查；symlink、ownership、regular-file、permission 与 token-content checks 留给 WP03，避免在 config module 访问 filesystem。
7. 识别并拒绝 approval-specific raw secret env aliases；不得干扰项目现有、用途不同的 NyxID identity/delegation config。
8. 逐项让 T001 config tests GREEN，错误消息包含 setting name 与允许范围，不包含原始 secret value。

**Files**:

- `src/config/approval-provider.ts`（新建，约 130–190 行）
- `tests/unit/approval-provider-config.test.ts`（完成 defaults、bounds、URL、secret-env matrix）

**Validation**: `pnpm exec vitest run tests/unit/approval-provider-config.test.ts`、`pnpm lint` 与 `pnpm typecheck` 全部通过。

### Subtask T004: Versioned Operation Projector Registry

**Purpose**: 为每个当前 governed write 建立显式、versioned、closed-world projector，输出 canonical Nyx arguments 和 stable SHA-256 binding。

**Steps**:

1. 在 `src/domain/approval-projection.ts` 明确定义 `governedApprovalOperations`，顺序与 `txDispatchOperations` 完全一致，共 16 项：
   - `TRANSFER`, `CONTRACT_WRITE`, `CA_RECOVER`, `CA_GUARDIAN_MUTATION`。
   - `AWAKEN_SWAP_APPROVE`, `AWAKEN_SWAP`, `DAO_PROPOSAL_CREATE`, `DAO_VOTE`。
   - `NFT_COLLECTION_CREATE_APPROVE`, `NFT_COLLECTION_CREATE`, `NFT_ITEM_CREATE`。
   - `NFT_LIST_APPROVE`, `NFT_LIST`, `NFT_BUY_APPROVE`, `NFT_BUY`, `NFT_TRANSFER`。
2. 明确排除 legacy non-dispatch operation `APPROVE`；registry key 缺失、重复或额外 key 必须在 typecheck/test 中失败。
3. 定义 explicit tool-name map，不做 lowercase/string-replace 推导：`aelf.transfer`、`aelf.contract.write`、`aelf.ca.recover`、`aelf.ca.guardian.mutation`、`aelf.awaken.swap.approve`、`aelf.awaken.swap`、`aelf.dao.proposal.create`、`aelf.dao.vote`，NFT operations 使用对应 `aelf.nft.*` dotted names。
4. 定义 `ApprovalProjectionV1` common fields：`operation`、`chainId`、`riskLevel`、`expiresAt`、lowercase `payloadHash`、bounded generated `summary` 和 operation-specific `details`；projection version 固定为 numeric `1`。
5. 每个 projector 必须从 strict evidence input 挑选字段并拒绝 unknown keys；绝不 spread source object。Exact evidence allowlist：
   - Transfer：from/to、symbol、human amount、safe estimated fee；Contract：from、contract、method、params hash。
   - CA recover：from、CA address、recover target；guardian mutation：from、CA address、action、guardian public target。
   - Awaken approve：symbol/amount、required allowance、spender、token contract、deadline；swap：pair symbols、amount in、minimum receive、slippage、recipient、bounded symbol path、deadline。
   - DAO proposal：DAO/proposal type、target、method、title/description/params digests、expiry；DAO vote：DAO/proposal/voting item、choice、amount/token、vote contract、expiry。
   - NFT collection approval/create、item create、list approval/list、buy approval/buy、transfer：只保留 collection/token symbol、quantity/supply、public recipient/seller、price/payment、allowance target、public contract、expiry/fee 和 metadata digest 中与该 operation 相关的字段。
6. DAO memo、proposal title/description body、raw params、NFT metadata/content、transfer memo、provider quote/snapshot 和 nested contract input 永远不进入 projection；只允许其已绑定 digest 或精选 human-readable evidence。
7. Canonical serializer 必须递归排序 object keys、保留 array order、拒绝 undefined/non-finite/unsafe numeric values；对 canonical UTF-8 bytes 计算 lowercase SHA-256。
8. 生成 `DeliveryProjection` 时强制 `toolCallId === subject.subjectId`、`approvalMode === "per_request"`、`isDestructive === true`。先 canonicalize projection 并计算 `projectionHash`，再对 `{subjectType, subjectId, operation, payloadHash, projectionVersion, projectionHash}` 计算 expected `authorizationHash` 并 constant-time 验证；当前 `TX_INTENT` 仍要求 `subjectId===prepareId`。调用方不能覆盖这些字段。
9. 添加全字段 mutation matrix：保持同一 subject/authorization hash，逐一改变 common fields 与每个 operation-specific allowed evidence，全部必须因 binding mismatch 失败；只有重新生成并持久化新 binding 的新 approval context 才可通过。
9. 先为每个 family 加 RED fixture，再完成 projector；不得先写 generic projector 后补 snapshots。

**Files**:

- `src/domain/approval-projection.ts`（新建，约 350–500 行；允许用小函数保持 SRP）
- `tests/unit/approval-projection.test.ts`（扩充全部 16 项 fixture 和 canonical/hash assertions）

**Validation**: `pnpm exec vitest run tests/unit/approval-projection.test.ts` 通过；相同 semantic input 的 key order 不同仍得到相同 canonical JSON/hash，任何 registry omission 均失败。

### Subtask T005: Outbound Safety and Exact Compatibility Gates

**Purpose**: 将 secret、size/depth 与 operation/catalog inventory 变成 release-blocking tests，防止未来新增 write 或字段时静默漏投影或泄漏。

**Steps**:

1. 在 `src/domain/approval-projection.ts` 导出并统一使用 hard limits：canonical projection `<=8192` UTF-8 bytes、depth `<=4`、array length `<=16`、object keys `<=32`、single string `<=512`、generated summary `<=320` characters。
2. 在 `tests/unit/approval-projection.test.ts` 为 byte/depth/array/key/string/generated-summary limits 写 boundary tests：`limit` 成功、`limit+1` 失败；包含 multibyte UTF-8 case，避免以 JS code units 代替 bytes。
3. 对全部 16 个 fixture 做 outbound forbidden-field mutation matrix：access/refresh/device token、Authorization、private key/mnemonic/keystore/password/manager key、verification code/document、guardian proof/signature、raw signed transaction、signer/journal、memo/content、raw request、provider payload/snapshot、arbitrary params。
4. 复用只读 `src/domain/secret-redaction.ts` 的 `findSecretMaterial` 作为 defense-in-depth，不修改该 WP06-owned 文件。先对 candidate details 扫描，再单独验证 mandatory public digest fields。
5. 特别处理 broad detector 的 64-hex ambiguity：只有 exact allowlisted digest paths 且通过 lowercase SHA-256 shape validation 才可豁免；任意其他 path 的 64-hex value 仍拒绝，禁止全局关闭 value detection。
6. 断言 projector 对 unknown operation、missing projector、unknown field、prototype-pollution keys、non-canonical input 和 secret-looking values fail closed，并使用 stable non-secret error code/message。
7. 在 `tests/contract/approval-provider-contract.test.ts` 添加 exact inventory tripwire：
   - projector keys 与 `src/db/schema.ts#txDispatchOperations` exact equality，长度为 16，且不含 `APPROVE`。
   - `src/domain/nyxid-catalog-contract.ts#nyxIdV030RequiredCatalogOperations` 与 pre-mission literal sorted 65-item set 做 exact equality，而不只比较长度；无 replacement drift 或新 Nyx management/token/generic-tool operation。
   - Provider contract 不改变 prepare/send route IDs，也不增加 agent-supplied approval projection/decision fields。
8. 运行 focused、contract、full、coverage gates；新增 sensitive modules 至少达到 95% lines、90% branches，且 global 85%/80% thresholds 保持绿色。
9. 检查 diff 只包含六个 owned files。完成后创建恰好一个 implementation commit；不要 push。

**Files**:

- `src/domain/approval-projection.ts`（补齐统一 outbound guards）
- `tests/unit/approval-projection.test.ts`（补齐 secret/limit/exact-operation matrix）
- `tests/contract/approval-provider-contract.test.ts`（补齐 16-operation 与 65-catalog compatibility tripwires）

**Validation**: 依次运行 `pnpm exec vitest run tests/unit/approval-provider-config.test.ts tests/unit/approval-projection.test.ts tests/contract/approval-provider-contract.test.ts`、`pnpm test:contract`、`pnpm test`、`pnpm test:coverage`、`pnpm lint`、`pnpm build`。

## Definition of Done

- [ ] T001 的 contract/config/projection tests 曾以预期原因 RED，随后由最小实现转 GREEN。
- [ ] Provider port、persisted context、status/readiness types 与十个 stable errors 符合 frozen adapter contract。
- [ ] Domain contract 不 import HTTP、Fastify、filesystem、database repository 或 signer code。
- [ ] 默认 provider 是 NyxID；local fallback 只能通过显式合法配置启用。
- [ ] 所有 numeric defaults 与 inclusive bounds 被 boundary tests 精确锁定。
- [ ] URL、profile path、boolean、secret-env 与 unknown provider 配置 fail closed。
- [ ] Registry 精确覆盖 16 个 `txDispatchOperations`，不含 legacy `APPROVE`，每项都有 explicit tool name。
- [ ] 每项 projection 包含 version/common binding 与 operation-specific human evidence，且 canonical hash 稳定。
- [ ] Unknown fields、raw params/content/memo/provider snapshot、proof、token、wallet secret 与 signed bytes 全部被拒绝。
- [ ] Size/depth/array/key/string/summary limits 的等于边界与超一边界均有测试。
- [ ] Broad secret detector 不误拒 mandatory public digest，也不能让其他 64-hex secret-looking value 绕过。
- [ ] 65-operation agent catalog 与 prepareId-only send compatibility 保持不变。
- [ ] Focused、contract、full、coverage、lint、build 全部通过；新增 sensitive modules 达到 95% lines/90% branches。
- [ ] `git diff --name-only` 只列出六个 owned files。
- [ ] 初始 implementation commit 与本 review cycle 的单个 focused fix commit 均使用英文 git-cz + Emoji；未执行任何 `git push`，且没有 unrelated cleanup。

## Risks

- `findSecretMaterial` 会把任意 64-hex string 视为 secret-looking；必须只对显式 digest path 做窄豁免，否则合法 `payloadHash` 会被误拒或 detector 被过度放宽。
- Current persisted domain summaries 比 mobile allowlist 更宽；generic spread 会泄漏 memo、content、raw params、provider quote 或 nested contract input。
- `txOperations` 含 legacy `APPROVE`，错误选择它作为 inventory 会制造不存在的 governed send projector；authoritative source 是 `txDispatchOperations`。
- 只比较 operation count 会漏掉 replacement drift；tests 必须比较 exact ordered key set 和 explicit tool-name mapping。
- Config parser 若 silent-clamp 或 fallback，会把 operator typo 变成授权行为变化；所有 invalid values 必须启动失败。
- Projection limits 过松会扩大 Nyx persistence/privacy surface，过紧会误伤 NFT/DAO evidence；boundary fixtures 必须覆盖最长合法 current examples。

## Reviewer Guidance

- 先检查 RED-first commit content/evidence；production code 不应早于对应 failing tests。
- 对照 frozen contract 检查 port methods、stable errors、per-request/destructive/exact subject invariant，并确认 current `TX_INTENT` 仍精确绑定 `prepareId`。
- 查找 object spread、`JSON.stringify(intent)`、raw `summaryJson`/`domainPayloadJson`/`providerSnapshotJson` copy-through；这些都应拒绝。
- 逐项核对 16-operation registry，尤其四个 prerequisite approvals 与 collection-create main-chain flow。
- 检查 DAO/NFT 投影只暴露 public evidence/digest，不暴露 memo、proposal body、metadata content 或 arbitrary params。
- 检查 digest exception 是 path-specific 且 shape-validated，不是关闭 secret-looking value detection。
- 确认 tests 锁定 exact 65 catalog、send compatibility、config bounds 和 UTF-8 byte limits。
- 对 foundational dead-code gate 记录 scoped coordination exception：WP02/WP03 是首批 production importers、WP05 负责 all-family live composition；不得声称 WP01 单独达到 runtime readiness，Mission accept 时必须证明三个模块均有真实 production caller。
- 确认 diff 无 owned-files 外修改、只有一个 implementation commit，且没有 push。

## Implementation Command

```bash
spec-kitty agent action implement WP01 --agent codex
```

完成 RED → GREEN → REFACTOR 与全部验证后，创建恰好一个 implementation commit，例如：

```bash
git add src/config/approval-provider.ts src/domain/approval-provider.ts src/domain/approval-projection.ts tests/unit/approval-provider-config.test.ts tests/unit/approval-projection.test.ts tests/contract/approval-provider-contract.test.ts
git commit -m "✨ feat(approval): add provider contracts and projections"
```

不要运行 `git push`；completed changes 必须 merge 到 `codex/11-nyxid-mobile-approval`。

## Activity Log

- 2026-08-05T09:37:57Z – codex:gpt-5.6:node-norris:implementer – shell_pid=82955 – Assigned agent via action command
- 2026-08-05T09:41:38Z – user – shell_pid=82955 – Moved to planned
- 2026-08-05T10:22:56Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=82955 – Started implementation via action command
- 2026-08-05T10:40:28Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=82955 – Ready for review: provider contracts, strict configuration, and closed approval projections implemented.
- 2026-08-05T10:41:10Z – codex:codex-auto-review:reviewer-renata:reviewer – shell_pid=82955 – Started review via action command
- 2026-08-05T10:46:56Z – user – shell_pid=82955 – Moved to planned
- 2026-08-05T10:57:18Z – codex:gpt-5.6-terra:node-norris:implementer – shell_pid=82955 – Started implementation via action command
- 2026-08-05T11:12:03Z – codex:gpt-5.6-terra:node-norris:implementer – RED observed: focused suite failed 17 tests for missing binding/summary helpers and blank-value fallback; the runtime closed-union test then failed once before validation was added.
- 2026-08-05T11:13:41Z – codex:gpt-5.6-terra:node-norris:implementer – shell_pid=82955 – Ready for independent re-review: immutable payload/projection authorization binding, strict explicit config, exact catalog and summary boundaries; full 983-test suite and coverage gates pass
- 2026-08-05T11:14:16Z – codex:codex-auto-review:reviewer-renata:reviewer – shell_pid=82955 – Started review via action command
- 2026-08-05T11:24:17Z – user – shell_pid=82955 – Moved to planned
- 2026-08-05T11:25:03Z – codex:gpt-5.6-terra:node-norris:implementer – shell_pid=82955 – Started implementation via action command
- 2026-08-05T11:25:45Z – codex:gpt-5.6-terra:node-norris:implementer – RED observed: exact frozen error metadata and class-dependent retry tests failed in two intended cases before the domain policy correction.
- 2026-08-05T11:29:19Z – codex:gpt-5.6-terra:node-norris:implementer – shell_pid=82955 – Ready for final independent review: frozen error HTTP/retry policy corrected; focused 30, contract 42, full 985, coverage 86.33/80.24, all build/security gates pass
- 2026-08-05T11:29:26Z – codex:codex-auto-review:reviewer-renata:reviewer – shell_pid=82955 – Started review via action command
- 2026-08-05T11:34:43Z – user – shell_pid=82955 – Independent review PASS: no findings; frozen error policy, immutable binding, strict config, exact catalog, owned-file boundary and all verification gates confirmed
