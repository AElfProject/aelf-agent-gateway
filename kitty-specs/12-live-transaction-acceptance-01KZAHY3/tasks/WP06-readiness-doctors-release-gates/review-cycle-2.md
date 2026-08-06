---
affected_files: []
cycle_number: 2
mission_slug: 12-live-transaction-acceptance-01KZAHY3
reproduction_command:
reviewed_at: '2026-08-06T17:49:44Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP06
---

# WP06 Review Cycle 2 — Request Changes

Reviewer: `reviewer-renata`  
Reviewed cycle-2 commit: `80540e71fb79c7986d2f1b2d8e3060aad78a7353`  
Reviewed lane HEAD: `ac0a4e6277a33c60e0026fe6e0851a51832c1c37`  
Reviewed at: `2026-08-07T01:48:00+08:00`

## Verdict

`REQUEST CHANGES`。Cycle 1 的 global prepare/send blocker、exact 72 catalog mutation、真实 NyxID URL/token env isolation，以及 full/contract/docs/coverage 四项已闭合；但 stale/unknown/expired Token quote 的新增测试使用了 production `/admin/operator-readiness` 不会产生的手工 `token` 字段。真实 readiness seam 会删除该字段，因此本修复没有经过生产路径，健康配置也无法让 domain doctor 的 Token runtime check 成为 `PASS`。这违反 T032/T034、FR-010、NFR-004、Reviewer Guidance 与 anti-vacuity 门禁，不能批准。

## Blocking Finding

### [P1] Token quote freshness 仍未接入 production operator-readiness contract

- `scripts/domain-provider-doctor.ts:58-61,544-568` 在 doctor 本地声明 `RuntimeReadiness.token?: unknown`，并从 `readiness.token.quote/contracts` 读取 freshness 与 AELF/tDVV attestation。
- 正式 `src/services/operator-readiness-service.ts:70-122` 的 `OperatorRuntimeReadiness` 没有 Token readiness；`src/services/operator-readiness-service.ts:588-620` 的 sanitizer 只重建既有字段并丢弃额外 `token`；`src/app.ts:946-1018` 的 production composer 也不生成该字段。
- `src/schemas/admin.ts:102-123,228-237,439` 的 `/admin/operator-readiness` response schema 未声明 `token`，且根对象 `additionalProperties: false`。即使上游临时附加该字段，HTTP contract 也不会允许它成为正式输出。
- `tests/ops/domain-provider-doctor.test.ts:295-333,408-435` 手工构造 `readinessFixture().token`，再直接交给 injected `requestJson`；它没有调用 `OperatorReadinessService`、Fastify route 或 response serializer，因此属于 synthetic-fixture coverage。
- 独立 production-seam probe 向 `OperatorReadinessService` 的 runtime source 注入完整 fresh quote/contracts：输入 `runtimeHadToken=true`，正式 snapshot 输出 `snapshotHasToken=false`，keys 仅为 `generatedAt/status/storage/audit/approvals/approvalProvider/poller/catalog/writeMode/worker/eoa/ca/nodes/aelfscan/identity/dispatch/domainProviders`。
- 结果是：新增 stale/unknown/expired 断言虽然能观察 doctor helper 的 fail-closed 输出，但无法证明真实 endpoint 能提供或验证这些状态；在当前 production path 中，即使 quote 与 contracts 健康，doctor 也只能因缺失 `readiness.token` 报 `BLOCKED_EXTERNAL`。这不是 truthful runtime preflight，也没有满足 cycle 1 要求的 dependency-provided typed seam。

需要的修复证据：

1. 通过现有 typed readiness boundary 暴露最小、脱敏、闭合的 Token quote/contract attestation，并让 production composer、sanitizer、TypeScript interface 与 OpenAPI schema 使用同一个 shape；不得继续在 doctor/test 内平行手写未注册字段。若依赖确实没有该 seam，按 WP prompt 明确报告 dependency gap。
2. 新增 production-composed HTTP test：从真实 `OperatorReadinessService` 经 `/admin/operator-readiness` serialized response 再进入 `runDomainProviderDoctor`，覆盖 fresh、stale、unknown、expired、contracts incomplete。
3. fresh + exact contracts 必须允许 Token read readiness 成为 `PASS`；其余每种状态必须令所有相关 prepare/send 为 `BLOCKED_EXTERNAL`，且 raw quote/provider sentinel 不出现在 endpoint、doctor JSON 或 formatted report。
4. 保留当前 observable assertions；证明移除 production sanitizer/composer/schema 中任一 Token attestation wiring 后，该 HTTP-level test 会变红。

## Cycle 1 Finding Replay

1. **Stale/unknown/expired Token quote** — **FAIL / remains open**。helper-level negative cases通过，但 production seam 缺失，见 blocker。
2. **Global blocker blocks prepare and send** — **PASS**。`blockAllWritePhases` 同时重写每个 domain 的 prepare/send；multiple active families、durable UNKNOWN 与 unreadable dispatch 测试逐域断言两阶段均为 `BLOCKED_EXTERNAL`。删除 prepare 重写会直接破坏可观察 report assertions。
3. **72-count operation replacement mutation** — **PASS**。NyxID doctor 使用 production catalog SSOT 与 exact attestation；保持 72 数量、替换一个 operation ID 时，公开结果为 exit `2`、`CATALOG_COVERAGE=fail`、`CATALOG_SYNC_REQUIRED`。独立 `verify:catalog` 也确认 72/72、无 missing/unexpected/duplicate/forbidden，三类 Token send 仍为 strict `prepareId` only。
4. **Real NyxID URL/token env isolation sentinel** — **PASS**。测试使用 production 实际读取的 `NYXID_APPROVAL_DOCTOR_ADMIN_TOKEN`、`NYXID_APPROVAL_DOCTOR_GATEWAY_BASE_URL`、`NYXID_APPROVAL_DOCTOR_OPERATOR_READINESS_URL`；仅 `nyxid-approval-doctor` child 可见，所有无关 child 三项均为 `undefined`。删除任一真实变量的剥离会使可观察 child env assertion 变红。
5. **Full/contract/docs/coverage** — **PASS**。见下方 fresh evidence。

## Fresh Verification Evidence

- Focused review suite：6 files / 86 tests PASS。
- Full suite：126 files PASS、3 skipped；1803 PASS、18 skipped；exit 0。
- Contract：7 files / 51 tests PASS。
- Docs sync：2 README files match 72 runtime operations；exit 0。
- Coverage generation：1803 PASS；global lines `87.44%`、branches `82.20%`、functions `91.85%`、statements `87.02%`。
- Critical coverage verifier：9 sensitive modules；exit 0。
- Build、lint、`verify:catalog`：PASS。
- Security：80/80 PASS；health secret cases 2 PASS、6 skipped；secret scan PASS。
- Provider：399 PASS、1 skipped。
- Ops：185/185 PASS。
- `git diff --check 80540e7^..80540e7`：PASS。
- Live write、operator ledger mutation、push：均未执行。

## Contract Round-Trip

- `contracts/token-lifecycle.openapi.yaml` — **PASS**：七个 operationId 与 runtime contract 一致；三个 send body 均仅 required `prepareId` 且 `additionalProperties: false`；durable/in-progress responses 保持一致。
- `contracts/live-evidence.schema.json` — **PASS for WP06 gate surface**：final-evidence/security tests保留 exact `PASS | BLOCKED_EXTERNAL | NOT_RUN`、confirmed transaction reference/effect count、positive allowlist 与 fabricated-PASS rejection；cycle2 未引入 shape drift。

## Anti-pattern Checklist

1. **Dead code** — PASS：cycle2 新 helper 均由 doctor/CLI production path 调用；未新增孤立 module。
2. **Synthetic-fixture test** — **FAIL**：Token quote freshness 测试构造了 production readiness contract 不会输出的 `token` 字段，见 blocker。
3. **Silent empty return** — PASS：catalog parse failure返回 explicit `attested:false` 并 fail closed；无 silent success。
4. **FR coverage** — **FAIL**：FR-010/NFR-004 的 stable quote gate 未由真实 operator-readiness → doctor path覆盖。
5. **Frozen surface** — PASS：`80540e7` 仅修改 WP06 cycle2 明确 owned/temporarily transferred files，没有修改 WP02–WP05 dependency-owned production files。
6. **Locked decision** — **FAIL**：spec/plan 要求 stale quote 关闭 live window且 readiness 使用真实 typed boundaries；当前仅 synthetic fixture 证明该行为。
7. **Shared-file ownership** — PASS：WP prompt 的 cycle2 ownership correction 明确临时转交 README pair、generator 与 sync contract；WP07 在 WP06 之后接管。
8. **Production fragility** — PASS：新增 doctor/network throws 在 bounded catch/report boundary 内收敛；docs generator 的 fail-loud count gate属于 release CLI，不是 transient request path。

## Downstream Impact

WP07 depends on WP06。修复完成并重新进入 review 后，WP07 必须基于最新 WP06 lane/reviewed revision rebase 或重新同步共享 README/documentation surfaces，避免把未接通的 Token readiness 描述为可执行 preflight。
