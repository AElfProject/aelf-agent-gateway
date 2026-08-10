# Issue Matrix / 问题矩阵 - 12-live-transaction-acceptance-01KZAHY3

Mission 12 来源于已确认的小额 live transaction 验收方案，而非外部 tracker issue。下表记录 post-merge review 发现、处置状态与可复核证据；未修复的 Gateway reconciliation defect 明确转入后续 Mission，不计为已完成。

| Issue | Title | Verdict | Evidence ref |
|-------|-------|---------|--------------|
| NO-TRACKER-ISSUE | Plan-driven small-value live transaction acceptance with no external issue reference | verified-already-fixed | `spec.md`; `acceptance-matrix.json`; WP01-WP08 review artifacts; `docs/live-transaction-acceptance-report.md` |
| M12-POST-001 | Gateway cannot reconcile the production-shaped public tDVV transaction response | deferred-with-followup | Follow-up Mission 13: `13. AELF public-node transaction reconciliation hardening`; `mission-review-report.md` DRIFT-1; `docs/live-transaction-acceptance-report.md` section 6 |
| M12-POST-002 | Merge terminus recorded a personal absolute retrospective path | fixed | `status.events.jsonl` `RetrospectiveCaptured.record_path` is repo-relative; `pnpm secret:scan` |

