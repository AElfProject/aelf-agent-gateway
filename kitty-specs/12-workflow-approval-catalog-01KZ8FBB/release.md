# Documentation Release / 文档发布交接

**Mission**: `12-workflow-approval-catalog-01KZ8FBB`  
**Release date**: 2026-08-05  
**Release unit**: repository Markdown on `codex/12-workflow-approval-catalog`

**Gateway evidence revision**: `c93028003b3c015fd22df1eb33a7d4063df6aa51`

**Documentation release candidate**: `c3dfad3` plus the final acceptance-metadata commit

## Published Files / 发布文件

- `docs/workflow-approval-catalog.md` - reference inventory, exact interface mapping and approval counts.
- `docs/workflow-approval-model.md` - bounded Manifest, child authorization, recovery and reapproval contract.
- `docs/workflow-interaction-guide.md` - current and optimized user journey by domain.
- `README.md` and `README_EN.md` - public navigation entry points.

## Publication Method / 发布方式

There is no separate documentation host or generated site. The Markdown files publish with the repository after review and PR merge. / 没有独立文档站或生成产物；评审并通过 PR 合并后，Markdown 随仓库发布。

## Validation / 验证

Run before merge and whenever the catalog changes: / 合并前及 catalog 变化时执行：

```bash
pnpm test:contract
pnpm verify:catalog
pnpm docs:api:check
pnpm secret:scan
```

The operation coverage and local-link checks are recorded in `audit-report.md`. / operation 覆盖与本地链接检查记录在 `audit-report.md`。

## Ownership and Refresh Triggers / 维护责任与刷新触发

Gateway maintainers own the catalog. Refresh all three pages when an operationId, provider version, wallet support boundary, feature flag, approval projector, NyxID provider, child transaction shape or recovery rule changes. / Gateway 维护者负责目录；接口、provider 版本、钱包边界、开关、审批投影、NyxID provider、子交易结构或恢复规则变化时必须同步刷新三份文档。

Review cadence is event-driven for every release and at least quarterly while the Gateway is in production trial. Support and future revalidation are owned by the repository maintainers through normal issue and PR review. Accepted caveats and implementation blockers remain in [the audit report](audit-report.md). / 评审随每次发布触发，生产试点期间至少每季度复核；仓库维护者通过常规 issue 与 PR 承担支持和再验证责任，已接受 caveat 与实现 blocker 见审计报告。

## Handoff Status / 交接状态

- [x] Public documents generated and cross-linked.
- [x] 65/65 operationIds mapped exactly once.
- [x] Current and planned behavior separated.
- [x] Approval, child-count, wallet and reapproval semantics documented.
- [x] Contract, catalog, README API, secret and link checks passed.
- [x] Independent reviewer passed the documentation; two reproduced implementation blockers remain explicit.
- [ ] Mission branch reviewed and merged through PR; no direct main push.

## Rollback / 回滚

Revert the documentation commit if publication is rejected. Runtime and database rollback are unnecessary because this mission changes no executable code, configuration or schema. Never roll back by relabelling planned behavior as shipped. / 如发布被拒绝可回退文档 commit；本 Mission 不修改运行代码、配置或 schema，无需运行时或数据库回滚。不得通过把计划能力改写成已上线来“回滚”。
