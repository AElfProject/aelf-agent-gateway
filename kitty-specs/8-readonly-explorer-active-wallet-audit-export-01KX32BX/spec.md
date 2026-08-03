# Feature Specification: 8.Read-only Explorer, Active Wallet and Audit Export

**Mission ID**: `01KX32BXN2NE61JMJKA99S4AW2`  
**Mission Type**: software-dev  
**Status**: Draft - ready for planning  
**Created**: 2026-07-09  
**Source Brief**: `/Users/project-owner/Downloads/NyxID+本地aelfWalletGateway方案.md`
**Previous Evidence**: `docs/completion-audit.md`, `docs/security-review.md`, `kitty-specs/7-ca-recover-guardian-governed-flow-01KX2T93/mission-review-report.md`  
**External References**: `ChronoAIProject/NyxID`, `AElfProject/aelf-skills`, `AElfProject/aelf-command`, `AelfScanProject/aelfscan-skill`, `aelfscan.io`

## Intent Summary

本 mission 补齐原始方案中仍未充分落地、且可以在不扩大 signer/private-key surface 的前提下交付的 V1/V2 能力：

- `setAelfActiveWallet`：让用户/高级用户可以安全切换当前钱包，保留 owner isolation 和 audit。
- `getAelfTokenList`：把原始方案中的 token list 独立成 NyxID-visible read-only tool，而不是只依赖 portfolio 汇总。
- 扩展 AelfScan read-only explorer：block detail、statistics、token detail、NFT detail、contract events，覆盖原始方案 Explorer 模块列出的只读查询面。
- Enterprise audit export：让 Admin 能导出 bounded、redacted、machine-readable audit evidence，支撑企业审计和 completion audit。
- Signed transaction preview readiness：为 transfer / contract write / CA operation approval UI 和 API 增加 public-only transaction preview evidence，但不生成 raw signed transaction，不暴露 signature，不绕过 approval/send。

目标不是启用 eBridge、Awaken DEX、DAO/governance 写操作、hardware wallet、MPC 或 external signer daemon。那些仍属于 operator-gated/high-risk capability，除非后续 mission 有明确 provider、allowlist、approval 和 live evidence。当前 mission 先把低风险 read-only/审计/预览能力补全，并把高风险 V2 能力放入明确的 capability registry / forbidden catalog 边界，避免“没实现但看起来已完成”的漂移。

## Users & Jobs To Be Done

| Actor | Job To Be Done | Success Outcome |
| --- | --- | --- |
| 普通用户 | 切换 active wallet、查看 token list / NFT / explorer details | Agent 可以用稳定工具查询公共链上信息，不接触 signer |
| 高级用户 | 在多钱包场景下管理 active wallet，并看到交易/合约/CA 操作的 public preview | active 状态只影响 owner 自己；preview 可审但不可签名 |
| Admin / Auditor | 导出安全、可过滤、可脱敏的 audit evidence | CSV/JSONL export bounded、redacted、带 traceId，不包含 credential |
| NyxID agent | 只调用 Gateway-curated read-only/admin-safe tools | OpenAPI operationId 明确稳定；raw swap/bridge/signer operation 继续 forbidden |
| Security reviewer | 证明新增 explorer/export/preview 不引入写路径或 secret 泄漏 | Contract/security tests、catalog verifier、audit checker 全部通过 |

## Product Options Considered

| Option | Description | Trade-off | Decision |
| --- | --- | --- | --- |
| A. 直接集成更多原始 aelf/AelfScan MCP tools | 把 aelfscan-skill / aelf-node-skill 原始工具暴露给 NyxID | 快，但会扩大 tool surface，难统一 audit/redaction/operationId | Rejected |
| B. Gateway 内继续封装 curated read-only/admin tools | 复用现有 Fastify/OpenAPI/provider seam，逐个暴露稳定 operationId | 多写一些 adapter/schema/test，但安全边界一致 | Selected |
| C. 直接实现 bridge/swap/DAO 写操作 | 更接近 V2 全功能钱包 | 需要真实 provider、allowlist、资金风险、复杂 approval；不适合在无 operator evidence 下自动化完成 | Rejected for this mission |

## Primary Scenarios

### Active wallet switching

1. 用户已有多个 wallet profile。
2. Agent 调用 `setAelfActiveWallet({ walletId })`。
3. Gateway 校验 NyxID owner、wallet 存在且属于当前用户。
4. Gateway 在同一 owner 范围内将目标 wallet 设为 active，并取消其他 active。
5. Gateway 记录 audit：operationId、walletId、owner、traceId、status、risk `MEDIUM`。
6. 返回 public wallet metadata，不返回 secret。

### Token list

1. Agent 调用 `getAelfTokenList({ walletId?, address?, chainId })`。
2. Gateway 校验 owner/address、chainId，调用 read-only token provider seam。
3. 返回 symbol、contractAddress、decimals、balance/metadata 等 public fields。
4. Provider unavailable / unsafe payload 失败关闭；不创建 tx intent、不触发 approval、不调用 signer。

### Extended AelfScan read-only

1. Agent 查询 block detail、statistics、token detail、NFT detail 或 contract events。
2. Gateway 复用 AelfScan read-only adapter seam，规范 query bounds、chainId 和 pagination。
3. 返回 redacted public result；所有动态 provider payload 经过 `toRedactedRecord` / secret redaction。
4. operation risk 为 `LOW`，audit 中记录 chainId、operationId、traceId、status。

### Enterprise audit export

1. Admin 调用 `exportAelfAuditEvents({ format, filters, limit })`。
2. Gateway 复用 audit repository 的 bounded filters，强制 admin scope。
3. 支持 `jsonl` 和 `csv` 两种机器可读格式；默认 limit bounded，并拒绝 unbounded export。
4. 输出仅包含 redacted/public fields：time、traceId、nyxUserId、agentId、operationId、walletId、chainId、risk、approvalId、txId、status、errorCode。
5. 不导出 Authorization、delegation token、wallet path、provider raw payload、request/response raw body、DSN、password 或 secret-looking values。

### Public transaction preview

1. Transfer / contract write / CA operation prepare response 包含 public-only `preview` object。
2. Approval UI 渲染 preview：operation、chain、from/to 或 contract/method、amount/rawAmount、fee estimate、payloadHash、risk、expiry。
3. Preview 不包含 raw signed transaction、signature、private key、manager key、guardian secret、verification code、provider token。
4. Preview 是 approval evidence，不是可广播 payload；send 仍只接受 `prepareId`。

## Domain Language

| Term | Canonical Meaning | Avoid / Notes |
| --- | --- | --- |
| Active wallet | Owner-scoped default wallet profile used by agent workflows | Not a global process wallet; not a signer context export |
| Token list | Read-only list of fungible token public metadata/holdings | Not swap, transfer, approve, or bridge |
| Explorer detail | AelfScan/aelf-node public chain data | Read-only only; no signer or tx intent |
| Audit export | Admin-only bounded redacted export for compliance/evidence | Not raw DB dump |
| Public transaction preview | Human-readable pre-signing evidence derived from prepared intent | Not raw signed tx, signature, or provider payload |
| Capability registry | Documented status of high-risk future capabilities | Not an MCP surface to execute forbidden operations |

## Functional Requirements

| ID | Requirement | Status | Acceptance Criteria |
| --- | --- | --- | --- |
| FR-001 | 系统必须提供 owner-scoped `setAelfActiveWallet`。 | Confirmed | Only wallet owner can set active; exactly one active wallet per owner; audit records MEDIUM risk event. |
| FR-002 | 系统必须提供 read-only `getAelfTokenList`。 | Confirmed | Returns normalized public token list for owned wallet/address and never creates tx intent, approval, signer or broadcast calls. |
| FR-003 | 系统必须扩展 AelfScan block detail 查询。 | Confirmed | `getAelfscanBlockDetail` accepts bounded chain/block query and returns redacted public block data. |
| FR-004 | 系统必须扩展 AelfScan statistics 查询。 | Confirmed | `getAelfscanStatistics` returns bounded public statistics without signer/audit secret exposure. |
| FR-005 | 系统必须扩展 AelfScan token/NFT detail 查询。 | Confirmed | `getAelfscanTokenDetail` and `getAelfscanNftDetail` return normalized public data with provider secret rejection. |
| FR-006 | 系统必须扩展 AelfScan contract events 查询。 | Confirmed | `listAelfscanContractEvents` supports chainId, contract, eventName, block range/page bounds and returns public event rows only. |
| FR-007 | 系统必须提供 admin-only bounded audit export。 | Confirmed | `exportAelfAuditEvents` supports JSONL/CSV, requires admin scope, uses bounded filters, and exports redacted public fields only. |
| FR-008 | 系统必须为 prepared write intents 提供 public-only preview evidence。 | Confirmed | Transfer, contract write and CA prepare responses/approval summaries expose preview fields and keep send schemas prepareId-only. |
| FR-009 | Catalog 必须新增 curated operationId，并保持 raw/high-risk V2 operationId forbidden。 | Confirmed | Required IDs include active wallet/token/explorer/export; forbidden IDs include bridge/swap/DAO/raw signer/import/export/delete/unlimited approve. |
| FR-010 | Completion audit/security/operator docs 必须同步 Mission 8 evidence。 | Confirmed | Docs and `scripts/audit-original-plan.ts` recognize remaining low-risk read-only/export/preview coverage while preserving high-risk operator-gated caveats. |

## Non-Functional Requirements

| ID | Requirement | Status | Measurement |
| --- | --- | --- | --- |
| NFR-001 | Secret exposure count remains 0 across API, HTML, export, audit, docs and tests. | Confirmed | `pnpm test:security` and secret scanner pass with export/preview fixtures. |
| NFR-002 | All explorer/export queries must be bounded. | Confirmed | Pagination/range/limit validation rejects unbounded or oversized requests. |
| NFR-003 | Read-only operations must not call signer/broadcast or create tx intents. | Confirmed | Integration tests assert signer/provider write seams are not called. |
| NFR-004 | OperationId names remain stable and agent-friendly. | Confirmed | Catalog verifier locks required operationIds and duplicate detection. |
| NFR-005 | No new unmaintained dependency is required. | Confirmed | Prefer existing maintained Gateway adapter seams and aelf/AelfScan public APIs; any new package requires explicit plan justification. |

## Constraints

| ID | Constraint | Status | Rationale |
| --- | --- | --- | --- |
| C-001 | Do not implement eBridge/cross-chain send, Awaken DEX swap, DAO/governance mutation in this mission. | Confirmed | Those require separate high-risk provider/approval/live evidence design. |
| C-002 | Do not expose import/export/delete wallet or raw signer/signed transaction material. | Confirmed | Original plan explicitly forbids these agent tools. |
| C-003 | Do not make audit export a raw DB dump. | Confirmed | Enterprise export must be curated/redacted and bounded. |
| C-004 | Do not let active wallet switch bypass owner isolation or policy. | Confirmed | Active state is owner-scoped only. |
| C-005 | Do not claim live hosted NyxID, live CA mutation, real bridge/swap, hardware/MPC readiness without operator evidence. | Confirmed | Completion audit must keep those caveats explicit. |

## In Scope

- Wallet route/service/schema/repository support for `setAelfActiveWallet`
- Token list route/service/provider seam using existing read-only portfolio/explorer patterns
- AelfScan adapter/service/routes/schemas for block detail, statistics, token detail, NFT detail and contract events
- Admin audit export route/service/schema for CSV and JSONL
- Public preview domain shape for existing prepared write intents and approval UI
- NyxID catalog required/forbidden operation updates
- Unit/integration/contract/security tests
- Operator guide, security review, completion audit and original-plan audit updates

## Out of Scope

- Raw AelfScan/aelf-node/Portkey tool passthrough
- eBridge/cross-chain transfer execution
- Awaken DEX quote/swap execution
- DAO/governance mutation execution
- Wallet import/export/delete/backup through agent
- Raw signed transaction generation/export
- Hardware wallet, MPC or external signer daemon implementation
- Public SaaS dashboard or mobile push approval implementation

## Assumptions

- Existing `WalletProfileRepository` already has active-wallet update semantics that can be safely exposed through service/route tests.
- Existing `PortfolioService` normalization can be reused or split for `getAelfTokenList` without adding a write path.
- AelfScan provider differences can be normalized through adapter seams and tested with deterministic fixtures.
- Audit export can reuse existing `AuditService`/repository filters and does not require external object storage in this mission.
- Preview evidence can be derived from existing tx intent public summaries and payload hashes.

## Dependencies

| Dependency | Role | Expected Use |
| --- | --- | --- |
| `WalletProfileRepository` | Active wallet owner-scoped state | Set exactly one active wallet per owner |
| `PortfolioService` / read-only provider seam | Token list normalization | Return public token list without signer side effects |
| `AelfScanAdapter` | Explorer read-only provider | Add block/statistics/token/NFT/events methods |
| `AuditService` | Export source and redaction boundary | Admin-only bounded export |
| `ApprovalService` / UI renderers | Public preview display | Render preview evidence without raw tx |
| Catalog verifier | Agent-visible surface contract | Required/forbidden operationIds and send schema safety |

## Risks

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Explorer provider returns secret-looking or unexpectedly large payload | Medium | Redaction, response size/bounds, provider fixture security tests |
| Audit export leaks sensitive request/response hashes or raw values | High | Curated export schema, admin scope, secret scan fixtures |
| Active wallet switch affects another user | High | Repository owner filter and integration tests |
| Preview is confused with a signable transaction | High | Name fields as public preview/evidence only; no raw tx/signature; send remains prepareId-only |
| Scope creep into bridge/swap/DAO write | Critical | Forbidden catalog IDs and docs keep high-risk features operator-gated |

## Success Metrics

| Metric | Target |
| --- | --- |
| Catalog safety | Required Mission 8 operationIds present; forbidden V2/raw signer IDs absent |
| Security | `pnpm test:security` passes; no secret-looking value in export/preview fixtures |
| Read-only discipline | Explorer/token tests assert no signer/broadcast/tx-intent side effects |
| Audit usability | JSONL/CSV export can be parsed and includes traceId/operation/status/risk |
| Completion audit fidelity | No low-risk original-plan read-only/admin gap remains untracked after Mission 8 |

## Acceptance Scenarios

1. **Set active wallet**: Given two wallets for one owner, when `setAelfActiveWallet` is called for the second wallet, then only the second wallet is active and another owner’s wallet is unchanged.
2. **Set active unauthorized**: Given wallet belongs to another owner, when active switch is attempted, then Gateway returns `WALLET_NOT_FOUND` or equivalent owner-safe error.
3. **Token list read-only**: Given token provider returns public token records, when `getAelfTokenList` is called, then response is normalized and no tx intent/approval/signer call occurs.
4. **Explorer block detail**: Given provider returns block data, when `getAelfscanBlockDetail` is called, then response is redacted and audit risk is LOW.
5. **Explorer statistics**: Given statistics query exceeds allowed range, when request is made, then Gateway rejects it before provider call.
6. **Token/NFT detail**: Given provider returns secret-looking metadata, when token/NFT detail is queried, then Gateway redacts or rejects according to existing safety policy.
7. **Contract events**: Given contract event query has oversized page or invalid block range, when requested, then Gateway returns validation error.
8. **Audit export JSONL/CSV**: Given admin scope, when bounded export is requested, then output parses and includes only curated public fields.
9. **Audit export non-admin**: Given normal user, when export is requested, then Gateway denies access.
10. **Preview evidence**: Given transfer/contract/CA prepare, when approval page renders, then preview is visible but raw signed tx/signature/private material is absent.
11. **Catalog contract**: Given OpenAPI is generated, catalog verifier requires new curated IDs and forbids bridge/swap/DAO/raw signer/import/export/delete IDs.
12. **Completion audit**: Given Mission 8 completes, original-plan audit recognizes active wallet/token list/extended explorer/audit export/preview evidence and preserves high-risk V2 caveats.

## Edge Cases

- User has no wallet profiles
- Active wallet target is already active
- Token provider unavailable
- AelfScan provider returns sparse records or unknown fields
- Block range start > end
- Contract event query uses unsupported chainId
- CSV values contain commas, quotes or newline characters
- JSONL export has empty result set
- Preview fields contain HTML-like labels or secret-looking text
- Audit repository returns redacted hashes only

## Definition of Done

- Spec, plan, tasks, implementation, review, acceptance, mission review and retrospective artifacts exist under Spec Kitty governance.
- At least one implementation commit exists per WP.
- `pnpm test`, `pnpm build`, `pnpm lint`, `pnpm test:contract`, `pnpm test:security`, `pnpm exec tsx scripts/verify-nyxid-catalog.ts`, and `pnpm exec tsx scripts/audit-original-plan.ts` pass.
- New read-only/export/preview routes are covered by integration and security tests.
- Operator guide, security review and completion audit are synchronized with Mission 8 evidence.
- No API response, export, HTML page, DB record, audit event, log, test fixture, OpenAPI example, doc or Spec Kitty artifact contains wallet signing credentials, bearer values, delegation tokens, provider secrets, raw signed transactions or raw provider payloads.
