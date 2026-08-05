# Documentation Tasks / 文档任务

## T001 - Freeze Evidence and Gap Audit - Completed

- Confirm the 65-operation current source and timestamp the running local OpenAPI count.
- Pin the seven installed provider packages and official aelf Skills Hub revision.
- Complete `gap-analysis.md`, `research.md` and the source register.
- Covers: FR-001 through FR-005, FR-014, NFR-001, NFR-002, C-010.

## T002 - Generate Workflow Reference - Completed

- Assign stable workflow IDs and statuses.
- List read, single-write, composite, asynchronous and future-policy workflows.
- Map all 65 operationIds exactly once.
- Record wallet support, current approval count, child count, prerequisites and provider gaps.
- Covers: FR-001 through FR-007, FR-012 through FR-015, NFR-001, NFR-006, NFR-008.

## T003 - Generate Approval Model - Completed

- Define the four approval classes and one-time Manifest.
- Specify child binding, immutable/economic fields and hash boundary.
- Specify reapproval, partial failure, restart, cancel, compensation and UNKNOWN behavior.
- Record workflows that cannot safely share one approval.
- Covers: FR-006 through FR-012, FR-018, NFR-005 through NFR-007, C-002 through C-009.

## T004 - Generate Interaction Guide - Completed

- Write current and optimized steps for every workflow family.
- Define approval card fields and user-visible timelines.
- Separate owner approval from CA guardian proof and external governance/auction stages.
- Covers: FR-005, FR-007, FR-009 through FR-014, FR-017, NFR-003, NFR-006.

## T005 - Integrate Navigation - Completed

- Link the three pages to each other.
- Add factual links to `README.md` and `README_EN.md`.
- Preserve current release-status language and explicit default-off/blocker labels.
- Covers: FR-016, NFR-003, C-001, C-005.

## T006 - Validate and Publish - Completed

- Run operation coverage, catalog, API docs, formatting, links and secret checks.
- Verify all status claims against evidence.
- Produce `audit-report.md` with an explicit verdict and `release.md` handoff.
- Covers: all FR, NFR and constraints.

## Dependency Order / 依赖顺序

`T001 -> T002 -> (T003 || T004) -> T005 -> T006`
