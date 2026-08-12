---
affected_files:
- scripts/live-acceptance.ts
- tests/ops/live-acceptance-production-composition.test.ts
- kitty-specs/17-dapp-live-reader-recovery-01KZQXE3/tasks/WP06-production-composition-exact14-preflight.md
cycle_number: 2
mission_slug: 17-dapp-live-reader-recovery-01KZQXE3
reproduction_command: pnpm vitest run tests/ops/live-acceptance-production-composition.test.ts tests/unit/live-case-readiness-service.test.ts tests/unit/live-evidence-sanitizer.test.ts
reviewed_at: '2026-08-12T08:22:00Z'
reviewer_agent: codex:gpt-5:reviewer-renata:reviewer
verdict: rejected
wp_id: WP06
review_artifact_override_at: "2026-08-12T10:34:23Z"
review_artifact_override_actor: "operator"
review_artifact_override_wp_id: "WP06"
review_artifact_override_reason: "Review passed after cycle 3 remediation: current-revision exact-14 read-only preflight and revision-bound public evidence verified. 14 rows (PASS=1 TOKEN-01 quote, BLOCKED_EXTERNAL=12, NOT_RUN=1 CORE-01 intentionally preserved); write-disabled opening posture, all domain flags false, Token budget UNAPPROVED, zero prepare/Mobile/approval/sign/send/broadcast/effect counters. Focused evidence/composition tests 45/45, secret scan and diff check pass; no sensitive values in public artifacts. Prior cycle-2 rejection is superseded by this fresh authoritative run."
---

# WP06 Review Cycle 2

Verdict: REJECT

## Blocking Finding

### 1. T013 authoritative live preflight and public evidence are still absent

WP06 requires a fresh read-only exact-14 run against the reviewed production-shaped configuration, bound to the tested revision, followed by allowlisted JSON and Markdown evidence. The implementation and focused regression suite now prove the intended authenticated composition, strict DAO-02 reads, defect classification, fourteen-row continuation, `UNAPPROVED` Token posture, and zero write/Mobile counters under controlled fixtures. The focused suite passes 94/94.

The required external run has not occurred. The current shell has no live profile variables. The only running Gateway at `127.0.0.1:8787` is an older `dist` process configured with `GATEWAY_WRITE_MODE=disabled` and strict RPC routing, but Awaken, TomorrowDAO, and eForest providers are disabled and their read API/contract configuration is absent. The in-process-only CLI cannot use that old process as the current revision's authoritative runtime. No current exact-14 private ledger, revision-bound public JSON, or Markdown evidence exists.

Required remediation:

1. Load a repository-external readonly live profile for the current revision. It must provide Gateway identity/auth, real EOA runtime, distinct AELF/tDVV RPCs, Awaken/TomorrowDAO/eForest read providers, and MainChain Token read configuration.
2. Verify `GATEWAY_WRITE_MODE=disabled`, every domain write flag false, real EOA mode, strict two-chain routing, and Token authorization `UNAPPROVED` without printing secret values.
3. Generate a repository-external `0600` case plan and private ledger for the exact canonical fourteen cases.
4. Run `pnpm live:acceptance --ledger <outside-repo-ledger> --case-plan <outside-repo-case-plan>` without `--execute`.
5. Verify 14 canonical rows, zero targeted `GATE_DEFECT`, zero Mobile/prepare/approval/sign/send/broadcast/effect counters, and JSON/Markdown parity; then publish only sanitized revision-bound evidence.

Do not run WP07, CORE-01 replay, MainChain Token writes, Mobile approval, signing, or broadcast before this evidence is accepted.

## Requirement And Contract Round-Trip

- FR-007/008/012/013: PASS in automated composition and mutation coverage.
- FR-009/014: FAIL pending the current live preflight and truthful operator evidence.
- NFR-001/002/003: PASS in focused regression coverage.
- NFR-004/007/008/009: PARTIAL; automated gates pass, but current live evidence and beginning/end posture are not established.
- C-004/C-006: PASS; no write-capable or CORE-01 replay path was run.
- C-008: FAIL pending the current public allowlisted artifact pair.
- `contracts/provider-reader-recovery.md`: automated behavior matches the strict read and `GATE_DEFECT` contract.
- `contracts/token-cap-proposal.md`: automated Token cap remains `UNAPPROVED` and read-only.

## Anti-Pattern Checklist

1. Dead code: PASS.
2. Synthetic-fixture test: PASS for the reviewed composition and deletion-sensitive paths; this does not substitute for T013.
3. Silent empty return: PASS.
4. FR coverage: FAIL only for the unexecuted T013 live-evidence requirement.
5. Frozen surface: PASS.
6. Locked decision: PASS; no write or Mobile path was introduced.
7. Shared-file ownership: PASS; composition changes and dependency coordination are recorded.
8. Production fragility: PASS; read failures fail closed as `GATE_DEFECT`.

