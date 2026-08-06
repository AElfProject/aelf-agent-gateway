---
work_package_id: WP01
title: Token intent and persistence foundation
dependencies: []
requirement_refs:
- FR-004
- FR-006
- FR-007
- FR-008
- FR-009
- C-003
- C-004
tracker_refs: []
planning_base_branch: codex/12-live-transaction-acceptance
merge_target_branch: codex/12-live-transaction-acceptance
branch_strategy: Planning artifacts for this mission were generated on codex/12-live-transaction-acceptance. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/12-live-transaction-acceptance unless the human explicitly redirects the landing branch.
subtasks:
- T001
- T002
- T003
- T004
- T005
- T006
agent: "codex:gpt-5.6-sol:reviewer-renata:reviewer"
history: []
agent_profile: node-norris
authoritative_surface: src/
create_intent:
- src/domain/token-operation.ts
- tests/unit/token-operation-policy.test.ts
execution_mode: code_change
model: ''
owned_files:
- src/domain/token-operation.ts
- src/domain/domain-intent.ts
- src/domain/approval-projection.ts
- src/db/schema.ts
- src/db/migrate.ts
- tests/unit/token-operation-policy.test.ts
- tests/unit/domain-intent.test.ts
- tests/unit/approval-projection.test.ts
- tests/unit/schema.test.ts
- tests/contract/approval-provider-contract.test.ts
- tests/integration/repositories.test.ts
- tests/integration/repository-contract.test.ts
- tests/integration/postgres-approval-delivery.test.ts
role: implementer
tags: []
shell_pid: "82955"
---

# Work Package Prompt: WP01 – Token Intent and Persistence Foundation

## ⚡ Do This First: Load Agent Profile

Use the `/ad-hoc-profile-load` skill to load the agent profile specified in the frontmatter, and behave according to its guidance before parsing the rest of this prompt.

- **Profile**: `node-norris`
- **Role**: `implementer`
- **Agent/tool**: `codex`

If no profile is specified, run `spec-kitty agent profile list` and select the best match for this work package's `task_type` and `authoritative_surface`.

---

## Objective

为 fungible-token lifecycle 建立 closed-world、可持久化且可迁移的 intent foundation，使 SEED payment approval、SEED purchase、SEED approval、Token create 与 Token issue 都继续复用现有 immutable prepare、approval 和 exactly-once dispatch state machine。该基础必须把每个 intent 约束为一个 reviewed contract effect，保持 AELF/tDVV chain boundary，并为 WP02、WP03、WP04 提供稳定的 typed operation 与数据库 inventory。

## Context

WP01 无前置 WP，是 Mission 12 的基础依赖；WP02、WP03、WP04 与 WP05 均依赖这里冻结的 operation identifiers、canonical metadata 和 persistence constraints。实现前先确认当前 worktree 包含 Mission 10/11 已交付的 domain intent、external approval 与 dispatch migration，不要复制或绕过这些机制。

当前 `src/domain/domain-intent.ts` 已统一 Awaken、DAO 与 NFT domain payload canonicalization、provider snapshot digest、secret-shaped key rejection 和 SHA-256 binding。`src/db/schema.ts` 与 `src/db/migrate.ts` 已维护 SQLite fresh schema、SQLite rebuild migration、PostgreSQL ordered migration ledger、`txOperations`、`txDispatchOperations` 及 domain metadata checks。本 WP 只扩展这些 authoritative seams，不新增 Token 专用 intent table、approval table、dispatch table、repository、signer 或 provider-native dispatcher。

冻结以下 operation inventory：

- `TOKEN_SEED_PAYMENT_APPROVE`：必要时对 configured payment token 做 exact allowance prerequisite。
- `TOKEN_SEED_PURCHASE`：使用已绑定 quote/cap 购买一个 SEED。
- `TOKEN_SEED_APPROVE`：必要时对已确认拥有的 SEED 做 exact allowance prerequisite。
- `TOKEN_CREATE`：使用 confirmed SEED prerequisite 创建一个 bounded FT。
- `TOKEN_ISSUE`：从 confirmed create evidence 派生 issuer 并发行 bounded initial amount。

所有 operation 都是 independently prepared、approved、dispatched 和 reconciled 的单 effect。一个 intent 最多产生一份 signed transaction 并最多 broadcast 一份相同 bytes；后续阶段失败不得重做已确认阶段。任何 send API 仍只能接收 `prepareId`，不得在 domain model 或 persistence 中引入 raw transaction、signed bytes、provider payload、secret、credential 或 mutable send fields。

Token purchase 的 `maxPayment` 必须来自 quote-first 流程并进入 immutable hash；本 WP 不提供 default Token cap，也不执行 quote、approval、signing、broadcast 或 live purchase。没有 separately approved Token cap 时，后续 orchestration 必须能够 fail closed，而不是把 observed 2 ELF price 当成授权。

开始实现时使用精确命令：

```bash
spec-kitty agent action implement WP01 --agent codex
```

严格按 RED → GREEN → REFACTOR 推进。只修改 frontmatter 中的十三个 `owned_files`，不做 unrelated cleanup，不执行 `git push`。Cycle 2 必须先提交可复现的 nested-secret、missing-middle-marker 与 approval-compatibility RED tests，再提交 production fix；这是新的真实 regression cycle，不重写或伪造 cycle 1 历史。

### Subtask T001: Freeze Token Domain and Persistence Behavior RED-First

**Purpose**: 在 production code 变化前，以 failing tests 冻结 Token operation inventory、one-effect payload policy、canonical intent metadata 与 migration compatibility。

**Steps**:

1. 新建 `tests/unit/token-operation-policy.test.ts`，先覆盖五个 exact operation kinds：
   - 断言 export 顺序和值完全匹配 Context 中 inventory。
   - 为 payment approve、purchase、SEED approve、create、issue 各建立一个最小合法 fixture。
   - 断言每个 fixture 只描述一个 contract、一个固定 method 和一个 typed input。
   - 断言 unknown operation、unknown key、missing key 和 method/operation mismatch fail closed。
2. 在同一测试中添加 value-boundary matrix：
   - Symbol 必须使用 bounded uppercase FT format；SEED identity 必须来自 confirmed evidence shape。
   - Decimal 与 integer amount 必须使用 canonical string，拒绝 JS floating-point、负数、零值、指数形式和超界 signed integer。
   - Exact allowance 不得高于 intent 中已批准的 payment/SEED cap，spender 与 contract 必须非空且由 reviewed config 提供。
   - Create decimals、total supply、issue chain、issuer、external info 与 issue amount 必须满足 `data-model.md` 的 bounded rules。
3. 添加 safety-negative matrix：
   - 拒绝 raw provider request/response、generic method selector、arbitrary params 和 nested multi-call/list/manifest。
   - 拒绝 private key、mnemonic、keystore、password、token、Authorization、signature、signed transaction、journal 与 provider payload 字段。
   - 拒绝在 purchase payload 中缺失 `quoteId`、`contractSetHash`、quote expiry 或 `maxPayment`。
4. 扩展 `tests/unit/domain-intent.test.ts`：
   - 先把 expected `domainIntentKinds` 扩展为原有 12 项加五个 Token intents。
   - 为 AELF payment approval/purchase、AELF SEED approval/create 与 tDVV issue 添加 canonical metadata fixtures。
   - 断言 key order 不影响 hash，任一 quote/cap/contract/chain/prerequisite evidence mutation 都改变 binding 或被拒绝。
   - 断言 persisted JSON tampering、provider mismatch、wrong chain 和 stale snapshot fail closed。
5. 扩展 `tests/integration/repositories.test.ts`：
   - 添加 fresh SQLite Token intent round-trip 与 owner-scoped idempotency assertions。
   - 添加 legacy pre-Mission-12 schema fixture，预期 bootstrap 后旧 rows 原样保留且五个新 operation 可写入。
   - 添加 migration rerun 与 invalid operation/check-constraint assertions。
6. 运行 focused tests 并记录预期 RED 原因。RED 必须来自缺少 Token policy/operation/migration support，而不是 fixture、import、syntax 或 test-environment 错误。

**Files**:

- `tests/unit/token-operation-policy.test.ts`（新建，约 180–260 行）
- `tests/unit/domain-intent.test.ts`（修改，增加 Token canonicalization/tamper cases）
- `tests/integration/repositories.test.ts`（修改，增加 fresh/legacy migration acceptance）

**Validation**:

- `pnpm exec vitest run tests/unit/token-operation-policy.test.ts tests/unit/domain-intent.test.ts tests/integration/repositories.test.ts`
- 确认至少分别出现 missing module/export、operation inventory mismatch 与 SQLite constraint/migration RED。
- 保存简短 RED evidence，后续 reviewer 应能映射到 T002–T005 的最小实现。

### Subtask T002: Implement the Closed Token Operation Policy

**Purpose**: 创建 pure domain policy，把每个 Token stage 限制为一个 bounded typed contract effect，并在进入 persistence 前拒绝 cap、chain、payload 或 secret drift。

**Steps**:

1. 新建 `src/domain/token-operation.ts`，保持 infrastructure-free：
   - 不 import Fastify、database、filesystem、HTTP/fetch、provider SDK、worker RPC 或 signer。
   - 复用现有 domain validation helpers；不要复制一套不一致的 decimal/symbol/canonical JSON 规则。
   - 导出 readonly `tokenOperationKinds`、`TokenOperationKind` 和 exhaustive payload assertion surface。
2. 为五个 operation 建立 closed discriminator 与 exact-key validation：
   - Payment approve 只能映射 reviewed MultiToken `Approve`，绑定 payment symbol、exact amount、spender、token contract 与 cap evidence。
   - SEED purchase 只能映射 reviewed SymbolRegister purchase method，绑定 quote ID、symbol、price symbol、exact payment、max payment、issue recipient、quote/contract-set evidence。
   - SEED approve 只能映射 reviewed MultiToken `Approve`，amount 必须为创建流程所需 exact SEED amount，spender 必须是 reviewed TokenAdapter。
   - Token create 只能映射 reviewed TokenAdapter create method，绑定 seed symbol、FT symbol/name、supply、decimals、issuer、issue chain、burnability 与 bounded external info。
   - Token issue 只能映射 reviewed proxy issuer issue method，绑定 confirmed create reference、symbol、chain、positive bounded amount、recipient、derived proxy issuer 与 bounded memo。
3. 使用 BigInt/canonical decimal comparison 实现 allowance/cap checks；禁止 `Number` 浮点比较或 silent rounding。
4. 明确 chain policy：
   - SEED payment approval、purchase、SEED approval 与 Token create 的 prerequisite/create contract effect 只能使用 `AELF`。
   - 本次 intended initial issue 使用 reviewed `tDVV` target；不要开放 arbitrary chain string。
   - Cross-chain synchronization 不得被编码为同一 intent 中的隐藏第二次 send。
5. 拒绝 generic execution escape hatches：
   - 不接受 caller-supplied provider/tool name、ABI、arbitrary method、raw calldata、batch、calls array 或 high-level workflow action。
   - Contract address只能作为已审核 public config evidence 进入 typed payload，不能让 agent 选择任意 signer/provider capability。
6. 保持错误稳定且无敏感值。错误可指出 field/invariant class，但不得插入 owner、wallet、address、quote raw body、credential、signed bytes 或 provider response。
7. 让 T001 policy tests GREEN，并确保增加新 union member 时 exhaustive switch/typecheck 会失败，迫使显式 review。

**Files**:

- `src/domain/token-operation.ts`（新建，约 260–380 行）
- `tests/unit/token-operation-policy.test.ts`（完成 exact payload、boundary、secret 与 one-effect matrix）

**Validation**:

- `pnpm exec vitest run tests/unit/token-operation-policy.test.ts`
- `pnpm typecheck`
- 检查该 module 没有 provider SDK、network、database、signer 或 raw dispatcher imports。

### Subtask T003: Extend Canonical Domain Intent Metadata for Token Stages

**Purpose**: 将 Token operation policy 接入现有 canonical metadata/hash seam，使后续 prepare、approval、send 与 reconciliation 使用同一 immutable representation。

**Steps**:

1. 修改 `src/domain/domain-intent.ts`，将 `tokenOperationKinds` 合并进 `domainIntentKinds`，保留既有 Awaken/DAO/NFT 顺序和行为。
2. 保持 Token provider 为现有 `eforest` closed provider；不要新增 generic `provider`、`mcp`、`raw` 或 caller-selected provider kind。
3. 在 `assertOperationPayload` 与 provider-kind mapping 中做 exhaustive Token routing：
   - 五种 Token kind 必须调用 T002 的 exact policy。
   - 所有 Token snapshot 必须声明 `provider=eforest`、匹配 intent chain，并通过现有 snapshot digest/timestamp validation。
   - Unknown kind/provider pair 必须在 hash 或 persistence 前失败。
4. 冻结 workflow semantics：
   - `TOKEN_SEED_PAYMENT_APPROVE` 与 `TOKEN_SEED_APPROVE` 使用 `PREREQUISITE`，必须有 bounded `workflowId`。
   - Purchase、create、issue 使用独立 `TARGET` intent；confirmed prior effect 只通过 immutable reviewed metadata/reference 关联。
   - 一个 target 不得携带可执行 prerequisite payload；一个 prerequisite 也不得携带 target call。
5. 将 quote identity、contract-set hash、cap、chain、workflow identity 和 prerequisite reference 纳入 canonical JSON/hash；不要在 send 时 re-quote、重建或接受 override。
6. 复用现有 sorted-key canonicalizer、size/depth/node limits、prototype-key defense 与 forbidden-secret fragments。不要放宽现有限制来容纳 provider raw payload。
7. 添加 persisted metadata replay assertions：相同 semantic input 得到相同 lowercase SHA-256；任何 cap、amount、spender、issuer、recipient、chain、quote expiry 或 contract digest 变化均不再匹配原 intent。
8. 确保原有 12 个 domain operation fixtures byte-for-byte/behaviorally compatible，legacy metadata 仍可 validate。

**Files**:

- `src/domain/domain-intent.ts`（修改，导入/路由 Token policy 并扩展 exact inventory）
- `tests/unit/domain-intent.test.ts`（修改，完成 Token canonical/hash/provider/workflow assertions）

**Validation**:

- `pnpm exec vitest run tests/unit/domain-intent.test.ts tests/unit/token-operation-policy.test.ts`
- `pnpm typecheck`
- 运行既有 Awaken/DAO/NFT domain tests，确认没有 canonical hash 或 provider behavior regression。

### Subtask T004: Expand Fresh Schema Inventories and Constraints

**Purpose**: 让 fresh SQLite/PostgreSQL schema 与 TypeScript inventories 接受五个 reviewed Token intents，同时继续拒绝 unknown operation 与 incomplete domain metadata。

**Steps**:

1. 修改 `src/db/schema.ts` 中 authoritative inventories：
   - 将五个 Token operation 加入 `domainTxOperations`。
   - 通过现有 spread 让 `txOperations` 与 `txDispatchOperations` 得到同一 exact set；legacy non-dispatch `APPROVE` 仍不得进入 dispatch inventory。
   - 保持 `DomainTxOperation`、`TxOperation` 和 `TxDispatchOperation` 从 readonly arrays 派生，禁止 duplicate hand-written union。
2. 更新 Drizzle `tx_intents` checks：
   - `operation` 接受五个 Token values。
   - `domain_kind=operation`，且 domain metadata 六字段 all-null 或 all-required 的 invariant 不变。
   - prerequisite 必须携带 workflow ID；non-domain legacy rows 保持合法。
3. 更新 fresh SQLite raw SQL 和 fresh PostgreSQL SQL 中所有 duplicated exact inventories；使用 tests 锁定 equality，避免只改 TypeScript type 却遗漏 database check。
4. 更新 `tx_dispatches` fresh/check inventories以容纳五个 one-effect Token operations，但不要添加 signed bytes、raw transaction、provider payload 或 second-effect columns。
5. 保持已有 owner/idempotency、wallet FK、approval FK、dispatch prepare-ID PK、worker dispatch unique ref 与 status constraints 不变。
6. 如 data-model relationship 需要数据库 uniqueness，只能使用 narrow partial index 约束同 owner/workflow/stage 的 target 重复；不得用 destructive schema rewrite，也不得让不同 owner 或不同 stage 互相冲突。
7. 不新增 Token-specific table。Token intents 必须继续写入 `tx_intents`，approval 写入现有 approval surface，dispatch 写入现有 `tx_dispatches`。
8. 在 tests 中比较 exact operation sets 和 SQL constraint markers，不要只检查 array length 或 `includes("TOKEN")`。
9. 扩展 approval registry parity，使五种 Token operation 都有 bounded human-review projector 与固定 tool name；repository acceptance 必须通过 same-owner approval event 进入 `APPROVED`，不得直接修改 intent state。

**Files**:

- `src/db/schema.ts`（修改，TypeScript/Drizzle/fresh SQLite/PostgreSQL inventories 与 checks）
- `src/domain/approval-projection.ts`（修改，五种 Token operation 的 bounded approval projection）
- `tests/contract/approval-provider-contract.test.ts`（修改，approval/dispatch exact inventory parity）
- `tests/integration/repositories.test.ts`（修改，fresh schema positive/negative constraint coverage）

**Validation**:

- `pnpm exec vitest run tests/integration/repositories.test.ts tests/unit/domain-intent.test.ts`
- `pnpm typecheck`
- 在测试中验证 unknown operation、domain-kind mismatch、missing metadata 和 prerequisite-without-workflow 均被数据库拒绝。

### Subtask T005: Add Expand-Only SQLite and PostgreSQL Migration Convergence

**Purpose**: 让已有 Mission 10/11 databases 安全升级到 Token inventory，完整保留 intent、approval、delivery、dispatch、audit 与 migration ledger 数据。

**Steps**:

1. 在 `src/db/migrate.ts` 增加新的 Mission 12 migration ID；不要重定义或删除既有 migration ID 的历史含义。
2. SQLite migration 必须：
   - 检测当前 `tx_intents` 与 `tx_dispatches` checks 是否已包含新的 Token markers。
   - 仅在需要时使用现有 transactional rebuild pattern 重建受 SQLite check-constraint 限制的表。
   - 按 explicit column list 复制全部 legacy rows，不使用 `SELECT *`，不丢失 Mission 11 approval/provider fields 或 existing indexes。
   - 恢复 foreign keys/indexes，并在 commit 后通过 foreign-key check；第二次运行必须 no-op。
3. PostgreSQL migration 必须：
   - 在现有 advisory-lock 与 ledger transaction 中追加 ordered migration entry。
   - 使用新的 statements 原子替换 `tx_intents` operation/domain checks 和 `tx_dispatches` operation check。
   - 先验证 legacy rows 都属于新 superset，再落新 constraint；不 drop table、不 truncate、不重写业务数据。
   - 并发 bootstrap 仍只能记录一次 migration outcome。
4. Fresh install 与 upgrade path 必须收敛到相同 exact inventories、constraints 与 indexes。
5. 增加 legacy fixture assertions：
   - 原有 transfer、Awaken、DAO、NFT intent/dispatch row 在升级后字段与状态不变。
   - approval provider、external delivery、audit correlation 与 idempotency key 不变。
   - 升级后可以 round-trip 每一种 Token intent，并仍拒绝 invented operation。
6. migration error 必须 rollback 并保留旧 database；不得 catch-and-ignore、部分记录 ledger 或关闭 foreign-key protection 后提前返回。
7. 不执行 live provider/node call，不生成 transaction，不读取 env secret；migration 是纯 schema/data compatibility 工作。
8. current-schema detection 必须验证五个 Token marker 的完整集合；添加缺失任一中间 marker 的 drifted-schema regression，禁止只凭首尾 marker 跳过 rebuild。
9. 同步所有 exact migration-ledger assertions 到新 migration ID，禁止 count-only 或 loose containment assertions。

**Files**:

- `src/db/migrate.ts`（修改，Mission 12 SQLite/PostgreSQL ordered migration wiring）
- `src/db/schema.ts`（修改，新的 PostgreSQL convergence statements 与 SQLite rebuild SQL）
- `tests/integration/repositories.test.ts`（修改，legacy/rerun/rollback convergence tests）
- `tests/integration/repository-contract.test.ts`（修改，SQLite exact ledger convergence）
- `tests/integration/postgres-approval-delivery.test.ts`（修改，PostgreSQL exact ledger convergence 与 row preservation）

**Validation**:

- `pnpm exec vitest run tests/integration/repositories.test.ts`
- `pnpm test:postgres`
- 对同一 migrated fixture 连续运行 bootstrap 两次，并断言 migration ledger、row counts、IDs 与 indexes 不变。

### Subtask T006: Prove Repository Compatibility and Safety Boundaries

**Purpose**: 完成跨层 acceptance，证明 Token persistence foundation 可被后续 WPs 安全复用，且没有削弱 prepareId-only、one-effect、secret 与 cap boundaries。

**Steps**:

1. 补全 `tests/integration/repositories.test.ts` 的五类 Token round-trip：
   - Create 后按 owner/prepare ID 与 owner/idempotency key 读取相同 immutable row。
   - Domain kind、workflow stage/ID、canonical payload/snapshot/summary JSON 与 payload hash 完整往返。
   - Cross-owner lookup 返回空，conflicting idempotency key 或 duplicate target identity fail closed。
2. 证明 prerequisite/target separation：
   - Payment approve 与 purchase 是不同 prepare IDs/rows。
   - SEED approve 与 Token create 是不同 prepare IDs/rows。
   - Token issue 引用 confirmed create evidence，但不会复制 create executable payload 或 dispatch。
3. 添加 regression assertions，确保一个 Token intent 只能对应现有 `tx_dispatches.prepare_id` primary key 的一个 dispatch claim；不要在 WP01 实现 worker/broadcast logic。
4. 添加 schema/source negative scan：owned production files 不得出现 private key、mnemonic、keystore、Authorization value、raw signed transaction column、provider-native dispatcher 或 multi-send manifest surface。
5. 明确验证本 WP 没有创建 send request schema；WP03 的 send body 仍必须是 `prepareId` only 且 `additionalProperties:false`。如需要引用 contract，只读检查 `contracts/token-lifecycle.openapi.yaml`，不要修改它。
6. 验证 Token cap boundary：
   - Purchase metadata 没有 explicit quote/cap evidence时不能构建或持久化。
   - 当前 observed 2 ELF price 只是 research observation，不是 default approval。
   - 本 WP 的 tests 不调用真实 provider、不签名、不广播、不购买 Token。
7. 运行 focused、WP01-owned contract/integration、SQLite migration、runtime secret adversarial、coverage 与 secret gates；这些 WP01-owned gates 必须全部绿色。
8. 运行 full、typecheck、lint 与 build 作为 dependency diagnostic。仅允许三处由 WP04 明确拥有且尚未实现的 Token worker union consumer 失败，并逐条记录文件/行号；approval registry、ledger、secret、repository 或其他 WP01-owned failure 一律不得豁免。WP04 完成后，WP06 必须把全套 gates 收敛为绿色。
9. mandatory PostgreSQL gate 必须在 review 前使用本机独立 test database 运行；DSN 只通过 secret environment 提供，不写入日志、文档或仓库。
10. 检查 `git diff --name-only` 仅包含十三个 owned files。创建至少一个符合英文 git-cz + Emoji 规范的 WP01 implementation commit；不要 push。

**Files**:

- `tests/unit/token-operation-policy.test.ts`（完成 exhaustive safety/one-effect/cap matrix）
- `tests/unit/domain-intent.test.ts`（完成 canonical replay 与 legacy regression）
- `tests/integration/repositories.test.ts`（完成 persistence/migration/idempotency acceptance）
- `src/domain/token-operation.ts`、`src/domain/domain-intent.ts`、`src/db/schema.ts`、`src/db/migrate.ts`（仅做让 tests GREEN 所需的最小修正）

**Validation**:

- `pnpm exec vitest run tests/unit/token-operation-policy.test.ts tests/unit/domain-intent.test.ts tests/integration/repositories.test.ts`
- `pnpm test:integration`
- `pnpm test:postgres`
- `pnpm test`
- `pnpm test:coverage`
- `pnpm lint`
- `pnpm typecheck`
- `pnpm build`
- `pnpm secret:scan`

## Definition of Done

- [ ] `tokenOperationKinds` 精确包含五个 reviewed one-effect operations，无 generic provider/signer/raw operation。
- [ ] 每个 operation 有 strict typed payload、exact keys、chain policy、canonical amount 与 cap/allowance checks。
- [ ] Payment approve、purchase、SEED approve、create、issue 分别是独立 immutable intents；后续失败不会重建早期 confirmed effect。
- [ ] Token provider snapshot、quote identity、contract-set hash、expiry、cap、workflow/prerequisite evidence 都进入 canonical binding。
- [ ] `domainIntentKinds` 保留原有 12 项并追加五个 Token kinds；legacy hashes/fixtures 行为不回归。
- [ ] Fresh SQLite/PostgreSQL schemas 与 TypeScript inventories 对 Token operation exact set 完全一致。
- [ ] Existing SQLite/PostgreSQL databases 通过新的 ordered expand-only migration 收敛；migration rerun 是 no-op。
- [ ] Legacy intent、approval、external delivery、dispatch、audit 与 migration ledger rows 均无丢失或重新解释。
- [ ] Repository round-trip、owner isolation、idempotency、constraint rejection 与 prerequisite/target separation tests 全部通过。
- [ ] 每个 intent 仍只有一个 dispatch identity；WP01 未实现签名、广播、provider write 或隐藏 second effect。
- [ ] Send contract 保持 `prepareId` only；没有 raw transaction、signed bytes、credential、secret 或 provider payload persistence。
- [ ] 没有 separately approved Token cap 时不存在 purchase authorization；research price 未成为代码 default。
- [ ] Focused、所有 WP01-owned contract/integration、SQLite/PostgreSQL migration、coverage 与 secret-scan gates 全部绿色；same-owner approval 通过真实 approval event 证明。
- [ ] Full/typecheck/lint/build 已运行；WP04 尚未完成时只允许 prompt 明确列出的三处下游 Token worker union consumer 失败，并保留可审计诊断。
- [ ] Diff 仅包含十三个 owned files，cycle 2 含真实 RED tests commit 与 production fix commit，且未执行 `git push`。

## Risks

- SQLite 无法直接修改 CHECK constraint；marker detection 或 explicit-column copy 漏项会造成 legacy row/column/index 丢失。Mitigation：transactional rebuild、完整 legacy fixture、foreign-key check 与 rerun test。
- TypeScript arrays、Drizzle checks、fresh SQL、SQLite rebuild SQL 和 PostgreSQL convergence statements 含重复 inventory；漏改任一处会导致环境差异。Mitigation：exact-set tests，不以 count/substring 代替。
- Provider high-level Token workflow 可能隐藏 approve、sync 或 retry sends。Mitigation：domain policy 只允许一个 reviewed contract method/input；provider/worker 组合留给 WP02/WP04。
- Decimal price、allowance、supply 与 issue amount 若经过 JS `Number` 会失真或越 cap。Mitigation：canonical decimal/integer strings 与 BigInt-safe comparison。
- 把 quote raw response或 provider snapshot任意 spread 进 metadata 会泄漏 secrets或产生 mutable send-time behavior。Mitigation：closed key allowlist、canonical digest、forbidden-key tests。
- AELF purchase/create 与 tDVV issue 的 chain boundary 容易被 generic chain field 放宽。Mitigation：per-operation exact chain tests与 database check parity。
- 将 observed 2 ELF price 当 default cap 会违反 separate approval。Mitigation：purchase payload必须有 explicit cap evidence，且本 WP无 live execution path。

## Reviewer Guidance

- 先检查 RED evidence：production implementation 前必须已有 policy、canonical metadata 与 migration acceptance failures。
- 对照 `spec.md` FR-004/006/007/008/009 与 C-003/004，逐项核对 immutable prepare、typed bounded inputs、chain boundary、exact allowance、idempotency 与 generic dispatcher exclusion。
- 核对五个 intent kinds与三个 agent-facing lifecycle stages的关系：prepare 可以返回 prerequisite，但任何 send仍只处理一个 `prepareId` 和一个 effect。
- 搜索 arbitrary `method`、`params`、`calls`、`batch`、provider tool name、raw bytes 与 signer imports；Token domain module不应提供这些 escape hatches。
- 检查 purchase/create/issue references是否来自 persisted confirmed evidence，而非 agent-supplied mutable issuer、SEED或quote fields。
- 检查 SQLite rebuild 是否使用 explicit columns、transaction rollback、foreign-key restoration和index recreation；检查 PostgreSQL 使用新 migration ID 与 advisory-lock ledger。
- 比较 fresh install和upgrade后的 exact operation/check inventories；确认legacy Awaken/DAO/NFT/approval-delivery rows未改变。
- 检查 cap比较没有 `Number`/floating-point，allowance不高于reviewed cap，且代码中没有 2 ELF default Token authorization。
- 确认send schema未被修改或扩展，数据库未新增signed transaction/provider payload/secret columns。
- 确认 diff 仅含十三个 owned files；WP01-owned gates 与 mandatory PostgreSQL 全绿；仅保留已记录的 WP04 downstream compiler diagnostics；cycle 2 RED/fix commits 可审计且没有 push。

## Activity Log

- 2026-08-06T04:10:14Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=82955 – Assigned agent via action command
- 2026-08-06T04:40:39Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=82955 – Ready for independent review
- 2026-08-06T04:42:04Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=82955 – Started review via action command
- 2026-08-06T04:54:03Z – user – shell_pid=82955 – Moved to planned
- 2026-08-06T05:02:19Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=82955 – Started implementation via action command
- 2026-08-06T05:35:10Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=82955 – Ready for independent review
- 2026-08-06T05:37:40Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=82955 – Started review via action command
- 2026-08-06T05:48:37Z – user – shell_pid=82955 – Moved to planned
- 2026-08-06T05:52:05Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=82955 – Started implementation via action command
- 2026-08-06T05:58:16Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=82955 – Ready for independent review
- 2026-08-06T05:58:59Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=82955 – Started review via action command
- 2026-08-06T06:05:03Z – user – shell_pid=82955 – Review passed with artifact override: cycle 3 commit 2b90dbe resolves review-cycle-2 by proving Token approval through UnitOfWork wrong-owner rollback and correct-owner terminal persistence; all WP01-owned tests, real PostgreSQL gates, prior findings, anti-pattern checks, and exact 13-file scope pass; only the three prompt-exempt WP04 compiler diagnostics remain
