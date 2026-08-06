---
affected_files: []
cycle_number: 3
mission_slug: 12-live-transaction-acceptance-01KZAHY3
reproduction_command:
reviewed_at: '2026-08-06T18:26:58Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP06
---

---
affected_files:
- src/adapters/eforest-adapter.ts
- tests/ops/domain-provider-doctor.test.ts
cycle_number: 3
mission_slug: 12-live-transaction-acceptance-01KZAHY3
reproduction_command: "pnpm exec vitest run tests/ops/domain-provider-doctor.test.ts --testNamePattern 'production-composed serialized readiness path'"
reviewed_at: '2026-08-06T18:25:25Z'
reviewer_agent: reviewer-renata
verdict: rejected
wp_id: WP06
---

# WP06 Review Cycle 3 — Request Changes

Reviewer: `reviewer-renata`
Reviewed cycle-3 commit: `f2c6988acefb57a55ba052c1b7fd43ba667b4ca5`
Reviewed lane HEAD: `1fa0194ad788580b1f346397984b7cbbe8c97075`
Reviewed at: `2026-08-07T02:25:25+08:00`

## Verdict

`REQUEST CHANGES`。Cycle 2 要求的 `EforestAdapter → app composer → OperatorReadinessService sanitizer → admin OpenAPI/serializer → domain doctor` production HTTP path 已接通；fresh、missing、unknown、stale、expired 与 incomplete-contract cases 均经过真实 Fastify route，四层 wiring mutation 也都会令 focused tests 变红。当前仍有一个 P1 false-green：fresh quote 之后替换一个结构仍合法的 reviewed contract，endpoint 与 doctor 继续报告 exact contract readiness，违反 WP06 provider/contract drift fail-closed invariant，因此不能批准。

## Blocking Finding

### [P1] Fresh quote 后的 exact contract-set drift 仍被报告为 PASS

- `src/adapters/eforest-adapter.ts:148-153` 的私有 quote readiness 只保存 quote status 与 expiry，没有保存 quote 时的 `contractSetHash`。
- `src/adapters/eforest-adapter.ts:283-331` 虽然为 quote 计算并返回 `contractSetHash`，但 attestation state 未保留该 digest。
- `src/adapters/eforest-adapter.ts:335-347,391-427` 的 `getTokenReadinessAttestation()` / `tokenContractsStatus()` 只重新验证配置结构与固定 metadata；没有将当前 exact contract set 与 fresh quote 绑定的 contract set 比较。
- `tests/ops/domain-provider-doctor.test.ts:341-380,520-632` 的 production HTTP matrix 只覆盖整个 `contractSet` 被删除的 incomplete case，没有覆盖保持完整结构、合法地址与相同 count 的 contract replacement。

独立只读 replay：

1. 使用真实 `EforestAdapter`、`buildApp`、`GET /tokens/seeds/quote?symbol=AGENT` 取得 fresh quote。
2. 在同一运行时把 `tokenLifecycle.contractSet.chains.AELF.contracts.multiToken` 替换为另一个格式合法的 AELF 地址；其余 provider/version/schema/TTL/chain shape 不变。
3. 经真实 `GET /admin/operator-readiness` serializer，再由 `runDomainProviderDoctor` 仅以 GET 重放 `/health`、`/openapi.json`、`/admin/operator-readiness`。

实际结果：

- endpoint Token attestation：`{status:"ready", quote:{status:"fresh"}, contracts:{status:"ready"}}`；预期 degraded/incomplete（或等价闭合 drift 状态）。
- doctor Token read：`PASS`；预期 `BLOCKED_EXTERNAL`。
- doctor prepare/send 在该 fixture 中因另一 aggregate activation blocker 被关闭，但 contract drift 本身没有关闭 Token read，也没有形成独立 blocking attestation。
- drift address sentinel 未出现在 endpoint、doctor JSON 或 formatted report；所有 doctor request 均为 GET。由此排除泄漏、认证或副作用噪声，确认是 exact-attestation 语义缺口。

这直接违反：

- WP06 invariant 6：provider/contract drift closes the live window before another prepare or send。
- T034：partial/drifted AELF/tDVV contracts 必须为 `BLOCKED_EXTERNAL`。
- `plan.md:221`：black-box integration 必须覆盖 `changed contract set`。
- Cycle 2 remediation：只有 `fresh + exact contracts` 才允许 Token read readiness 为 `PASS`。

需要的修复证据：

1. 在 adapter 私有状态中把 fresh quote 与 quote-time exact contract-set digest 绑定；生成 attestation 时重新计算当前 typed contract set，只有 digest 完全相同且配置完整时才允许 `status=ready`。digest 只在内部比较，不得进入 endpoint、doctor 或 report。
2. 新增 production-composed HTTP case：fresh quote 后替换一个结构合法的 AELF 或 tDVV contract。断言 endpoint Token status degraded、doctor Token read/prepare/send 均为 `BLOCKED_EXTERNAL`，并断言 contract hash、旧/新地址、symbol、quoteId 与 raw provider sentinel 全部不泄漏。
3. 测试必须继续经过真实 adapter、quote route、app composer、sanitizer、admin serializer 与 doctor；不得以手写 readiness fixture 替代。
4. 保留现有 fresh/missing/unknown/stale/expired/incomplete cases 与四层 anti-vacuity mutation 证据。

## Cycle 2 Finding Replay

1. **Production typed seam** — PASS。`f2c6988` 增加 closed `EforestTokenReadinessAttestation`，app composer 调用 adapter，service sanitizer 重建 closed shape，admin schema 要求该 shape，doctor 消费 serialized response。
2. **Fresh / missing / unknown / stale / expired / incomplete contracts** — PASS for implemented cases。真实 route matrix 6/6 PASS；fresh Token read 为 `PASS`，其余 Token read 为 `BLOCKED_EXTERNAL`，且 aggregate blocker 将所有 domain prepare/send 关闭。
3. **Changed exact contract set** — FAIL。结构合法的 contract replacement 仍为 endpoint ready、doctor Token read PASS，见 blocker。
4. **Redaction** — PASS。Production HTTP case 证明 symbol、raw provider sentinel、地址与路径不进入 endpoint/doctor/report；service sanitizer 的 adversarial case 同时剥离 `quoteId`、`contractSetHash`、provider/raw fields；OpenAPI Token schema 只含闭合 status enums 且 nested `additionalProperties=false`。
5. **GET-only / zero live effect** — PASS。Production replay 只观察到 GET；未调用 live signer/provider write、未修改 operator ledger、未运行 live/final-evidence command。
6. **Anti-vacuity wiring mutations** — PASS。四个 detached temp clone 基于 `f2c6988`，断开后 focused production-route tests 均 exit 1：adapter 4 failures、composer 6、sanitizer 6、schema 7（含 OpenAPI contract）。临时 clones 已移入系统 Trash；原实现树未修改。

## Fresh Gate Evidence

- Focused cycle3 contract/integration/doctor：3 files / 50 tests PASS。
- Production-composed Token matrix：6/6 PASS（fresh、no quote、unknown、stale、expired、incomplete contracts）。
- Full suite：126 files PASS、3 skipped；1816 PASS、18 skipped；exit 0。
- Contract：7 files / 51 tests PASS；exit 0。
- Security：secret scan PASS；13 files / 80 tests PASS；health secret cases 2 PASS、6 skipped；exit 0。
- Provider：20 files；399 PASS、1 skipped；exit 0。
- Ops：8 files / 192 tests PASS；exit 0。
- Build、lint/typecheck、`verify:catalog`、`docs:api:check`：PASS；catalog 为 exact 72，双语 README 与 runtime 72 operations 同步。
- Fresh coverage summary：lines `87.47%`、branches `82.27%`、functions `91.89%`、statements `87.05%`。
- Critical coverage verifier：9 sensitive modules；exit 0。
- `git diff --check f2c6988^..f2c6988`：PASS。
- PostgreSQL/load：NOT_RUN；未提供显式真实 test DSN，未用 SQLite/in-memory 冒充该 gate。
- Live write、operator ledger mutation、push：均未执行。

## Contract Round-Trip

- `contracts/token-lifecycle.openapi.yaml` — PASS。七个 Token operationId 与 runtime exact catalog 一致；三个 send body 均只允许 required `prepareId` 且 `additionalProperties:false`。
- `contracts/live-evidence.schema.json` — orthogonal to cycle3 wiring；existing final-evidence/security gates保持 exact `PASS | BLOCKED_EXTERNAL | NOT_RUN`、confirmed transaction reference/effect count 与 positive allowlist，无 cycle3 shape drift。
- SSOT mirror — PASS。`verify:catalog` 将 runtime exact 72 operations 与 canonical catalog 比较，无 missing/unexpected/duplicate/forbidden；不是 count-only。

## Anti-pattern Checklist

1. **Dead code** — PASS。`getTokenReadinessAttestation` 有唯一 production caller `src/app.ts:1015`；schema/sanitizer/doctor 均有 production call chain。
2. **Synthetic-fixture test** — PASS for cycle2 remediation cases。新增 6-case matrix调用真实 quote route、readiness route 与 doctor；但 changed-contract case 缺失归入 FR coverage blocker。
3. **Silent empty return** — PASS。新增 catch 只把 contract config 校验映射为 bounded `incomplete`，没有 silent empty success。
4. **FR coverage** — FAIL。provider/contract drift fail-closed invariant 与 plan 的 changed-contract black-box case未覆盖且实际 false-green。
5. **Frozen surface** — PASS。Cycle 3 ownership correction明确把 adapter、app composer、admin schema 转交 WP06；`f2c6988` 仅修改 8 个 frontmatter-owned files。
6. **Locked decision** — FAIL。结构合法 contract drift 仍为 readiness/doctor PASS，违背 WP06 invariant 6。
7. **Shared-file ownership** — PASS。WP prompt `Cycle 3 ownership correction` 明确记录 sequential ownership；WP07 仍需基于修复后的 WP06 revision 同步。
8. **Production fragility** — PASS。新增 fail-loud quote errors由既有 bounded HTTP/doctor boundary 收敛；未新增 transient request/worker bare rethrow。

## Downstream Impact

WP07 depends on WP06。修复并重新进入 review 后，WP07 必须基于最新 WP06 lane/reviewed revision rebase 或重新同步，且不得在文档中把“fresh quote + merely well-formed current config”描述为 exact-contract preflight success。

## Process Notes

- Commit message `🐛 fix(WP06): wire Token readiness through production HTTP` 符合 English git-cz + Emoji；未 push。
- Review prompt 指定的 `section:code-review-checklist` selector 在当前 Spec Kitty 安装中返回 `No charter section found`；本轮使用 prompt 内嵌 anti-pattern checklist、action-scoped directives 与 reviewer-renata profile 完成门禁。
- `.spec-kitty/review-lock.json` 为官方 review invocation metadata；未作为实现变更评审或提交。
