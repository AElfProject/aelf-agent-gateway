# Documentation Plan: aelf Workflow Approval Catalog / 文档计划

**Branch**: `codex/12-workflow-approval-catalog`  
**Date**: 2026-08-05  
**Spec**: `kitty-specs/12-workflow-approval-catalog-01KZ8FBB/spec.md`

## Summary / 摘要

Create a three-page bilingual documentation set that lets an owner, operator or integrator answer: what task exists, what is running now, how many approvals it currently requires, how many approvals it should require, and what change forces reapproval.

创建三份互相链接的中英文文档，让 owner、operator 和 integrator 能快速回答：有哪些任务、目前哪些在运行、当前需要几次审批、优化后应审批几次，以及什么变化必须重新审批。

## Documentation Architecture / 文档架构

| Page | Divio type | Reader question |
| --- | --- | --- |
| `docs/workflow-approval-catalog.md` | Reference | Which workflows and operationIds exist, and what is their status? |
| `docs/workflow-approval-model.md` | Explanation | Why can one approval safely cover multiple transactions, and where can it not? |
| `docs/workflow-interaction-guide.md` | How-to | What does the user and agent do step by step today and after optimization? |

A tutorial is deferred until a workflow orchestrator exists. There is no generator: checked Markdown is the correct format because the catalog combines source, runtime and external-provider evidence rather than code comments alone.

## Source Hierarchy / 来源优先级

1. Current Gateway source at v0.3 code revision `c930280`.
2. Live local `/openapi.json` observation, timestamped separately.
3. Mission 11 specification and plan for future NyxID Mobile behavior.
4. Fixed installed package versions and official aelf Skills Hub revision.
5. Provider documentation only when fixed source cannot answer the question.

Conflicts are resolved by preserving separate columns; a later source never silently overwrites a running-state observation.

## Decisions / 决策

### ADR-DOC-01: Three Divio Pages

**Choice**: separate catalog, model and interaction guide.  
**Alternative**: one very large mixed page.  
**Reason**: reference tables, architectural explanation and goal-oriented steps have different reader modes and validation rules.

### ADR-DOC-02: Stable Workflow IDs

Every canonical workflow receives an ID such as `PAY-01`, `AWK-03` or `NFT-07`. OperationIds and future implementation tests refer to these IDs. Provider tools are grouped by user outcome rather than copied one-for-one.

### ADR-DOC-03: Status Is Multi-dimensional

The catalog records running local status, current source status and provider-skill status independently. `SKILL_AVAILABLE` never implies a Gateway route or safe approval projector.

### ADR-DOC-04: Parent Manifest, Child Dispatch

The optimized model authorizes one immutable Manifest. Each on-chain child retains an independent `prepareId`, signed bytes journal, transaction ID and exactly-once dispatch. Reusing a current 1:1 approval ID across unrelated intents is rejected.

### ADR-DOC-05: Approval Count Means Human Decisions

Tables report owner approval, guardian proof and child transaction counts separately. A CA guardian proof is never relabelled as a Nyx owner approval.

## Content Shape / 内容结构

### Reference Catalog

- status vocabulary and evidence timestamp;
- canonical read and write workflow table;
- current versus optimized approval count;
- wallet support and external prerequisites;
- provider-skill gaps;
- exact 65-operation appendix.

### Approval Model

- four approval classes;
- immutable Manifest fields and hash boundary;
- child DAG and state transitions;
- universal and domain reapproval triggers;
- partial failure, restart, cancellation and compensation;
- forbidden one-prompt cases;
- phased implementation priority.

### Interaction Guide

- fixed five-part approval card;
- current and optimized steps for wallet, transfer, contract, Awaken, NFT, Token, DAO, CA and cross-chain;
- example Mobile approval summaries;
- timeline and incident outcomes;
- operator deployment blockers.

## Generation Sequence / 生成顺序

1. Freeze source register and evidence labels.
2. Generate canonical workflow inventory and 65/65 operation mapping.
3. Generate approval model and Manifest contract.
4. Generate current-versus-target interaction flows.
5. Cross-link README language entry points.
6. Run deterministic coverage, links, formatting and secret checks.
7. Perform independent review and publish handoff.

## Validation / 验证

- Extract source operationIds and ensure count is exactly 65 with no duplicate or unmapped item.
- Fetch the running local OpenAPI only for a timestamped comparison; expected current observation is 38.
- Verify every write workflow includes owner approvals, guardian proofs, child transactions and reapproval triggers.
- Verify every `IMPLEMENTED_DEFAULT_OFF` claim has a source flag and every `SKILL_AVAILABLE` claim has a fixed package/source.
- Verify no absolute personal path or secret-looking value exists.
- Run `pnpm docs:api:check`, `pnpm verify:catalog`, `pnpm secret:scan` and relevant Markdown/link checks.

## Risks / 风险

| Risk | Control |
| --- | --- |
| Local service upgrades during authoring | Timestamp observation; do not overwrite source status |
| External provider capability changes | Pin package versions and Hub commit |
| A table hides safety nuance | Link every write entry to interaction/model sections |
| Bilingual text drifts | Share normative IDs/tables and translate prose section by section |
| Documentation implies implementation | Use explicit status vocabulary and blockers |

## Cost and Rollback / 成本与回滚

Documentation delivery is approximately 0.5 engineer-day including evidence and review. It changes no runtime, database or provider configuration. Rollback is a documentation revert; planned capabilities are downgraded to their factual prior status rather than weakening safety requirements.

## Exit Criteria / 退出标准

- Reference, explanation and how-to pages exist and cross-link.
- All FR/NFR/constraints are represented in tasks and validation.
- 65/65 operation mapping and current 38-operation observation are reproducible.
- P0 implementation blockers are visible in the catalog and README does not claim Mobile or composite approval is shipped.
- Independent review verdict is ready-to-publish.
