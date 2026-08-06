---
affected_files: []
cycle_number: 1
mission_slug: 12-live-transaction-acceptance-01KZAHY3
reproduction_command:
reviewed_at: '2026-08-06T17:11:12Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP06
---

# WP06 Review Cycle 1 — Request Changes

Reviewer: `reviewer-renata`  
Reviewed commit: `9ee3b0f89c5b3cba69ca19ffbe513bce72544cf6`  
Reviewed at: `2026-08-06T17:08:40Z`

## Verdict

`REQUEST CHANGES`。WP06 的 exact 72 catalog、strict Token send schema、GET-only traffic、独立 Token cap、secret-safe failure 与 safe closeout 大部分证据成立，但以下行为缺口会产生 false-green readiness，且当前 release gate 仍为红，不能批准。

## Findings

### [P1] Stale Token quote 在 domain doctor 中被报告为 PASS

- `scripts/domain-provider-doctor.ts:166-175` 在 runtime 模式下仍用 `staticTokenReadiness(...)` 生成 Token phase，完全忽略 runtime Token quote 状态。
- `scripts/domain-provider-doctor.ts:485-523` 只检查 `quoteEnabled` 与静态 `contractSet`；只要配置存在，`token.read` 即为 `PASS`，没有 freshness、expiry、quote status 或 runtime observation 校验。
- 独立探针向 runtime readiness 注入 `quote.status=stale`、已过期时间与 2030 检查时间，实际结果仍为 `token.read=PASS`，且 `blocking=[]`。
- 这违反 T034、FR-010 与 Reviewer Guidance：stale/unknown quote 必须为 `BLOCKED_EXTERNAL`，并在 prepare/send 前关闭 live window。

需要的修复证据：使用 dependency-provided typed runtime seam 暴露并验证 Token quote freshness、chain contract completeness 和独立 cap 状态；若该 seam 不存在，按 WP prompt 报告 dependency gap，不得以静态配置替代。新增 stale/unknown quote 的 production-seam test，断言 blocking check、Token prepare、Token send 均 fail closed，且 raw quote/provider context 不泄漏。

### [P1] UNKNOWN / 多 active family 等全局 blocker 只关闭 send，没有关闭 prepare

- `scripts/domain-provider-doctor.ts:180-184` 计算 blocker 后调用 `blockAllSends`。
- `scripts/domain-provider-doctor.ts:721-736` 仅重写每个 domain 的 `send`，保留原来的 `prepare=PASS`。
- `tests/ops/domain-provider-doctor.test.ts:247-292` 对 multiple active families、durable `UNKNOWN` 和 dispatch read failure 也只断言 send 非 PASS，没有断言 prepare 被关闭。
- 因此报告可以同时出现 `activation-boundary=BLOCKED_EXTERNAL` 与某个 `prepare=PASS`，违反 Reviewer Guidance 中“each must block before prepare/send”的状态语义，并给调用方留下错误的 phase-level 可执行信号。

需要的修复证据：所有会关闭 live window 的 blocker 必须同时把相关 prepare/send phase 映射为 `BLOCKED_EXTERNAL`；测试逐域断言零 `prepare=PASS`、零 `send=PASS`，并证明删除该 fail-closed 映射后测试会因可观察状态错误而失败。

### [P2] NyxID approval doctor 仍是 count-only catalog check

- `scripts/nyxid-approval-doctor.ts:139-147` 只以 `catalogOperationCount === 72` 判定 `CATALOG_COVERAGE=pass`。
- 对应测试只把 65 改为 72；将任意 approved operation 替换为 unexpected operation、同时保持 count=72，doctor 仍会 PASS。
- 这不满足 Reviewer Guidance 的“Reject count-only checks”。虽然独立 exact-catalog gate 能捕获 drift，但 standalone NyxID doctor 仍会输出 false-green catalog coverage。

需要的修复证据：doctor 必须消费 exact set/digest/attestation，而不是裸 count；新增保持 72 数量但替换一个 operation ID 的 mutation case，并断言 doctor fail closed。不要复制一份可漂移的 mutable expected array。

### [P2] Release gate 剥离了错误的 NyxID doctor URL 环境变量名

- `scripts/release-gate.ts:163-183` 删除 `NYXID_APPROVAL_DOCTOR_BASE_URL` 与 `NYXID_APPROVAL_DOCTOR_URL`。
- 实际 doctor 在 `scripts/nyxid-approval-doctor.ts:248-250` 使用 `NYXID_APPROVAL_DOCTOR_GATEWAY_BASE_URL`、`NYXID_APPROVAL_DOCTOR_OPERATOR_READINESS_URL` 与 admin token。
- `tests/ops/release-gate.test.ts:175-198` 也只注入不存在的旧 `...BASE_URL`，因此测试未覆盖真实变量。
- 独立探针确认：无关 `full-test` child 收到了真实 `...GATEWAY_BASE_URL` 与 `...OPERATOR_READINESS_URL`，仅 admin token 被剥离。私有 endpoint context 被无必要地传播给其他 child，降低 least-privilege 与 secret-safe failure 边界。

需要的修复证据：仅 NyxID doctor stage 接收实际使用的三个变量；所有无关 child 对三个变量均为 `undefined`。测试必须引用 production 中真实变量名，并覆盖 private-host sentinel。

### [P1 release gate] 当前 README/docs sync 与 coverage gate 不通过

- `README.md` 与 `README_EN.md` 仍声明 65-operation catalog；例如 `README.md:9,35,113,227,321` 与 `README_EN.md:35,112,229,331`。
- `pnpm test`：`1 failed | 1798 passed | 18 skipped`，失败为 `tests/contract/readme-api-sync.test.ts`。
- `pnpm test:contract`：`1 failed | 50 passed`；`pnpm docs:api:check` exit 1。
- `pnpm test:approval-coverage` 因同一 contract failure 退出，未生成 `coverage/coverage-summary.json`，所以 critical 95/90 coverage verifier 无法成立。
- NFR-005 与 T036 要求 contract/documentation-sync/coverage gates 通过。README 可能属于下游 WP07 ownership，但在依赖/ownership 未协调前，WP06 的 canonical release sequence 不能声称可通过。

需要的修复证据：由正确 owner 同步中英文 README 的 generated API section 与 72-operation narrative，或在 mission dependency/acceptance artifact 中明确、可执行地协调下游 ownership；随后重跑 full test、contract、docs sync、coverage generation 与 `verify:approval-coverage`。WP06 不应越界直接修改未拥有的 README。

## Exact 72 Independent Verification

已逐项比较 WP03 冻结的 72 个 `{method, path, operationId}` 与当前 build 后 runtime OpenAPI，不是 count-only：

- expected/generated：`72 / 72`
- missing：`[]`
- unexpected：`[]`
- duplicate：`[]`
- forbidden：`[]`
- validator：`valid=true`
- Token operations 66–72 精确为 quote、SEED prepare/send、create prepare/send、issue prepare/send。
- 三个 Token send schema 均仅含 required `prepareId`，且 `additionalProperties=false`。

该项 PASS；上述 NyxID doctor count-only finding 是另一条独立路径的问题。

## Negative-path Evidence

- `UNKNOWN`：operator readiness 与 domain doctor global activation 均会 degraded/block；但 phase-level prepare 未被关闭，见 Finding 2。
- 多 active domains：operator readiness degraded，doctor activation blocked；但 phase-level prepare 未被关闭，见 Finding 2。
- stale Token quote：runner/dependency tests 通过；domain doctor 探针 false-green，见 Finding 1。
- 未批准独立 Token cap：`sanitizeLiveEvidence` / final evidence 拒绝 Token PASS，PASS。
- 旧 worker capability：production-composed operator readiness test 将旧 worker 降级，PASS；compiled worker exact 21 set 也通过。
- GET-only doctor：只观察到 `GET /health`、`GET /openapi.json`、`GET /admin/operator-readiness`，无 quote/prepare/send/write traffic，PASS。
- secret-safe failures：security tests 与 adversarial sentinels PASS；release child env isolation 仍有 Finding 4。
- final closeout：private-ledger parser/final evidence 要求 COMPLETE、无 active domain、无 UNKNOWN、safe digest 为 write-disabled + zero domains + NyxID，PASS。

## Test Evidence

- Focused WP06 + dependency seams：10 files / 128 tests PASS。
- Stale quote / Token cap focused dependency tests：10 PASS，199 skipped by name filter。
- Full suite：125 files PASS、1 file FAIL、3 skipped；1798 PASS、1 FAIL、18 skipped。
- Security：80/80 PASS；secret scan PASS；health secret cases 2 PASS。
- Provider：399 PASS、1 skipped。
- Ops：181/181 PASS。
- Contract：50 PASS、1 FAIL（README API sync）。
- `build`、`lint`、`typecheck`、`worker:build`、`verify:catalog`、provider runtime smoke、completion audit、dependency audit：PASS。
- Coverage generation/verifier：BLOCKED by README contract failure；无 summary artifact。
- PostgreSQL/load：NOT_RUN；未提供显式真实 test DSN，未用 SQLite/in-memory 伪造。
- Live write / push：均未执行。

## Anti-pattern Checklist

1. Dead code — PASS：新增 public release/doctor surfaces 均有 CLI production caller；未新增孤立 module。
2. Synthetic-fixture test — PASS：FR assertions 调用 production service/doctor/validator/sanitizer seams；但缺失 negative cases归入 FR coverage。
3. Silent empty return — PASS：新增 catch path 使用 bounded fail-closed error/status；未发现无理由 silent empty success。
4. FR coverage — FAIL：stale quote doctor 与 blocker-before-prepare 缺少有效断言；NFR-005 当前为红。
5. Frozen surface — PASS：commit 未修改 WP02–WP05 dependency-owned/frozen catalog、runner、ledger files。
6. Locked decision — FAIL：stale quote false-green 与 blocker/prepare 矛盾违反 mission fail-closed decision。
7. Shared-file ownership — N/A：lane-f 仅 WP06；commit 修改的 11 个文件全部位于 frontmatter literal `owned_files`（prompt 文案误写为 ten）。
8. Production fragility — PASS：新增 fail-loud exceptions 位于 release CLI/gate validation，并被 stable public error boundary 收敛；未见 transient request handler bare raise。

## Scope / Process Notes

- Commit message `✨ feat(WP06): harden live acceptance release gates` 符合 English git-cz + Emoji。
- `git diff --check` PASS；无 skipped/only test 新增。
- WP prompt wrapper 已解析为 `reviewer-renata`，但 WP frontmatter 仍为 `agent_profile: node-norris` / `role: implementer`；退回 implementation 时该值正好符合 implementer resume context，无需额外修改。
- `section:code-review-checklist` 与 `section:terminology-canon` 两个 prompt 指定 selector 在 Spec Kitty 3.2.5 均返回 section not found；本 review 使用 prompt 内嵌 checklist 与 `.kittify/charter/charter.md` 中对应 directives 完成门禁。
