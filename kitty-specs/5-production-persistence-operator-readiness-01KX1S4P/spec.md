# Feature Specification: 5.Production Persistence and Operator Readiness

**Mission ID**: `01KX1S4PZGR5QXK27K0JS56SEH`  
**Mission Type**: software-dev  
**Status**: Draft - ready for planning  
**Created**: 2026-07-09  
**Source Brief**: `/Users/project-owner/Downloads/NyxID+本地aelfWalletGateway方案.md`
**Previous Evidence**: `docs/completion-audit.md`, `docs/security-review.md`, `kitty-specs/4-ca-guardian-and-contract-allowlist-write-flow-01KX1JG3/mission-review-report.md`

## Intent Summary

本 mission 把已经完成的本地/private Gateway、真实 EOA signer boundary、Credential Node contract-ready 集成、CA public profile readiness、以及 allowlisted contract view/write 能力，推进到更接近生产运营的形态。重点是 production persistence、operator visibility、tx status lifecycle、load/smoke confidence、portfolio read-only surface，以及更细的 approval policy controls。

本 mission 不改变核心安全边界：NyxID 和 agent 仍然不能接触 private key、mnemonic、wallet password、raw keystore、manager key、guardian secret、raw signed tx、Gateway bearer value 或 NyxID delegation token。所有写操作仍然必须走 Gateway 的 prepare -> approval -> send；所有新增 operator/admin surface 必须 admin-only、read-mostly、redacted、traceable。

真实 hosted NyxID evidence、真实 CA recover/guardian mutation、真实 mainnet contract write、cross-chain/eBridge、DEX、hardware wallet、MPC 和 external signer daemon 仍然是后续/operator-gated 工作。Mission 5 的目标是把无需外部凭证即可自动化完成的生产化基础补齐。

## Users & Jobs To Be Done

| Actor | Job To Be Done | Success Outcome |
| --- | --- | --- |
| Operator/Admin | 用可回滚的配置切换 SQLite / Postgres，并观察 Gateway 健康、poller、audit、approval 状态 | 生产配置 fail closed，状态可查，日志/响应不泄露 DSN/token/secret |
| 普通用户 | 在更强 approval policy 下继续安全转账和合约写入 | 地址簿、daily/weekly cap、contract cap 生效，合法请求不被误杀 |
| 高级用户 | 读取 token/NFT portfolio 和 tx 状态，不要求 agent 具备 signer/raw contract 能力 | portfolio 是 read-only，poller 更新状态但不 rebroadcast |
| AI Agent | 通过 NyxID 调用新增安全 read-only / prepare 工具 | 只能看到 redacted public data 和 prepareId，不接触运营或签名密钥 |
| Reviewer/Security | 验证 Postgres、poller、operator dashboard、portfolio、advanced approval 没有绕过边界 | 自动化测试、secret scan、catalog verifier、completion audit 都能证明 |

## Primary Scenarios

### Production storage backend readiness

1. Operator 选择 `GATEWAY_STORAGE_BACKEND=sqlite` 或 `GATEWAY_STORAGE_BACKEND=postgres`。
2. SQLite 仍保持默认和现有行为。
3. Postgres 模式必须要求安全 DSN / connection config；缺失、空值、非法值 fail closed。
4. Gateway 通过 repository interfaces 访问 wallet profiles、tx intents、approval events、audit events；业务层不能依赖具体 DB driver。
5. Migration / bootstrap 检查禁止新增 secret-looking columns，并提供 safe rollback 文档。

### Tx poller worker

1. Operator 显式启用 `TX_POLLER_ENABLED=true`。
2. Poller 只读取已有 `SENT` / `TX_PENDING` 且带 `txId` 的 transfer / contract write intents。
3. Poller 通过 aelf node adapter 查询 transaction result，更新 `CONFIRMED` / `FAILED` / `TX_PENDING`。
4. Poller 不调用 signer，不创建新 intent，不 rebroadcast，不修改 payloadHash。
5. Poller 每轮输出 redacted audit/metrics，失败时保留 traceable retriable 状态。

### Operator dashboard / admin API

1. Admin 调用 operator readiness endpoint。
2. Gateway 返回 storage backend、migration status、poller status、recent audit counts、pending approvals、failed tx count、catalog status。
3. Endpoint admin-only，默认不进 NyxID agent catalog，响应不含 DSN、bearer token、wallet paths、password source raw value 或 signer internals。
4. Existing audit list 支持分页/过滤，并可由 operator UI/API 使用。

### Portfolio read-only surface

1. Agent 或 admin 请求钱包 portfolio。
2. Gateway 使用 read-only provider seam 查询 allowlisted token / NFT balances。
3. Gateway 返回 public holdings summary，不创建 tx intent，不调用 signer，不发起 contract write。
4. Provider unavailable 或 unsafe response fail closed，且 audit 记录 traceId。

### Advanced approval controls

1. Operator 配置 address book allow/deny、daily cap、weekly cap、per-operation cap。
2. `prepareAelfTransfer` 和 `prepareAelfContractWrite` 在创建 intent 前执行 policy。
3. Denied requests 返回 policy reasons，不创建 approval，不调用 provider/signer。
4. 未配置高级 policy 时保持 Mission 4 行为；启用后 fail closed on invalid config。

### Load / smoke confidence

1. CI 运行 deterministic load/smoke tests，不连接真实 funds、真实 hosted NyxID、真实 external Postgres。
2. Tests 覆盖 health/catalog/audit/portfolio read-only、prepare denial、poller idempotency。
3. Load scripts 不打印 secrets，不需要外部凭证。

## Domain Language

| Term | Canonical Meaning | Avoid / Notes |
| --- | --- | --- |
| Storage backend | Gateway persistence implementation selected by config | 不是让业务层直接使用 driver |
| Postgres mode | Production persistence path using Postgres-compatible repository implementation | DSN/credentials 只能来自 env/config，不能进入 logs/API |
| Tx poller | Background worker that reconciles existing txIds with chain status | 不签名、不广播、不创建写意图 |
| Operator dashboard | Admin-only readiness/status surface | 默认不作为 agent-facing NyxID tool |
| Portfolio | Read-only holdings summary for wallet addresses | 不等于 swap/DEX/bridge |
| Advanced approval policy | Address book and spend/cap controls before intent creation | 不是绕过 human approval |

## Functional Requirements

| ID | Requirement | Status | Acceptance Criteria |
| --- | --- | --- | --- |
| FR-001 | 系统必须支持可配置 storage backend，SQLite 默认保持兼容，Postgres 模式 fail closed。 | Confirmed | `GATEWAY_STORAGE_BACKEND=sqlite` 现有测试不退化；`postgres` 缺少 DSN/非法配置启动失败且不泄露值。 |
| FR-002 | 系统必须把 DB driver 细节隔离在 repository/client 层。 | Confirmed | Services/routes 不 import SQLite/Postgres driver；repository contract tests 覆盖 wallet/tx/approval/audit 行为。 |
| FR-003 | 系统必须提供 Postgres migration / bootstrap contract，并禁止 secret-looking schema columns。 | Confirmed | Migration statements/schema check 覆盖 Postgres path；secret column guard 对 SQLite/Postgres 都有效。 |
| FR-004 | 系统必须提供可选 tx poller worker，默认禁用，启用后只更新已有 tx 状态。 | Confirmed | Poller 处理 `SENT`/`TX_PENDING` intents，更新 confirmed/failed/pending；测试证明不调用 signer、不 rebroadcast。 |
| FR-005 | 系统必须提供 admin-only operator readiness surface。 | Confirmed | Endpoint 返回 storage/poller/audit/approval/catalog status；未授权返回 401/403；响应 redacted。 |
| FR-006 | 系统必须让 audit events 可持久化并支持分页/过滤。 | Confirmed | Audit service 可使用 repository-backed storage；admin query 支持 limit/offset/status/operationId。 |
| FR-007 | 系统必须提供 read-only portfolio endpoint/provider seam。 | Confirmed | Portfolio call 返回 token/NFT public holdings；provider unavailable/unsafe payload fail closed；无 signer/approval/tx intent。 |
| FR-008 | 系统必须支持 address book allow/deny policy。 | Confirmed | Transfer/contract prepare 在创建 intent 前验证 target/contract；deny 命中不创建 approval。 |
| FR-009 | 系统必须支持 daily/weekly spend caps 和 per-operation caps。 | Confirmed | Caps 基于 persisted tx/audit/intent evidence 计算；超 cap fail closed；未配置时保持原行为。 |
| FR-010 | 系统必须提供 deterministic load/smoke tests。 | Confirmed | CI-safe tests 覆盖 read-only concurrency、prepare policy denial、poller idempotency；不依赖真实 funds/external credentials。 |
| FR-011 | 系统必须更新 NyxID catalog contract，只暴露新增安全 read-only operationIds。 | Confirmed | `getAelfPortfolio` 如加入 catalog 必须只读；operator admin endpoints 默认 forbidden/absent from agent catalog。 |
| FR-012 | 系统必须更新 operator docs、security review、completion audit 和 audit checker。 | Confirmed | Docs 记录 Postgres rollout/rollback、poller operations、advanced policy、remaining mission 6/operator-gated work。 |

## Non-Functional Requirements

| ID | Requirement | Status | Measurement |
| --- | --- | --- | --- |
| NFR-001 | Secret exposure count remains 0. | Confirmed | `pnpm test:security` covers DSN redaction, dashboard response, portfolio fixtures, poller logs/docs. |
| NFR-002 | Poller is idempotent and non-broadcasting. | Confirmed | Repeated poll cycles do not change terminal records or call signer/provider write methods. |
| NFR-003 | Storage backend switch is reversible. | Confirmed | Operator docs include rollback to SQLite and Postgres disable path; config validation fail-fast. |
| NFR-004 | Admin/operator endpoints are not public agent tools. | Confirmed | OpenAPI/catalog verifier forbids agent-facing admin operationIds unless explicitly approved read-only. |
| NFR-005 | High-frequency load tests avoid O(n^2) hot paths. | Confirmed | Poller queries are bounded by batch size; audit pagination is bounded; tests assert limits. |
| NFR-006 | Existing Mission 1-4 behavior is backward compatible. | Confirmed | Existing full validation matrix stays green. |

## Constraints

| ID | Constraint | Status | Rationale |
| --- | --- | --- | --- |
| C-001 | No private key, mnemonic, wallet password, raw keystore, manager key, guardian secret, raw signed tx, bearer value, delegation token, DSN password, or API key may be committed, logged, returned, or placed in examples. | Confirmed | Preserves Gateway/NyxID secret boundary. |
| C-002 | Mission 5 does not require real hosted NyxID, real external Postgres, real funds, real CA recover, guardian mutation, bridge, DEX, hardware wallet, MPC, or signer daemon. | Confirmed | Keeps CI deterministic and operator-safe. |
| C-003 | Poller cannot sign, broadcast, create intents, approve requests, or mutate immutable payload fields. | Confirmed | Poller is reconciliation-only. |
| C-004 | Portfolio is read-only. | Confirmed | No swap, bridge, approve, transfer, NFT transfer or contract write. |
| C-005 | Advanced policy cannot bypass human approval. | Confirmed | Policy denial happens before approval; allowed writes still require approval. |
| C-006 | Third-party service calls must be config/env managed and gracefully degradable. | Confirmed | Provider unavailable returns traceable Gateway errors, not app hangs. |

## In Scope

- Storage backend config and Postgres-ready client/repository boundary
- Postgres migration contract and schema secret-column guard
- Repository-backed audit service with admin pagination/filtering
- Optional tx poller worker and route/health status
- Admin-only operator readiness/status endpoint
- Read-only portfolio provider/service/route/catalog contract
- Address book, daily/weekly cap, and per-operation cap policy enforcement
- Deterministic load/smoke tests
- Operator guide, security review, completion audit, catalog verifier and original-plan audit updates

## Out of Scope

- Hosted NyxID live evidence capture without operator credentials
- Agent-facing admin dashboard controls or operator secrets
- Real CA recover / guardian mutation
- Real mainnet transfer or contract write execution in CI
- Cross-chain/eBridge, Awaken DEX, DAO/governance
- Hardware wallet, MPC, external signer daemon implementation
- Public multi-tenant Gateway hosting

## Assumptions

- Existing repository interfaces can be extended without rewriting business services.
- Postgres support can be introduced with a narrow adapter/client and deterministic contract tests even when CI does not run an external Postgres service.
- Existing `AelfNodeAdapter` transaction result seam can support poller reconciliation.
- Portfolio can begin with a provider seam and deterministic read-only tests before any external token-indexer dependency is chosen.
- Advanced approval policy can start as env/config-backed JSON; a mutable policy UI/store can be a later mission if needed.

## Dependencies

| Dependency | Role | Expected Use |
| --- | --- | --- |
| SQLite repository layer | Existing persistence contract | Preserve default behavior and use as baseline for repository contract tests |
| Postgres-compatible driver | Production storage path | Isolated in DB client/repository adapter only |
| Aelf node adapter | Tx result reconciliation | Poller reads tx status only |
| Existing approval/risk policy | Write safety | Extend before-intent policy checks without bypassing approval |
| Secret scanner/catalog verifier | Safety gates | Extend to Mission 5 docs, portfolio, operator status and policy surfaces |

## Risks

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Postgres DSN or password appears in logs/status | Critical secret leakage | Redaction paths, dashboard tests, secret scan fixtures |
| Poller rebroadcasts or mutates payload | Duplicate tx / loss of trust | Separate poller interface, no signer dependency, idempotency tests |
| Advanced caps count the wrong historical window | False deny or over-spend | Deterministic time-window tests and persisted intent queries |
| Portfolio provider returns unsafe payload | Secret or provider internals leak | Response sanitizer and fail-closed tests |
| Admin endpoint accidentally enters NyxID catalog | Agent sees operator surface | Catalog forbidden operationIds and OpenAPI contract tests |
| Mission scope becomes too broad | Review fatigue / hidden integration bugs | Split into independent WPs with reviewable ownership |

## Success Criteria

| ID | Outcome | Status | Measurement |
| --- | --- | --- | --- |
| SC-001 | SQLite default behavior remains green while Postgres config path exists and fails closed safely. | Confirmed | Existing tests pass; Postgres config tests cover missing/invalid DSN. |
| SC-002 | Tx poller reconciles statuses without signer/broadcast. | Confirmed | Poller integration tests prove idempotent `TX_PENDING`/`CONFIRMED`/`FAILED` transitions. |
| SC-003 | Operator readiness is visible and redacted. | Confirmed | Admin-only endpoint tests cover auth, status fields, and no secret values. |
| SC-004 | Portfolio read-only surface is safe. | Confirmed | Portfolio tests prove no tx intent/approval/signer call and catalog includes only safe read operation. |
| SC-005 | Advanced approval policy blocks unsafe prepares before intent creation. | Confirmed | Address deny, missing allow, daily cap, weekly cap and operation cap tests. |
| SC-006 | Completion audit advances Mission 5 evidence and keeps Mission 6/operator-gated items explicit. | Confirmed | `scripts/audit-original-plan.ts` and docs pass. |

## Acceptance Scenarios

1. **SQLite backward compatibility**: Given no storage env override, Gateway bootstraps SQLite and all Mission 1-4 tests still pass.
2. **Postgres fail closed**: Given `GATEWAY_STORAGE_BACKEND=postgres` without required connection config, Gateway startup fails with a redacted configuration error.
3. **Postgres schema guard**: Given a migration introduces a secret-looking column, bootstrap rejects it before app readiness.
4. **Poller disabled**: Given default config, no background poller starts and no tx status mutation occurs.
5. **Poller reconciliation**: Given a sent intent with txId and mock node status confirmed, one poll cycle updates status to `CONFIRMED`; repeated cycles are no-op.
6. **Poller failure**: Given node adapter unavailable, poller records retriable status/audit without marking terminal failure or rebroadcasting.
7. **Operator readiness auth**: Given missing or non-admin identity, operator readiness endpoint is denied; given admin, it returns redacted status.
8. **Audit pagination/filter**: Given stored audit events, admin can page/filter without seeing request/response secret values.
9. **Portfolio read-only**: Given allowlisted wallet, portfolio returns public token/NFT summary and does not call signer or create tx intent.
10. **Advanced policy deny**: Given denied address or cap overflow, prepare returns policy denial and no approval or tx intent is created.
11. **Catalog drift**: Given admin operator operationIds or raw portfolio/write operationIds appear in agent catalog, verifier fails.
12. **Load/smoke**: Given deterministic local test mode, load/smoke scripts complete without external credentials and without secret output.

## Edge Cases

- Postgres mode configured with empty, malformed, or redacted-looking DSN
- SQLite readonly mode with migrations needed
- Poller sees intent with txId but missing wallet/owner data
- Poller sees chain result unknown for several cycles
- Terminal tx already `CONFIRMED` or `FAILED`
- Address appears in both allow and deny lists
- Daily/weekly cap window boundary at UTC midnight/week rollover
- Contract write with approve cap and global spend cap both applicable
- Portfolio provider returns hidden fields such as `privateKey`, `authorization`, `rawTx`, `ownerSecret`
- Operator status response includes nested provider error details

## Definition of Done

- Spec, plan, tasks, implementation, review, acceptance, mission review and retrospective artifacts exist under Spec Kitty governance.
- At least one implementation commit exists per WP.
- Relevant unit, integration, contract, ops/security and smoke/load tests pass.
- `pnpm test`, `pnpm build`, `pnpm lint`, `pnpm test:contract`, `pnpm test:security`, `pnpm exec tsx scripts/verify-nyxid-catalog.ts`, and `pnpm exec tsx scripts/audit-original-plan.ts` pass.
- Operator docs, security review and completion audit are synchronized with Mission 5 evidence.
- No API response, DB record, audit event, log, test fixture, OpenAPI example, doc or Spec Kitty artifact contains wallet signing credentials, guardian secrets, manager keys, DSN passwords, bearer values, delegation tokens or raw signed transaction material.
