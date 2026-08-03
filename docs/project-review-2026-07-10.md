# 项目审查报告：NyxID aelf Wallet Gateway

- **审查日期**：2026-07-10
- **审查基线**：`bf9c9fe0`，分支 `feat/5-production-persistence-operator-readiness`
- **审查范围**：原始方案、8 个 Spec Kitty missions、运行时装配、OpenAPI、数据层、审批/发送状态机、安全边界、CI 与全部自动化测试

**最终结论**：**FAIL for production release；PASS as a local contract/security prototype**

## 结论摘要

项目的控制面质量较好：分层清晰，OpenAPI surface 完整，owner isolation、输入校验、prepare/approval/send、secret redaction、audit、SQLite/Postgres repository contract 和 graceful degradation 都有大量自动化证据。

但“测试通过”尚不能支持“项目已经完整”的结论。存在一个已实证的资金安全 release blocker：相同 `prepareId` 并发发送会调用 signer 两次。与此同时，真实 EOA bridge 不在仓库内，多个 V1 provider 只有测试注入 seam，AELF/tDVV node routing 仍是单 URL，NyxID/AelfScan/live Postgres/mainnet write 都没有真实 E2E 证据。

因此当前版本适合继续做受控开发、catalog 联调和安全边界验证，不适合带真实资金上线，也不应宣称 production-ready/live-complete。

## Gate Results

| Gate | 命令 | 结果 |
| --- | --- | --- |
| Full test | `pnpm test` | PASS：44 files，216 passed，1 skipped |
| Build | `pnpm build` | PASS |
| Type/lint | `pnpm lint` | PASS |
| Contract | `pnpm test:contract` | PASS：3 files，18 tests |
| Security | `pnpm test:security` | PASS：secret scan 0 findings；21 security tests；2 secret health tests |
| Catalog | `pnpm exec tsx scripts/verify-nyxid-catalog.ts` | PASS：32 required IDs，runtime 实际 33 IDs |
| Completion evidence | `pnpm exec tsx scripts/audit-original-plan.ts` | PASS，但只证明 evidence file 存在，不证明 live capability |
| Load smoke | `pnpm exec tsx scripts/load-smoke.ts` | PASS，使用 injected fake providers |
| Dependency audit | `pnpm audit --prod` | FAIL：1 low vulnerability in transitive `elliptic <= 6.6.1` |
| Diff hygiene | `git diff --check` | PASS |

仓库没有独立的 `tests/architectural`、cross-repo hosted E2E 或 coverage threshold gate。唯一 skipped test 是未提供 Postgres test DSN 时的 live Postgres contract。

## Findings

### R-01 HIGH：并发 send 可以重复广播

**影响**：真实资金可能被同一 approved intent 广播两次。

**违反**：Mission 1 `SC-003`、Mission 2 `FR-008` 和原始方案的 duplicate-send/idempotency 要求。

`TransferService.sendAelfTransfer()` 先读取 `APPROVED` intent，再调用外部 signer，最后才写入 `SENT`：

- `src/services/transfer-service.ts:259` 读取 intent。
- `src/services/transfer-service.ts:307` 检查当前状态。
- `src/services/transfer-service.ts:325` 调用 signer/broadcast。
- `src/services/transfer-service.ts:326` 广播后才持久化 terminal status。

两个并发请求可以在任何一个请求更新状态前同时通过检查。审查期间用运行时 app 发送两个并发请求，结果为：

```json
{"signerCalls":2,"statusCodes":[200,200]}
```

`sendAelfContractWrite` 和 CA send 使用相同的 check -> external side effect -> update 模式：

- `src/services/contract-write-service.ts:228`
- `src/services/contract-write-service.ts:298`
- `src/services/ca-operation-service.ts:225`
- `src/services/ca-operation-service.ts:282`

现有 integration tests 只覆盖第一次 send 完成后的串行重试，所以无法发现该竞态。

**发布要求**：在 repository 层提供 conditional claim/lease，例如 `APPROVED -> BROADCASTING` 的 compare-and-set；只有 claim 成功的请求可以调用 signer。provider 也应以 `prepareId` 提供可恢复的幂等结果。

### R-02 HIGH：真实 EOA runtime 不是仓库内可运行闭环

`PortkeyEoaRuntimeProvider` 默认执行 `portkey-eoa-gateway-bridge`，但该 executable 不在本仓库、不在 package scripts，也不是 `@portkey/eoa-agent-skills` 暴露的 bin：

- `src/adapters/portkey-eoa-runtime-provider.ts:89`
- `src/adapters/portkey-eoa-runtime-provider.ts:120`
- `package.json`

`src/server.ts` 没有其他 provider 装配路径。仓库安装的 Portkey package 在当前 `tsx` runtime 下可直接 import，compatibility probe 返回 `directImport: available`，但 production provider 不读取这个 probe，也没有 direct SDK strategy。

因此仅设置 `EOA_PROVIDER_MODE=real` 和 keystore env 并不足以创建钱包、查询余额或广播交易；若 operator 没有另外实现并安装 bridge，接口会返回 provider unavailable。

### R-03 MEDIUM：多个“已支持”能力只有 provider seam

`buildApp()` 的默认 runtime 装配如下：

- Portfolio/token list 使用 `createUnavailablePortfolioProvider()`：`src/app.ts:164`。
- CA provider 只来自 `BuildAppOptions.portkeyCaProvider`：`src/app.ts:156`。
- Contract view/write provider 和 sender 只来自 `BuildAppOptions`：`src/app.ts:157`、`src/app.ts:158`、`src/app.ts:420`。
- `src/server.ts:6` 只传入 runtime config 和 logger，没有注入上述 providers。

这些接口的 policy、schema、service 和 fake-provider tests 是有效的，但默认 server 中一定返回 503，不能在 completion audit 中无条件写成 runtime-complete。README 已按“仅 provider seam”标注。

### R-04 HIGH：AELF/tDVV transaction routing 只有单一 node URL

项目公开支持 `AELF` 和 `tDVV`，但 `HttpAelfNodeAdapter` 只有一个 `AELF_NODE_BASE_URL`，并把 `chainId` 当 query parameter 发给同一个 node：

- `src/adapters/aelf-node-adapter.ts:47`
- `src/adapters/aelf-node-adapter.ts:58`
- `src/adapters/aelf-node-adapter.ts:103`

Mission 1 quickstart 和官方 aelf node skill 都使用独立的 AELF/tDVV node URL。当前实现只有在 `AELF_NODE_BASE_URL` 指向自定义 multi-chain proxy 时才可能同时工作，但文档和 config 没有定义这个 contract。现有 tests 使用 mocked `fetchFn`，没有验证真实 chain routing。

### R-05 MEDIUM：prepare/approval 和 approval/intent 不是同一事务

Transfer、contract write、CA prepare 都依次执行：创建 intent -> 创建 approval -> attach approval，三个步骤不在同一 transaction：

- `src/services/transfer-service.ts:224`
- `src/services/transfer-service.ts:245`
- `src/services/transfer-service.ts:254`
- `src/services/contract-write-service.ts:195`
- `src/services/ca-operation-service.ts:190`

任一步失败都可能留下无 approval 的 `PENDING_APPROVAL` intent。带相同 idempotency key 的重试会直接返回已有 intent，而不会修复缺失 approval。

Approval decision 同样先终结 approval event，再单独更新 tx intent：`src/services/approval-service.ts:82`。中间失败会产生 `approval=APPROVED`、`intent=PENDING_APPROVAL` 的不一致状态。

Wallet create 还存在 provider side effect 先于 DB persistence 的窗口：`src/services/wallet-service.ts:40` 在 `src/services/wallet-service.ts:67` 前创建本地 provider wallet。DB 写失败可能留下 orphan keystore/profile。

### R-06 MEDIUM：NyxID catalog validator 不是 exact allowlist

`validateNyxIdCatalogContract()` 只检查 required IDs 是否存在、显式 forbidden IDs 是否出现，以及四个 send body 是否为 prepareId-only。它不会拒绝未知 operationId：`src/domain/nyxid-catalog-contract.ts:132`。

审查期间向内存 OpenAPI 添加 `signAndSendEverything` 后，validator 仍返回：

```json
{"valid":true,"containsInjected":true,"missing":[],"forbidden":[]}
```

当前第 33 个 `getAelfOperatorReadiness` 是合法 admin read，但它不在 32 个 required catalog operations 中。这证明 catalog gate 允许未审计的新工具静默进入 NyxID surface。

**建议**：维护 exact allowed operation set，显式加入 `getAelfOperatorReadiness`，任何未知 operationId 默认 fail closed。

### R-07 MEDIUM：身份和 admin scope 完全信任请求 headers

`NyxIdentityService` 直接把 `X-NyxID-User-Id`、roles 和 scopes 解析为 trusted identity：`src/services/nyx-identity-service.ts:15`。认证层只验证一个 shared Gateway bearer token，没有验证 identity/delegation token 或签名：`src/plugins/auth.ts:14`。

在严格 localhost/private Credential Node topology 下，这可以作为明确的 trust boundary；一旦 Gateway 被其他网络路径访问，任何持有 bearer token 的调用者都能伪造 owner 或 admin headers。当前测试验证 body userId 不被信任，但没有验证 header provenance。

**运行要求**：Credential Node/proxy 必须覆盖并清除 caller-supplied `X-NyxID-*` headers；Gateway 不得直接公网暴露。

### R-08 LOW：OpenAPI 对 `/chains` 的认证描述与 runtime 不一致

Auth plugin 只把 `/health`、`/openapi.json` 和 `/docs` 设为 public：`src/plugins/auth.ts:12`。因此 `/chains` 需要 Bearer，但 `getAelfChains` 没有 operation-level security，OpenAPI 也没有 global security：`src/routes/chains.ts:56`。

这会误导 generic OpenAPI clients，也说明 contract tests 没有断言每个 protected route 的 security metadata。

### R-09 LOW：测试与 CI 仍有 release-grade 缺口

当前 suite 的数量和边界覆盖较强，但缺少：

- 并发 send、并发 prepare 和 crash-recovery tests。
- Portkey bridge/direct SDK、AelfScan SDK、AELF/tDVV node 的 live contract tests。
- Hosted NyxID/Credential Node E2E。
- External Postgres 必跑 gate。
- Statement/branch/function coverage threshold。
- `pnpm audit --prod`、catalog verifier、original-plan audit 的独立 CI gate。
- Mainnet tiny-amount manual evidence 的完成记录。

### R-10 LOW：dependency 和 Spec Kitty metadata hygiene

`pnpm audit --prod` 报告 `@portkey/eoa-agent-skills -> aelf-sdk -> elliptic <= 6.6.1` 的 1 个 low severity advisory。

Spec Kitty 显示 8 个 missions 均为 done，但 Mission 1 status 同时报告多个 stale `verdict=rejected` review artifacts；Mission 1 `spec.md` 仍写 `Status: Draft - ready for planning`。当前工作分支名称仍是 mission 5，实际已合并到 mission 8。这些不改变运行时行为，但降低 release traceability。

## 原始 MVP 覆盖判断

| 原始方案能力 | 判断 |
| --- | --- |
| NyxID service registration | Contract/docs complete；hosted live proof missing |
| Credential Node routing | Harness/checklist complete；real hosted E2E missing |
| Gateway REST/OpenAPI | Complete |
| EOA create/list/get | List/get complete；create 依赖未交付 bridge |
| Balance | Service complete；real provider E2E missing |
| Transfer prepare/send | State machine complete；concurrent exactly-once fails |
| Transaction result | Single-node adapter complete；dual-chain routing incomplete |
| AelfScan address/tx/search | Adapter/tests complete；official/live provider contract unverified |
| Approval + audit | Core complete；cross-repository atomicity incomplete |
| Risk rules | Automated boundary complete |
| Secret isolation | Automated surfaces pass；仍依赖 private ingress trust boundary |

## 测试充分性结论

测试对“我们是否正确限制了 API、是否清洗 secret、是否拒绝常见非法状态”回答得很好；对“真实 provider 是否可运行、并发/故障恢复时是否只产生一次链上副作用、双链是否真的可达”回答不足。

因此测试充分性评价为：

- Local contract/security regression：充分。
- Production persistence semantics：部分充分。
- Real provider integration：不足。
- Financial exactly-once/concurrency：不足且已有 failing evidence。
- Release confidence：不足。

## 建议的后续 Mission 顺序

1. 修复所有 write path 的 atomic claim/lease、concurrent send 和 crash recovery，并新增并发 integration tests。
2. 交付仓库内可安装的 Portkey EOA direct SDK adapter 或 bridge executable，完成 tiny-amount manual proof。
3. 使用 per-chain node registry 装配 AELF/tDVV，并接入官方 AelfScan SDK/provider contract。
4. 为 portfolio、contract 和 CA 交付 concrete runtime providers；未交付前继续标为 seam/default-off。
5. 收紧 exact NyxID catalog allowlist、验证 trusted identity provenance，并增加 OpenAPI security completeness gate。
6. 加入 coverage、dependency audit、external Postgres、hosted NyxID 和 provider live gates。

## Final Verdict

**FAIL**

阻断生产发布的直接原因是 R-01 并发重复广播，以及 R-02/R-04 对 MVP real EOA 和双链交易查询闭环的缺失。其余问题虽然多数可以在 local/private topology 下受控，但共同说明当前项目是高质量的受控原型，不是完整的 production wallet gateway。

## Retrospective Reminder

8 个 mission 都有 retrospective artifact。完成后续修复 mission 时，继续执行 canonical sequence：mission review -> verify/create retrospective -> `spec-kitty retrospect summary` -> `spec-kitty agent retrospect synthesize --mission <slug>`。

## 0.2.0 Remediation Review (2026-07-13)

The findings above are the immutable 0.1.x baseline. Mission 9 remediated the code and automation findings as follows:

| Baseline finding | 0.2.0 disposition |
| --- | --- |
| R-01 duplicate broadcast | Remediated: atomic dispatch claim, encrypted signed-byte journal, same-payload retry, 100 concurrent sends, crash injection and two-instance Postgres tests. |
| R-02 provider bridge missing | Remediated: repository-owned Bun worker with pinned EOA/CA SDKs and owner-only Unix socket. |
| R-03 non-atomic state | Remediated: transactional repositories and `wallet_provisions`, `ca_auth_sessions`, `tx_dispatches`. |
| R-04 dual-chain routing | Remediated: distinct AELF/tDVV URLs and strict chain registry; legacy single URL requires explicit opt-in. |
| R-05 provider seams | Remediated: concrete AelfScan, node, portfolio/token and contract adapters with timeout/circuit breaker. |
| R-06 open catalog | Remediated: exact allowlist of 38 operationIds; unknown tools fail closed. |
| R-07 trusted identity headers | Remediated: production JWT/JWKS verification and verified-sub admin allowlist; forged headers fail closed. |
| R-08 OpenAPI security drift | Remediated: protected-operation security completeness contract. |
| R-09 release test gaps | Remediated locally: coverage thresholds, concurrency/crash/provider/security/load gates and mandatory real Postgres. Hosted/live evidence remains blocked. |
| R-10 dependency/traceability | Remediated for release: exact dependency policy with bounded advisory allowlist and Spec Kitty Mission 9 evidence. Historical mission metadata is preserved. |

### Verification result

- `pnpm verify:release`: 17/17 gates passed on 2026-07-13.
- Test suite: 83 files and 709 tests on revision `273cd35`.
- Coverage: statements 86.84%, branches 80.43%, functions 93.33%, lines 86.92%; dispatch/auth/redaction module thresholds also passed.
- PostgreSQL 16.14: repository contract and two-instance single-dispatch tests passed without skip.
- Exact catalog: 38/38 ready in automated contract evidence.
- Secret/security findings: zero unapproved findings in the release gate.

### Current verdict

**PASS for implementation closure; BLOCKED for production pilot.**

Hosted NyxID, funded tDVV EOA/CA/guardian/recover/contract flows, one approved AELF EOA tiny transfer, and continuous 48-hour observation have not run because this workspace has no operator credentials, guardians, funded accounts, allowlisted live contract, or deployment window. `docs/v0.2.0-release-evidence.md` records these blockers using a machine-validated status model. Until every live surface is `passed`, `GATEWAY_WRITE_MODE` must remain `disabled` outside an approved test window and this repository must not be represented as production-ready.
