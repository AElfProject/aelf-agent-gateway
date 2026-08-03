---
affected_files:
  - path: src/adapters/awaken-adapter.ts
  - path: tests/provider-contract/domain-read-providers.test.ts
cycle_number: 2
mission_slug: 10-v0-3-0-agent-defi-dao-nft-01KZ3H1H
reproduction_command: pnpm exec vitest run tests/provider-contract/domain-read-providers.test.ts
reviewed_at: '2026-08-03T11:39:00Z'
reviewer_agent: codex-reviewer
verdict: rejected
wp_id: WP03
review_artifact_override_at: "2026-08-03T11:45:32Z"
review_artifact_override_actor: "operator"
review_artifact_override_wp_id: "WP03"
review_artifact_override_reason: "Independent review approved commits 46b74bc and 3f0031d after exact 0.003 to 30 bps normalization; 148 provider tests, 750 full tests, security and lint pass"
---

## Finding

### P1: Awaken quote fee rates use the wrong unit

The pinned `@awaken-finance/agent-kit@1.2.4` quote path returns fractional fee rates such as `0.003`. Its trade path multiplies those values by 10,000 before building swap parameters. The Gateway adapter instead parses the raw provider value as an integer bps value, so real quotes fail even though fixtures using `30` pass. Normalize the official fractional representation to integer bps and cover `0.003 -> 30` plus malformed/overflow values.
