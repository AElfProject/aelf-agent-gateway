---
work_package_id: WP05
title: Bounded live runner and evidence sanitizer
dependencies:
- WP01
- WP03
- WP04
requirement_refs:
- FR-001
- FR-002
- FR-003
- FR-004
- FR-005
- FR-010
- FR-011
- FR-013
- FR-014
- NFR-002
- NFR-003
- NFR-004
- NFR-006
- C-001
- C-002
- C-005
tracker_refs: []
planning_base_branch: codex/12-live-transaction-acceptance
merge_target_branch: codex/12-live-transaction-acceptance
branch_strategy: Planning artifacts for this mission were generated on codex/12-live-transaction-acceptance. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/12-live-transaction-acceptance unless the human explicitly redirects the landing branch.
subtasks:
- T025
- T026
- T027
- T028
- T029
- T030
agent: "codex:gpt-5.6-sol:reviewer-renata:reviewer"
history: []
agent_profile: node-norris
authoritative_surface: scripts/
create_intent:
- contracts/live-evidence.schema.json
- src/domain/live-acceptance.ts
- src/domain/transaction-effect.ts
- scripts/live-acceptance.ts
- scripts/publish-live-evidence.ts
- tests/unit/live-acceptance-budget.test.ts
- tests/unit/live-evidence-sanitizer.test.ts
- tests/ops/live-acceptance-runner.test.ts
- tests/ops/live-acceptance-production-composition.test.ts
- tests/security/live-evidence-boundary.test.ts
execution_mode: code_change
model: ''
owned_files:
- contracts/live-evidence.schema.json
- src/domain/live-acceptance.ts
- src/domain/transaction-effect.ts
- src/adapters/aelf-node-adapter.ts
- src/schemas/transaction.ts
- src/services/chain-query-service.ts
- src/app.ts
- src/config/write-mode.ts
- src/plugins/write-mode.ts
- scripts/live-acceptance.ts
- scripts/publish-live-evidence.ts
- package.json
- vitest.config.ts
- tests/unit/aelf-node-adapter.test.ts
- tests/unit/live-acceptance-budget.test.ts
- tests/unit/live-evidence-sanitizer.test.ts
- tests/integration/transaction-result.test.ts
- tests/integration/runtime-composition.test.ts
- tests/integration/write-mode-completeness.test.ts
- tests/ops/live-acceptance-runner.test.ts
- tests/ops/live-acceptance-production-composition.test.ts
- tests/security/live-evidence-boundary.test.ts
role: implementer
tags: []
shell_pid: "82955"
---

# WP05: Bounded live runner and evidence sanitizer

## ⚡ Do This First: Load Agent Profile

Use the `/ad-hoc-profile-load` skill to load the agent profile specified in the frontmatter, and behave according to its guidance before parsing the rest of this prompt.

- **Profile**: `node-norris`
- **Role**: `implementer`
- **Agent/tool**: `codex`

If no profile is specified, run `spec-kitty agent profile list` and select the best match for this work package's `task_type` and `authoritative_surface`.

---

## Objective

实现一个默认只读、预算有界、可立即停止的 live acceptance runner，以及从 owner-only 私有 ledger 生成严格脱敏公开证据的 sanitizer/publisher。
该能力必须让后续 WP08 只能发布可验证的 `PASS`、真实的 `BLOCKED_EXTERNAL` 或明确的 `NOT_RUN`，且不得执行或暗示任何未经新近明确批准的 Token 支出。

## Context

WP05 依赖 WP01、WP03 与 WP04 已冻结的 Token operation、canonical amount、production composition 与 durable dispatch 语义；不得复制或改写 Gateway 的 prepare/approval/send/dispatch 状态机。
WP06 将在本包之上增加 readiness doctor 与 release gates，WP07 将编写公开 acceptance catalog，WP08 才负责真实受控执行和提交 evidence artifact。
因此本包实现工具、边界与自动化证明，但任何测试或默认命令都不得发起 live write。

设计依据来自 `spec.md` 的 FR-001–FR-005、FR-010–FR-011、FR-013–FR-014，`plan.md` 的 IC-04/IC-05，以及 `data-model.md` 的 `Live Acceptance Run`、`Live Case Result`、`Public Evidence Row`。
公开 JSON 必须与 `contracts/live-evidence.schema.json` 对齐：root 仅有 `revision`、`generatedAt`、`cases`，case 仅可投影 contract 中声明的字段。

Cycle-3 architecture correction：WP03 已审批后，将 `src/app.ts`、write-mode composition 与其 production tests 顺序移交给 WP05。WP05 必须通过真实 `buildApp` 路径证明每个 write window 只有一个 domain 可写；不得用 injected replacement app 或隐藏 CORE projection 代替真实 route guard。新增 closed `transaction-effect` projection，由 AELF node adapter、transaction schema 和 chain query service 共同提供 confirmed value、allowance、fee、effect count 与 duplicate observation；live runner 不得解析 `rawDetails`、测试自造 protobuf 或开放 provider payload 作为 PASS/预算证据。

同一 correction 还要求：fresh gate 从 READY 变为 external gap 时，在原 `caseId` 上持久化准确的 `BLOCKED_EXTERNAL` prerequisite；整个 post-composition 生命周期由 outer cleanup boundary 覆盖，initial EXECUTING save、restart settlement、active-domain save、final audit save 和 pair install/restore fault 都必须尝试并验证 rollback。production-composition 与 fresh-process restart tests 必须使用真实 `buildApp`、持久化 Gateway repositories 与新的进程边界，不得替换 prepare/send/app。`scripts/live-acceptance.ts`、`scripts/publish-live-evidence.ts` 与 `src/domain/live-acceptance.ts` 均需达到 lines 95%、branches 90%，并在 `vitest.config.ts` 中 fail closed。

以下 safety invariant 不可协商：

1. 常规 live budget 最大为 `2 ELF`，且包含 value、allowance exposure 与 confirmed chain fees。
2. 每个 case 还必须满足更小的 case cap；默认场景上限为 `0.01 ELF` 或 spec 中更小的 quantity/value bound。
3. Token budget 与常规 budget 完全独立，初态固定为 `UNAPPROVED`，不得继承 2 ELF cap、环境默认值或旧 run 的批准。
4. runner 默认且无参数时只能执行 read-only preflight；进入 write window 必须提供本次 run 的全部显式 acknowledgements 与 caps。
5. 同一时刻最多启用一个 domain；readiness degraded、前一 transaction `UNKNOWN`、预算不确定或 provider/contract drift 时立即关闭新 write。
6. 本轮不使用 Mobile delivery，但仍要求 immutable preview 后由 same-owner 在本机作出 human approval；local channel 不能成为 approval bypass。
7. 私有 ledger 必须位于 repository 之外，Unix mode 必须为 `0600`，且不得被原样提交或复制到 public output。
8. public output 使用正向 allowlist 构造，禁止 address、wallet ID、account identity、local path、credential/auth material、provider payload、raw response 与 signed bytes。
9. external endpoint、asset、authority、balance、fixture、liquidity 或 stable quote 缺口只能成为 `BLOCKED_EXTERNAL`，不得替换 action 或伪造 `PASS`。
10. 退出、异常与中断路径都必须恢复 `GATEWAY_WRITE_MODE=disabled`、所有 domain write flags false、NyxID approval，并保留 ledger/evidence。

开始实现必须使用以下精确命令：

```bash
spec-kitty agent action implement WP05 --agent codex
```

采用 RED → GREEN → REFACTOR；仅修改 frontmatter 中列出的 expanded `owned_files`，不要修改 docs、readiness service、Gateway route 或其他 WP 文件。WP03 对 production composition/write-mode 测试的 ownership 已在其审批后顺序移交给本包。

### Subtask T025: Define the closed live-run model and exact budget rules

**Purpose**

在 `src/domain/live-acceptance.ts` 建立无 I/O 的 typed domain model，使 case catalog、run state、normal budget、Token budget、reservation、confirmed spend 与 evidence status 都能被确定性测试。

**Steps**

1. 先创建 `tests/unit/live-acceptance-budget.test.ts` 的 failing tests，再实现 production code。
2. 定义稳定的 case descriptor inventory，覆盖 core transfer/contract write、Awaken、DAO、NFT 与 Token quote/purchase/create/issue family。
3. 每个 descriptor 至少绑定稳定 `caseId`、domain、chain boundary、write/read classification、scenario cap 与 budget class；不得在 runtime 静默遗漏 case。
4. 将 public status 封闭为 `PASS | BLOCKED_EXTERNAL | NOT_RUN`，将 private run mode 封闭为 `PREFLIGHT | EXECUTING | STOPPED | COMPLETE`。
5. 将 dispatch uncertainty 表示为独立 private state；`UNKNOWN` 不得被折叠成 `FAILED`、`PASS` 或自动 retry。
6. 使用 integer raw units 或项目现有 exact decimal value object 完成所有比较；禁止 `Number` 浮点累计 ELF value/fee。
7. normal budget 只接受显式 cap，且 cap 必须 `> 0`、`<= 2 ELF`；reservation 必须在 prepare 前包含 worst-case value 与 fee。
8. case reservation 必须同时小于等于 descriptor cap、operator 本次明确 cap 和 aggregate remaining amount。
9. reconciliation 后以 confirmed effects 替换 reservation，计算 value、allowance effect 与 fee，并在下一 case 前重新校验 confirmed spend。
10. 重复 confirmation 必须幂等，不得重复扣减；负数、溢出、单位不一致、未知 effect 或 fee 缺失全部 fail closed。
11. Token budget 定义 `UNAPPROVED` 与绑定当前 run/quote digest 的 `APPROVED` 状态，记录 SEED price、worst-case prerequisite count、fee estimate 与 reserve。
12. quote availability、price、chain、contract-set hash、expiry 或 run identity 变化时使 Token approval 失效；不得自动迁移旧批准。
13. 暴露纯函数/小型 value objects 供 runner 与 sanitizer 使用，保持 SRP，禁止在 domain module 读取 env、filesystem、network 或 process state。

**Files**

- Create `src/domain/live-acceptance.ts`（typed model、catalog、exact budget/state functions）。
- Create `tests/unit/live-acceptance-budget.test.ts`（normal/Token budget 与 transition matrix）。

**Validation**

- 证明 normal cap 超过 2 ELF、case cap 超过 scenario bound、reserve 超 remaining、缺 fee 与 duplicate confirmation 均被拒绝。
- 证明 Token 初态始终为 `UNAPPROVED`，normal cap 或旧 quote approval 不能授权 Token purchase。
- 证明每个 catalog case 恰有一个稳定 ID、budget class 与初始 `NOT_RUN` 状态。

### Subtask T026: Persist an owner-only private ledger outside the repository

**Purpose**

实现可中断恢复的本地 run ledger，同时保证 private operational context 永不落入 repository，文件权限始终为 owner read/write only。

**Steps**

1. 在 `scripts/live-acceptance.ts` 中实现窄的 ledger repository；不要把 filesystem concerns 放入 domain model。
2. ledger path 必须由 operator 显式提供绝对路径；拒绝相对路径、repository root 及其任何 descendant。
3. 首次创建时使用 `0600`，读取或更新前再次检查 regular-file ownership/permission；group/other bits 非零时 fail closed。
4. 拒绝 symlink、directory、FIFO/device 等非 regular file target，避免把 ledger 写入意外位置。
5. 使用同目录 owner-only temporary file、flush/close 与 atomic rename 保存完整 JSON，避免 interruption 留下半写文件。
6. parse 时执行 exact-key、schema/version、size、depth、case uniqueness 与 state-transition 校验；未知字段或 malformed ledger 不得被忽略。
7. ledger 记录 runId、revision、UTC timestamps、mode、activeDomain、normalBudget、tokenBudget、rollbackSnapshot 与完整 case inventory。
8. private case 可保留 prepareId、txId、traceId 与必要 public operational context，但仍禁止 credential、private key、mnemonic、keystore、signed bytes 和 raw provider response。
9. 每次 reservation、approval、dispatch observation、reconciliation、stop 与 rollback verification 后立即持久化。
10. restart 必须从 ledger 重建剩余预算和 unresolved state；若发现 `UNKNOWN`、degraded marker 或 inconsistent accounting，只允许 reconcile/close，不允许新 write。
11. 所有 error 使用稳定 code 与 Trace ID/opaque run correlation；message 不得回显 ledger 内容、wallet path、address 或 credential-shaped value。

**Files**

- Modify `scripts/live-acceptance.ts`（private ledger adapter 与 CLI-safe error boundary）。
- Modify `tests/ops/live-acceptance-runner.test.ts`（temporary outside-repo ledger fixtures）。

**Validation**

- 在 temporary directories 中证明新 ledger mode 精确为 `0600`，且 restart 保留 reservation、confirmed spend 与 stop state。
- 证明 inside-repo path、relative path、symlink、world/group-readable file、malformed JSON 与 unknown fields 全部在 write 前被拒绝。
- 证明 test cleanup 只删除测试临时目录，不接触 operator path 或 repository 文件。

### Subtask T027: Build the read-only-first, one-domain live runner

**Purpose**

提供 black-box operator orchestration，使每次 write 都按 preflight → reserve → immutable prepare → same-owner local approval → prepareId-only send → reconcile 顺序执行，并在任何不确定状态立即停止。

**Steps**

1. 为 CLI/parser 与 injected Gateway/readiness/configuration boundaries 先写 ops tests；测试中只用 fakes，不访问 public chain 或真实 provider。
2. 无 execution switch、缺 runId、缺 exact revision、缺 target chain、缺 rollback snapshot、缺 local human acknowledgement 或缺 caps 时，只执行 read-only preflight。
3. write window 必须显式确认 Mobile delivery 未使用、approval provider 为 `LOCAL`、decision owner 与 intent owner 相同；不得添加 automatic local fallback。
4. normal live cases 限定 tDVV；AELF MainChain 只允许 separately approved Token prerequisite/create stages。
5. 开始 case 前读取 readiness、unknown dispatch count、enabled domain flags、balance/fixture/quote 与 ledger；任一 degraded/unknown/mismatch 都不得调用 prepare。
6. 强制 `activeDomain` 单值；切换 domain 前关闭前一 domain、确认无 in-flight/UNKNOWN、持久化 confirmed spend，再启用下一 domain。
7. prepare 前预留 worst-case value + fee；preview 必须展示 chain、contract/method、amount、allowance、expiry、risk 与 payload hash 的 bounded projection。
8. local human approval 后只能发送 preparation reference；runner 不接受 raw transaction、provider method、signed bytes 或 arbitrary payload。
9. duplicate-send check 必须重用同一 prepareId，并验证 durable outcome/in-progress 语义与 zero duplicate effect，不能创建新 prepare 来“验证”。
10. reconcile 必须通过 public result boundary确认 chain outcome 和 actual fees；确认前不得记 `PASS` 或开始下一 write。
11. missing endpoint/asset/authority/balance/fixture/liquidity/stable quote 记录为该 case 的 `BLOCKED_EXTERNAL`，保留原 caseId，不改账户、不提 cap、不执行替代 action。
12. Token quote 可只读记录；purchase 之前必须存在本次 run、当前未过期 quote 的新 explicit Token cap approval，否则保持 `BLOCKED_EXTERNAL`/`NOT_RUN` 并禁止 prepare。
13. readiness degraded、budget mismatch、unexpected allowance、provider/contract drift、secret finding 或 `UNKNOWN` 触发统一 stop path：禁止新 write、持久化原因、进入 `STOPPED`。
14. normal close、exception、signal 与 stop path 均调用 rollback boundary，目标必须为 global writes disabled、全部 domain flags false、approval provider `NYXID`。
15. rollback 后重新读取状态；只有明确验证 write-disabled NyxID 才允许 run 标记 `COMPLETE`，否则保持 `STOPPED` 并返回 non-zero。

**Files**

- Modify `scripts/live-acceptance.ts`（CLI、orchestrator、injected runtime boundaries、signal/finally cleanup）。
- Modify `tests/ops/live-acceptance-runner.test.ts`（read-only default、sequence、stop 与 rollback tests）。

**Validation**

- 证明默认 invocation、缺任一 acknowledgement/cap 及 Token `UNAPPROVED` 都产生 zero prepare/send calls。
- 证明两个 domain 同时 enabled、上一 dispatch `UNKNOWN`、degraded readiness 或 allowance drift 会立即 stop。
- 证明每条 exit path 最终尝试并验证 `GATEWAY_WRITE_MODE=disabled`、domain writes false、NyxID approval。

### Subtask T028: Implement the strict allowlist evidence sanitizer

**Purpose**

从 private ledger 构造最小 public projection，确保公开证据可独立理解，但不存在 account/machine/provider/signing 泄漏，也不能把不充分结果升级为 `PASS`。

**Steps**

1. 先创建 `tests/unit/live-evidence-sanitizer.test.ts` 的 adversarial fixtures，再在 `src/domain/live-acceptance.ts` 实现 pure sanitizer。
2. 使用正向构造，不得 clone、spread、JSON stringify/parse 后删字段，也不得将 generic redaction 当作 allowlist 的替代品。
3. root 仅输出 `revision`、`generatedAt`、`cases`；case 仅输出 schema 允许的 `caseId`、`executedAt`、`chainId`、`status`、`boundedValue`、`effectCount`、`transactionReference`、`observation`、`prerequisite`。
4. 对 revision、UTC、caseId、chain enum、status enum、length 与 effectCount bounds 执行 fail-closed validation，并保持 deterministic case ordering。
5. `PASS` write 必须来自 private reconciliation state `CONFIRMED`，具有 confirmed public transaction reference、bounded value/quantity 与 exactly observed effect count。
6. automated test、dry-run、mock、schema/provider-contract success、provider “submitted” response、prepareId 或 unknown/pending dispatch 均不能生成 `PASS`。
7. external gaps 只能投影为 `BLOCKED_EXTERNAL`，且必须有 bounded prerequisite；不得因缺 evidence 从 catalog 删除 case。
8. unresolved `UNKNOWN` 在 public projection 中不得成为 `PASS`；保留 case 为非成功状态并使用最小、真实 observation 表达已停止等待 reconciliation。
9. `NOT_RUN` 必须包含 execution timestamp/revision/bounded observation；所有 catalog case 必须且只能出现一次。
10. 对所有 string field 执行内容 boundary，拒绝 address、wallet/account identifier、Unix/Windows/file URL local path、credential/auth material、provider payload/raw response 与 signed bytes。
11. public transaction reference 是唯一允许的 public chain identifier 类别；必须验证为 bounded canonical reference，且不得携带 address、query credential、userinfo 或本机 URL/path。
12. 不允许未知 nested object/array 进入 public row；`observation` 与 `prerequisite` 必须是短、结构化来源生成的文本，不接受 raw provider message。

**Files**

- Modify `src/domain/live-acceptance.ts`（public projection types 与 pure allowlist sanitizer）。
- Create `tests/unit/live-evidence-sanitizer.test.ts`（truthfulness、completeness、content-boundary fixtures）。

**Validation**

- 对每个 forbidden key/value class 注入顶层、嵌套、大小写/分隔符变体，证明输出拒绝而非仅替换为 `[REDACTED]`。
- 证明 confirmed transaction reference 可保留，但 address、wallet ID、local path、credential、raw response 与 signed bytes 为零。
- 证明缺 confirmation/reference 的 `PASS` 输入、重复/遗漏 case 与 unknown schema field 全部失败。

### Subtask T029: Publish deterministic JSON and bilingual Markdown evidence

**Purpose**

将同一个已验证 public projection 确定性渲染为 WP08 可提交的 JSON 与中英双语 Markdown，确保两种格式不会出现 status 漂移或第二条泄漏路径。

**Steps**

1. 创建 `scripts/publish-live-evidence.ts`，只读取 operator 明确指定的 private ledger，并复用 T028 sanitizer。
2. 读取前验证 ledger 位于 repo 外且 mode 为 `0600`；拒绝从 stdin dump、tracked fixture 或 permissive file 发布。
3. 要求显式 JSON 与 Markdown output paths；library/测试不得默认写入 WP08-owned `docs/` 文件。
4. JSON 使用 stable ordering、final newline，并严格匹配 `contracts/live-evidence.schema.json` 的 field inventory 与 status/chain bounds。
5. Markdown 必须仅从 sanitized projection 渲染，不得再次访问 private row、provider payload、env、wallet/config path 或 raw response。
6. 每个 case 输出相同 revision、UTC、chain、bounded value/quantity、status、public transaction reference（适用时）与简短双语 observation/prerequisite。
7. 明确解释 `PASS`、`BLOCKED_EXTERNAL`、`NOT_RUN`；不得把 automated coverage 或外部缺口写成 live-chain PASS。
8. 对 Markdown control characters、table delimiters、HTML/link injection 与 overlong text 做 bounded escaping，避免内容逃逸 allowlist。
9. 输出前后运行 public boundary assertion；任一 secret/path/address finding 时不创建或替换目标文件。
10. 使用 temporary sibling + atomic rename 写两种 artifact；若其中任一失败，不得留下 JSON/Markdown revision 不一致的成功表象。
11. publisher 不批准 budget、不切换 write flags、不发起 prepare/send，也不改变 private ledger 的 case status。

**Files**

- Create `scripts/publish-live-evidence.ts`（CLI、schema-aligned JSON 与 bilingual Markdown renderer）。
- Modify `tests/unit/live-evidence-sanitizer.test.ts`（deterministic rendering helpers 如放在 shared domain）。
- Modify `tests/security/live-evidence-boundary.test.ts`（cross-format leak assertions）。

**Validation**

- 同一 ledger 重复生成 byte-stable JSON/Markdown；两者 case count、order、revision 与 status 完全一致。
- 以 JSON parse/schema inventory 和 Markdown table assertions 证明所有 catalog case 都存在且无额外字段。
- 发布失败时证明旧 artifact 不被部分覆盖，且 error/log 不回显 private source path 或内容。

### Subtask T030: Wire safe commands and prove the end-to-end boundary

**Purpose**

把 runner/publisher 接入现有 pnpm surface，并通过 ops/security tests 证明默认无写入、live cap、Token approval isolation、truthful evidence 与最终 rollback。

**Steps**

1. 在 `package.json` 仅添加指向两个新 TypeScript scripts 的 operator commands；不要添加 postinstall、自动 live hook 或 secret-bearing argument default。
2. command help 必须把 read-only preflight 标为默认，把 write execution 标为显式 opt-in，并说明 private ledger 必须在 repo 外且为 `0600`。
3. 在 `tests/ops/live-acceptance-runner.test.ts` 建立 injected call log，断言完整顺序和每个 stop point 之前/之后的零额外 write。
4. 添加 normal aggregate 2 ELF including fees、smaller per-case caps、reservation-before-prepare 与 confirmed-spend-before-next-case 的 regression matrix。
5. 添加 Token quote-first matrix：`UNAPPROVED`、normal cap、expired approval、changed quote/contract set/runId 均不能购买；只有本次显式 cap 可继续。
6. 添加 external gap matrix，确保 endpoint/asset/authority/balance/fixture/liquidity/quote 缺口输出 `BLOCKED_EXTERNAL` 且没有 substitute action。
7. 在 `tests/security/live-evidence-boundary.test.ts` 使用 sentinel address、wallet ID、home/workspace path、Bearer/API key、provider payload、raw response 与 signed bytes 扫描 JSON、Markdown、stdout/stderr/error。
8. 证明 private ledger 绝不被 public publisher 原样复制，public row unknown fields 被拒绝，transaction reference 不会携带 account address。
9. 证明 signal/exception/UNKNOWN/degraded paths 都执行 stop、保留 evidence，并最终恢复 write-disabled NyxID；若验证失败则 non-zero 且不标 COMPLETE。
10. 运行 focused tests、typecheck、lint、build 与 secret scan；不得通过放宽既有 scanner、coverage threshold 或 assertion 使测试通过。
11. 检查 `git diff --name-only` 仅包含 frontmatter 声明的 owned paths；创建至少一个符合 English git-cz + Emoji 的 WP05 implementation commit，不执行 push。

**Files**

- Modify `package.json`（仅新增 safe runner/publisher scripts）。
- Create `src/domain/transaction-effect.ts` and modify the AELF node adapter/schema/query service to expose one closed typed confirmed-effect projection; `rawDetails` remains diagnostic-only and cannot authorize PASS or budget settlement.
- Modify `src/app.ts`, `src/config/write-mode.ts`, `src/plugins/write-mode.ts` and their production composition/completeness tests so CORE and a provider domain can never be writable together.
- Modify `vitest.config.ts` so all three WP05 critical modules fail below 95% lines / 90% branches.
- Modify `tests/ops/live-acceptance-runner.test.ts`（end-to-end orchestration matrix）。
- Create `tests/ops/live-acceptance-production-composition.test.ts` for real `buildApp`, persisted repository, duplicate observation, and fresh-process restart proof.
- Create/modify `tests/security/live-evidence-boundary.test.ts`（public/private boundary matrix）。

**Validation**

- `pnpm exec vitest run tests/unit/live-acceptance-budget.test.ts tests/unit/live-evidence-sanitizer.test.ts tests/ops/live-acceptance-runner.test.ts tests/security/live-evidence-boundary.test.ts`
- `pnpm typecheck`
- `pnpm lint`
- `pnpm build`
- `pnpm secret:scan`
- 所有 validation 使用 fake/in-memory transport；不得在实现或 review 期间执行真实 transaction。

## Definition of Done

- [ ] 已通过精确命令 `spec-kitty agent action implement WP05 --agent codex` 启动实现，并首先加载 `node-norris` profile。
- [ ] T025–T030 全部完成，diff 仅包含 frontmatter 声明的 expanded `owned_files`，且 `create_intent` 与实际创建文件一致。
- [ ] runner 无参数/缺 acknowledgement 时严格 read-only，任何 automated test 都产生 zero live prepare/send/broadcast。
- [ ] normal aggregate cap 不超过 2 ELF including fees，每个 case 使用更小 cap，reservation 与 confirmed spend 在下一 write 前一致。
- [ ] Token budget 初态为 `UNAPPROVED`，独立于 normal budget；无本次 quote-bound explicit cap 时绝不 purchase SEED。
- [ ] immutable prepare、same-owner local human approval、prepareId-only send、exactly-once result 与 reconciliation 顺序不可绕过；Mobile delivery 未被调用。
- [ ] one-domain-at-a-time、degraded/UNKNOWN stop 与 no-substitute `BLOCKED_EXTERNAL` 均有自动化证明。
- [ ] production `buildApp` route guard 证明 CORE 与任一 provider domain 不会同时可写；测试不替换 app composition。
- [ ] confirmed value、allowance、fee、effect count 与 duplicate outcome 只来自 closed typed transaction-effect projection，不解析 `rawDetails`。
- [ ] fresh READY→external-gap 在同一 case 持久化准确 `BLOCKED_EXTERNAL`，所有 early/final persistence fault 都通过 outer cleanup 验证 rollback。
- [ ] fresh-process restart 使用持久化 Gateway/private-ledger repositories；第二次相同 send 的 zero additional transaction/effect 有 typed durable evidence。
- [ ] private ledger 仅允许 repo 外 absolute path，mode 精确 `0600`，restart/atomic persistence/error redaction tests 通过。
- [ ] public JSON 符合 `live-evidence.schema.json`，Markdown 与 JSON 同源、双语、case-complete 且 deterministic。
- [ ] public output 对 address、wallet ID、local path、credential、provider payload/raw response 与 signed bytes 的 findings 为零。
- [ ] `PASS` 只来自 confirmed public transaction result；WP08 无法用 dry-run、mock、provider submission 或 external gap 伪造 PASS。
- [ ] 所有 normal/exception/signal stop path 都尝试并验证最终 write-disabled NyxID approval；验证失败不得标记 COMPLETE。
- [ ] focused Vitest、typecheck、lint、build 与 secret scan 全部通过；runner、publisher、live-acceptance domain 各自达到 lines 95%、branches 90%，未削弱现有测试或安全门禁。
- [ ] 至少存在一个 WP05 implementation commit，使用 English git-cz + Emoji；未执行 `git push`。

## Risks

- **Floating-point 或 fee 漏算突破预算**：统一 exact raw units，prepare 前 reserve worst-case value + fee，confirmation 后按 effect 幂等结算。
- **旧 Token approval 被误复用**：approval 绑定 runId、quote/contract-set digest、expiry 与 cap，任一变化即回到 `UNAPPROVED`。
- **CLI 默认值意外开启 write**：默认唯一行为是 read-only preflight，执行所需字段缺一即不调用 prepare。
- **多 domain 并发导致归因不清**：activeDomain 为单值，切换前必须关闭、reconcile 并持久化前一 domain。
- **interruption 留下 write-enabled 状态**：signal/finally 统一 stop/rollback，再读验证；失败保持 STOPPED 并 non-zero。
- **私有 ledger 泄漏或被提交**：强制 repo 外 absolute path、regular file、`0600`、atomic save，并拒绝 permissive/symlink target。
- **sanitizer 演变为 denylist redaction**：只从 contract allowlist 新建 projection，对未知字段和敏感内容 fail closed。
- **WP08 夸大结果**：PASS 需要 private confirmed reconciliation + public transaction reference；external gaps 固定为 BLOCKED_EXTERNAL。
- **transaction reference 与 address 混淆**：仅允许 canonical public transaction reference，其他 account/address identifier 全部拒绝。

## Reviewer Guidance

先审查 safety model，而不是 CLI 文案。重点追踪一次 normal case 的 `reserve → prepare → approve locally as same owner → send prepareId → reconcile → settle`，确认任何分支都不能跳过 reserve、approval 或 confirmed-spend gate。

单独追踪 Token path：normal 2 ELF cap 不得授权 Token；初始与 drift 后状态必须为 `UNAPPROVED`；只有绑定当前 run、未过期 quote、contract set、fees 与 reserve 的新 explicit cap 才能允许 purchase。

检查 runner 的所有 fail-closed path，包括 degraded readiness、第二 domain enabled、unexpected allowance、budget mismatch、provider drift、secret finding 和 dispatch `UNKNOWN`。每条路径都应停止新 write、保留 ledger，并验证最终 `GATEWAY_WRITE_MODE=disabled`、domain flags false、approval provider `NYXID`。

对 sanitizer/publisher 做 adversarial review：确认它从 allowlist 构造新对象，JSON 与 Markdown 都不读取 raw private fields；地址、wallet ID、local paths、credentials、provider payloads/raw responses 与 signed bytes 在 artifact 和 diagnostics 中都为零。

最后确认 WP08 不能把 automated/dry-run/mock/provider-contract result 或 external gap 标成 PASS；缺真实外部条件必须为 `BLOCKED_EXTERNAL`，缺本次 Token cap 不得 purchase，confirmed public transaction reference 缺失时必须拒绝 PASS。

从 repository root 的 assigned WP workspace 运行：

```bash
spec-kitty agent action implement WP05 --agent codex
```

独立执行 focused tests、typecheck、lint、build、secret scan，并核对 `git diff --name-only` 只包含本 WP frontmatter 的 expanded owned paths。必须删除/绕过 fake `buildApp`、`rawDetails` 或 rollback finally 时观察关键 tests 转红；不要运行 live transaction，也不要 push。

## Activity Log

- 2026-08-06T06:08:08Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=82955 – Assigned agent via action command
- 2026-08-06T07:14:02Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=82955 – Ready for independent review
- 2026-08-06T07:15:09Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=82955 – Started review via action command
- 2026-08-06T09:00:08Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=82955 – Started implementation via action command
- 2026-08-06T09:53:38Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=82955 – Ready for independent review
- 2026-08-06T09:56:14Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=82955 – Started review via action command
- 2026-08-06T10:13:32Z – user – shell_pid=82955 – Moved to planned
- 2026-08-06T10:19:41Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=82955 – Started implementation via action command
- 2026-08-06T11:04:16Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=82955 – Ready for review
- 2026-08-06T11:05:36Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=82955 – Started review via action command
- 2026-08-06T11:20:50Z – user – shell_pid=82955 – Moved to planned
- 2026-08-06T13:33:34Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=82955 – Started implementation via action command
- 2026-08-06T14:47:59Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=82955 – Cycle 4 complete at 4ce2e16: WP05 focused, coverage, type, lint, build, provider, security, catalog, and fresh PostgreSQL gates passed; full suite retains four dependency-owned failures.
- 2026-08-06T14:49:25Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=82955 – Started review via action command
- 2026-08-06T15:06:45Z – user – shell_pid=82955 – Moved to planned
- 2026-08-06T15:11:21Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=82955 – Started implementation via action command
- 2026-08-06T15:28:19Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=82955 – Cycle 5 complete at f32e614: fresh child proves zero Gateway prepare/send and worker writes, unchanged durable typed state, persisted UNKNOWN_DISPATCH reconcile-only control, and deletion-sensitive guard failure; focused/coverage/static/security/fresh-DB PostgreSQL passed.
- 2026-08-06T15:29:17Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=82955 – Started review via action command
- 2026-08-06T15:38:36Z – user – shell_pid=82955 – Review passed: independent cycle 5 evidence supersedes rejected cycle 4 artifact; restart guard mutation is red, fresh child zero-write durable invariants and all WP05 gates passed
