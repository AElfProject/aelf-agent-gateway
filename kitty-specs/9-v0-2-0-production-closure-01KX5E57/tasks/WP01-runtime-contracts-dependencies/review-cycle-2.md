---
affected_files: []
cycle_number: 2
mission_slug: 9-v0-2-0-production-closure-01KX5E57
reproduction_command:
reviewed_at: '2026-07-10T08:16:59Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP01
---

# WP01 Review Cycle 1 — Changes Requested

## Blocking findings

### Issue 1 — 新增 production modules 没有 live production caller（Anti-pattern #1）

`src/config/identity.ts:18`、`src/config/provider-worker.ts:26`、`src/config/write-mode.ts:3`、`src/adapters/provider-worker-contract.ts:60` 和 `src/services/production-closure-types.ts:72` 均只被新增 tests 引用。以下针对性检查在 `src/` 返回零命中：

```bash
rg -n --glob '*.ts' 'config/identity\.js|config/provider-worker\.js|config/write-mode\.js|adapters/provider-worker-contract\.js|services/production-closure-types\.js' src
```

因此 production startup/composition 不会执行这些配置 guard，RPC/public contracts 也没有 production consumer；仅声明一个无人使用的 exported interface 不能满足 WP DoD 的 “used” 条件。

**Required remediation**：在不改变现有 route success semantics 的前提下，把每个新增 module 接到真实 `src/` composition/service/adapter 路径，并从该稳定 production entry point 测试。若需修改其他 lane 的 owned file，先通过 coordinator 调整 ownership/coordination，不能仅增加 barrel、type-only import 或 test-only caller。

### Issue 2 — RPC boundary 不是 fail-closed，违反锁定 contract（Anti-pattern #6）

有三类已实测绕过：

1. `src/adapters/provider-worker-contract.ts:153-178` 对 success `result` 仅执行 `as T`。PreparedDispatch-shaped result 加入 `signedBytes` 会被原样返回，违反 `contracts/production-closure-contract.md:259-261` 的 “RPC never returns signed bytes”。独立的 `parsePreparedDispatchResult` 存在，但 `ProviderWorkerRpc`/envelope parser 没有强制调用它。
2. `src/adapters/provider-worker-contract.ts:106-107,321-335` 使用不完整 blacklist。下列 contract `:210` 明确禁止的 message 均被 `parseWorkerResponse` 接受：`stack: Error: provider failed`、`environment: production`、`filesystem path: /opt/provider/journal.db`、`SDK raw response: status 500`、`command failed with exit code 1`。
3. `src/adapters/provider-worker-contract.ts:130-138` 只为 `health`、`prepareDispatch`、`submitDispatch` 校验 exact payload；其余 12 个 allowed methods 只经 `readRecord` 后透传。`provisionWallet` 携带 `privateKey`、`submitCaProof` 携带 `environment` 均被接受，违反 contract `:183` 的 additional-fields fail-closed 规则。`expectedRequestId` 还是 optional，调用方可以完全跳过 correlation。

**Required remediation**：建立完整的 method → payload/result validator mapping（或等价的 discriminated schema registry）；response parsing 必须要求 correlation 并强制执行对应 result validator，不能返回未经验证的 caller-selected generic `T`。Public error 应从受控 code/message catalog 或严格 allowlist 构造，逐项覆盖 contract 列出的 stack、command、environment、任意 filesystem path、SDK raw response 和 secret-shaped value。新增负例必须证明上述每个反例被拒绝，并证明 removal mutation 会使测试变红。

### Issue 3 — FR-001 没有行为测试，release version surfaces 已漂移（Anti-pattern #4）

WP frontmatter 引用 `FR-001`，而 `spec.md:84` 要求 delivery 识别为 0.2.0。`package.json:3` 已更新为 `0.2.0`，但新增 tests 没有读取或断言 package/version surface；`tests/unit/production-runtime-config.test.ts:7` 只在 suite 标题写了 “0.2.0”，把 package version 改回 0.1.0 仍会全绿。同时 live health SSOT `src/schemas/common.ts:4` 与 OpenAPI metadata `src/plugins/openapi.ts:31` 仍报告 `0.1.0`。WP09 可承接 README/release docs，但当前 lane ownership 没有给任何后续 WP 分配这两个 runtime files。

**Required remediation**：增加 non-synthetic version consistency test，至少从实际 package/runtime/OpenAPI production seam 断言 0.2.0；与 coordinator 明确 `src/schemas/common.ts`、`src/plugins/openapi.ts` 及 WP09 docs 的 ownership/landing 顺序，并消除 0.1.0/0.2.0 漂移。

### Issue 4 — Contract closed sets 缺少 SSOT mirror assertions

Allowed worker methods 已有完整 mirror test（contract `:214-230` ↔ runtime `provider-worker-contract.ts:3-19` ↔ test `provider-worker-contract.test.ts:27-44`）。但 `src/services/production-closure-types.ts:1-34` 的 chain/status/purpose closed sets 没有 exact assertion，tests 只各取一个样本；`chainIdValues` 还与 `src/schemas/common.ts:6` 重复定义。当前测试无法检测成员缺失、增加或两份 runtime constants 漂移。

**Required remediation**：为 contract/data-model 锁定的 closed sets 增加 byte-for-byte exact assertions，并将重复 runtime constant 收敛到一个 SSOT 或显式断言两者完全相等。

## Anti-pattern verdict

| # | Check | Verdict | Evidence |
|---|---|---|---|
| 1 | Dead code | **FAIL** | 五个新增 modules 在 `src/` 零 import/call site，仅 tests 引用。 |
| 2 | Synthetic-fixture test | **PASS** | 新增 tests 直接调用 production loaders/parsers；删除实现会 collection/compile fail，移除 guards 会使负例失效。 |
| 3 | Silent empty return | **PASS** | 无 silent empty failure；`identity.ts:108-123` 的 `undefined` 只用于聚合已记录 validation errors。 |
| 4 | FR coverage | **FAIL** | FR-001 无 package/runtime version assertion。 |
| 5 | Frozen surface | **N/A** | artifacts 未指定具体 frozen file；base..HEAD 未修改既有 routes/schemas/catalog/contracts/docs compatibility surfaces。 |
| 6 | Locked decision | **FAIL** | 违反 contract `:183`、`:210`、`:261` 的 fail-closed/never-return rules。 |
| 7 | Shared-file ownership | **N/A** | `lanes.json` 中 lane-a write scope 与其他 lanes 无交集。 |
| 8 | Production fragility | **PASS** | 新增 throws 均位于 pure config/contract boundary validation，属于 spec 规定的 fail-loud；无 request handler/worker/CLI bare rethrow。 |

## Validation evidence

- `pnpm exec vitest run tests/unit/production-runtime-config.test.ts tests/unit/provider-worker-contract.test.ts` — PASS, 2 files / 26 tests.
- Prompt-specified `pnpm test -- ...` — PASS, 46 files / 242 tests passed / 1 skipped.
- `pnpm lint` — PASS.
- `pnpm build` — PASS.
- `pnpm test:security` — PASS, secret scan + 7 security files + targeted health secret checks.
- `pnpm audit --audit-level high --prod` — PASS at configured threshold; one low finding only.

Green gates do not override Anti-pattern #1/#4/#6 failures.

## Downstream impact

WP02、WP04、WP05 depend on WP01. 在 WP01 fixes 完成并形成新 implementation commit 后，这三个 downstream lanes 必须 rebase 到修复后的 WP01 baseline，再继续实现/复审。
