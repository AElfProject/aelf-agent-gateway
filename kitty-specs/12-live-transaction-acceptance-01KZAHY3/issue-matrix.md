# Issue Matrix / 问题矩阵 - 12-live-transaction-acceptance-01KZAHY3

Mission 12 来源于已确认的小额 live transaction 验收方案，而非外部 tracker issue。下表记录 post-merge review 发现、处置状态与可复核证据；原先 deferred 的 Gateway reconciliation defect 已由后续 Mission 13 修复并通过独立 review，Mission 12 当时的历史 review 结论保持不变。

| Issue | Title | Verdict | Evidence ref |
|-------|-------|---------|--------------|
| NO-TRACKER-ISSUE | Plan-driven small-value live transaction acceptance with no external issue reference | verified-already-fixed | `spec.md`; `acceptance-matrix.json`; WP01-WP08 review artifacts; `docs/live-transaction-acceptance-report.md` |
| M12-POST-001 | Gateway cannot reconcile the production-shaped public tDVV transaction response | fixed | Mission 13 `13-aelf-public-node-reconciliation-01KZMSBZ`; decoder commits `2f40e3b`, `ab6d46e`; route commit `bb44c6f`; approved review transitions `46443f1`, `7dbb6d8`; production-shaped focused regression 68/68 and full suite 1886 passed/19 skipped; aggregate release remains externally gated before stages by missing `GATEWAY_POSTGRES_TEST_DSN` |
| M12-POST-002 | Merge terminus recorded a personal absolute retrospective path | fixed | `status.events.jsonl` `RetrospectiveCaptured.record_path` is repo-relative; `pnpm secret:scan` |
