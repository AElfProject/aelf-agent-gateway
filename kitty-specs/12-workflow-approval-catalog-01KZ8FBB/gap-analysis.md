# Workflow Approval Documentation Gap Analysis / 工作流审批文档缺口分析

**Audit date / 审计日期**: 2026-08-05  
**Mode / 模式**: mission-specific gap filling  
**Source baseline / 源码基线**: `c930280` for v0.3 DApp code; Mission 11 planning through `3ea097d`  
**Live comparison / 运行实例对照**: `http://127.0.0.1:8787/openapi.json`, observed 2026-08-05

## Audit Rule / 审计规则

Each area is classified against the four Divio types. `PRESENT` means the relevant user task is accurately covered. `PARTIAL` means some endpoint or operational detail exists but the complete task or approval meaning is absent. `STALE` means the document conflicts with a checked runtime or source behavior. `MISSING` means no relevant artifact exists. `DEFERRED` is an explicit scope decision.

每个领域按 Divio 四种类型检查。`PRESENT` 表示相关用户任务被准确覆盖；`PARTIAL` 表示只有接口或局部操作信息，缺少完整任务或审批语义；`STALE` 表示文档与已检查的运行行为或源码冲突；`MISSING` 表示不存在；`DEFERRED` 表示明确延后。

Coverage uses `PRESENT=1`, `PARTIAL=0.5`, `STALE=0`, `MISSING=0`, and excludes `DEFERRED`. The initial matrix contains 11 full points from 40 non-deferred cells: **27.5%**.

## Existing Documentation Inventory / 现有文档清单

| Artifact | Divio type | Confidence | Relevant coverage |
| --- | --- | --- | --- |
| `README.md`, `README_EN.md` | Tutorial + reference + explanation mixture | High | Current 65-operation source claim, basic transfer approval, capability flags |
| `docs/nyxid-aelf-gateway-operator-guide.md` | How-to | High | Deployment, transfer, contract, CA and local approval operations |
| `docs/v0.3.0-agent-capabilities-live-evidence.md` | Reference/evidence | High | Provider and external-blocker status for Awaken, DAO and NFT |
| `docs/v0.3.0-agent-capabilities-live-checklist.md` | How-to/checklist | High | Live acceptance prerequisites, not end-user workflows |
| `docs/completion-audit.md` | Reference/evidence | High | Explicitly deferred capabilities such as cross-chain |
| `docs/security-review.md` | Explanation/reference | High | Per-intent approval and security boundaries |
| `kitty-specs/11-nyxid-mobile-approval-01KZ630N/*` | Specification/explanation | High | Planned Mobile approval provider, still based on one approval per intent |

## Divio Coverage Matrix / Divio 覆盖矩阵

| Area | Tutorial | How-to | Reference | Explanation | Main gap |
| --- | --- | --- | --- | --- | --- |
| Runtime/source status | `MISSING` | `PARTIAL` | `STALE` | `MISSING` | Local service has 38 operations while clean source has 65 |
| Wallet lifecycle | `PARTIAL` | `PRESENT` | `PRESENT` | `PARTIAL` | Skill-only import/backup/delete boundary is not summarized |
| Transfer and allowances | `PRESENT` | `PRESENT` | `PRESENT` | `PARTIAL` | No bounded batch/recurring approval model |
| Generic contract | `MISSING` | `PRESENT` | `PRESENT` | `PARTIAL` | Hash-only summary is not enough for opaque/high-risk writes |
| Awaken | `MISSING` | `MISSING` | `PARTIAL` | `MISSING` | Allowance + swap approval count and liquidity gap are undocumented |
| eForest NFT | `MISSING` | `MISSING` | `PARTIAL` | `MISSING` | Composite create/list/buy flows and residual allowances are undocumented |
| SEED and Token creation | `MISSING` | `MISSING` | `MISSING` | `MISSING` | Official skill supports primitives; Gateway has no curated workflow |
| TomorrowDAO | `MISSING` | `MISSING` | `PARTIAL` | `MISSING` | Proposal/vote are present; DAO/BP/resource workflow boundary is absent |
| Portkey CA | `PARTIAL` | `PRESENT` | `PRESENT` | `PARTIAL` | Owner approval and guardian proof are not clearly separated in workflow UX |
| Workflow approval model | `DEFERRED` | `MISSING` | `MISSING` | `PARTIAL` | Mission 11 has Mobile delivery but not parent workflow authorization |
| Cross-chain and standing policy | `DEFERRED` | `MISSING` | `PARTIAL` | `MISSING` | Correct staged-approval boundary is not documented |

## Drift and Safety Findings / 漂移与安全发现

| ID | Priority | Finding | Evidence | Documentation action |
| --- | --- | --- | --- | --- |
| GAP-001 | P0 | Current local service exposes 38 operations; clean source defines 65 | Live OpenAPI versus `src/domain/nyxid-catalog-contract.ts` | Add separate running/source status columns |
| GAP-002 | P0 | All current approval producers create `LOCAL`; Mobile is not shipped | `src/services/domain-intent-service.ts`, Mission 11 | Mark Mobile as `PLANNED`, never current |
| GAP-003 | P0 | DApp approval summaries can fall back to transfer-shaped output | `src/services/approval-service.ts`, `src/schemas/approval.ts` | Mark DApp writes blocked from production until typed projector exists |
| GAP-004 | P0 | Global write-mode route guard does not enumerate Awaken/DAO/NFT routes | `src/plugins/write-mode.ts`, DApp route files | Record deployment blocker; require implementation follow-up |
| GAP-005 | P1 | Current approval is per child transaction, causing repeated prompts | Awaken and NFT write services | Define parent Manifest plus child intents |
| GAP-006 | P1 | Official eForest skill supports buy SEED/create/issue Token; Gateway does not | Official aelf Skills Hub catalog | Add `SKILL_AVAILABLE`, `PLANNED` workflows |
| GAP-007 | P1 | Awaken add/remove liquidity is available in the skill but absent from Gateway | Official aelf Skills Hub catalog | Add gap entries and optimized composite flow |
| GAP-008 | P1 | TomorrowDAO skill is broader than proposal/vote | Official aelf Skills Hub catalog | Add DAO create/update, BP and resource gap entries |
| GAP-009 | P1 | DAO vote rejects insufficient allowance rather than preparing a prerequisite | `src/services/dao-write-service.ts` | Document current failure and target approve+vote flow |
| GAP-010 | P2 | Auctions, cross-chain and standing policies need different approval semantics | Mission 11 constraints and completion audit | Define staged/conditional and future policy classes |

## Priority / 优先级

1. **P0 correctness**: distinguish 38 running from 65 source; disclose LOCAL-only approvals; block claims that DApp writes are production-ready.
2. **P0 safety**: document typed projector and global write-disable gaps as implementation blockers.
3. **P1 task UX**: define bounded composite approval for Awaken, NFT and Token creation.
4. **P1 ecosystem coverage**: list official skill workflows that are not Gateway-curated.
5. **P2 future models**: staged cross-chain/auction flows and independent standing-policy authorization.

## Audit Exit / 审计退出条件

- The generate phase must produce distinct reference, explanation and how-to pages.
- Each gap above must be either filled by those pages or explicitly retained as an implementation blocker.
- No page may use `implemented` to describe a provider primitive that Gateway has not curated.
- The final audit must rerun 65/65 mapping, current live OpenAPI comparison and secret scanning.
