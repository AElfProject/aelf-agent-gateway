---
affected_files:
  - path: docs/live-transaction-acceptance-report.md
  - path: docs/live-transaction-evidence.json
  - path: docs/live-transaction-evidence.md
cycle_number: 1
mission_slug: 15-production-live-case-readiness-01KZNBGF
reproduction_command: pnpm live:evidence:publish --help
reviewed_at: '2026-08-10T20:43:03Z'
reviewer_agent: codex:gpt-5.6-sol:reviewer-renata:reviewer
verdict: rejected
wp_id: WP06
---

# WP06 Review Cycle 1

## Verdict

**REJECT**. The structural evidence checks and release gates pass, but the published blocker semantics do not satisfy the mission contract. The publisher's required safe `--help` interface check also exits non-zero on the exact candidate.

## Blocking Finding 1: Published blockers are generic or incomplete

The public JSON and Markdown are in exact row parity, so each issue below exists in both projections. Seven rows publish the same generic endpoint sentence instead of the bounded case-specific prerequisite required by the contract:

| Case | Public JSON line | Required contract mapping |
| --- | ---: | --- |
| `AWAKEN-01` | 29 | `contracts/live-case-readiness.md:18`: liquidity, balance, allowance, or exact-contract prerequisite for the fresh tDVV route |
| `DAO-02` | 45 | `contracts/live-case-readiness.md:20`: active proposal or voter authority |
| `NFT-01` | 53 | `contracts/live-case-readiness.md:21`: disposable symbol or creator prerequisite |
| `NFT-02` | 61 | `contracts/live-case-readiness.md:22`: owned collection/item fixture |
| `NFT-03` | 69 | `contracts/live-case-readiness.md:23`: owned item or marketplace prerequisite |
| `NFT-04` | 77 | `contracts/live-case-readiness.md:24`: active listing or buyer-funding prerequisite |
| `NFT-05` | 85 | `contracts/live-case-readiness.md:25`: owned item or disposable-recipient prerequisite |

`TOKEN-02` at JSON line 108 names only a funding snapshot, while `contracts/live-case-readiness.md:27` requires separate current MainChain funding **and** complete Token approval/cap, with no prepare in Mission 15. `TOKEN-03` at JSON line 116 conflates its prerequisite with a tDVV create/sync state; `contracts/live-case-readiness.md:28` requires a confirmed purchased SEED plus creator/configuration authorization, with no prepare in Mission 15.

This contradicts `contracts/live-case-readiness.md:87`, `spec.md:5`, `spec.md:24`, `spec.md:48`, FR-009, FR-012, and NFR-001. The acceptance report also says no generic fallback was published, which is inconsistent with the evidence rows.

### Required remediation

1. Recover the exact typed prerequisite code/fact already recorded for each case in the **same owner-only private ledger**. Do not read, copy, or commit raw provider payloads or private paths.
2. Correct the reviewed publisher/projection mapping so every affected case emits its bounded contract-specific prerequisite. Do not hand-edit either public evidence projection.
3. Regenerate `docs/live-transaction-evidence.json` and `docs/live-transaction-evidence.md` from that same ledger using the reviewed publisher, then update the acceptance report from the regenerated results.
4. Re-run programmatic JSON/Markdown metadata and row parity, exact canonical-14/count checks, secret/path scans, and all WP06 gates. Do not perform another live run and do not add a write.

## Blocking Finding 2: Required publisher help check fails

On the exact candidate code (`626117e5b510a18be3691b4cb2b70235566332ac`; lane-e differs only by coordination sanitation), the prompt-required command below exits 1 with `LIVE_EVIDENCE_ARGUMENT_INVALID`:

```bash
pnpm live:evidence:publish --help
```

The T031 validation explicitly identifies this as the safe interface check. Coordinate a dependency-level fix so `--help` provides safe usage and exits successfully, then rerun it before resubmitting WP06. Keep that source fix outside the three-file WP06 evidence commit.

## Passing Evidence Retained

- Commit `e6a9a5103c3cb2037ae4cf2964f82d086aa58b96` changes only the three owned public documents; later commits do not alter them.
- JSON/Markdown parse and field parity pass for exact unique canonical 14; counts are 2 `PASS` and 12 `BLOCKED_EXTERNAL`.
- `CORE-01` is existing/non-repeatable with effect count 1. Bounded public RPC verification confirms the referenced transaction is mined, is an ELF `Transfer` of 100000 atomic units, has exactly one `Transferred` effect, charges 317500 atomic ELF, and totals 0.004175 ELF existing exposure.
- `TOKEN-01` round-trips the contract example exactly with `NYXQA`, `AVAILABLE`, `2 ELF`, and effect count 0.
- The report clearly states T029 was a no-op, `--execute` was omitted, new write/exposure counts are zero, Token remains `UNAPPROVED`, and final posture is write-disabled with all flags false.
- Exact-candidate focused tests pass 163/163; full tests pass 2059 with 19 skipped; typecheck, build, contract (66/66), architecture (2/2), security (87/87 plus 2/2 secret health), docs, dependency policy, secret scan, path scan, and diff/scope checks pass.

## Anti-Pattern Checklist

1. Dead code: **N/A** - documentation-only WP.
2. Synthetic-fixture test: **N/A** - WP06 adds no tests.
3. Silent empty return: **N/A** - WP06 adds no code path.
4. FR coverage: **FAIL** - current automated checks do not reject the FR-009/FR-012 case-to-prerequisite drift in the committed evidence.
5. Frozen surface: **PASS** - only the three owned docs changed.
6. Locked decision: **FAIL** - generic endpoint blockers contradict the contract/spec prohibition.
7. Shared-file ownership: **PASS** - the three changed files are exclusively owned by WP06.
8. Production fragility: **N/A** - WP06 adds no production `raise`.
