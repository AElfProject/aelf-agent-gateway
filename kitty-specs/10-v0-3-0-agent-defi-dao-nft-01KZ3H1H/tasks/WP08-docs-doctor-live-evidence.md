---
work_package_id: WP08
title: Documentation Doctor and Live Evidence
dependencies:
- WP07
requirement_refs:
- FR-020
tracker_refs: []
planning_base_branch: codex/10-v0-3-0-agent-defi-dao-nft
merge_target_branch: codex/10-v0-3-0-agent-defi-dao-nft
branch_strategy: Planning artifacts for this mission were generated on codex/10-v0-3-0-agent-defi-dao-nft. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/10-v0-3-0-agent-defi-dao-nft unless the human explicitly redirects the landing branch.
subtasks:
- T036
- T037
- T038
- T039
- T040
agent: ''
history: []
agent_profile: implementer-ivan
authoritative_surface: docs/v0.3.0-agent-capabilities-live-evidence.md
create_intent:
  - scripts/domain-provider-doctor.ts
  - docs/v0.3.0-agent-capabilities-live-evidence.md
  - docs/v0.3.0-agent-capabilities-live-checklist.md
  - tests/ops/domain-provider-doctor.test.ts
execution_mode: code_change
owned_files:
- .env.example
- README.md
- README_EN.md
- SECURITY.md
- docs/nyxid-aelf-gateway-operator-guide.md
- docs/v0.3.0-agent-capabilities-live-evidence.md
- docs/v0.3.0-agent-capabilities-live-checklist.md
- scripts/domain-provider-doctor.ts
- scripts/release-gate.ts
- tests/contract/readme-api-sync.test.ts
- tests/ops/domain-provider-doctor.test.ts
role: implementer
tags:
- documentation
- doctor
- live-evidence
---

## Objective

Publish bilingual setup/usage/acceptance guidance, a read-only doctor, and truthful sanitized live evidence.

## Required Work

- Generate/update the 65-operation API list in both README files.
- Document provider config, readiness, allowance prerequisite, prepare/approval/send, tDVV fixture requirements and rollback.
- Add a read-only doctor that checks dependencies, bundle imports, endpoints, contracts, catalog, worker and per-domain readiness without creating intents or transactions.
- Run all automated gates and record command outcomes.
- Run public reads and only explicitly configured/capped tDVV writes. Mark unavailable DAO/NFT rights/assets as `BLOCKED_EXTERNAL` with exact prerequisites.
- Scan docs/evidence for secrets and personal paths before handoff.

## Validation

```bash
pnpm docs:api:check
pnpm test -- tests/ops/domain-provider-doctor.test.ts tests/contract/readme-api-sync.test.ts
pnpm secret:scan
pnpm verify:release
```

## Definition of Done

Another machine can follow the docs and doctor; runtime/docs/catalog agree; evidence contains only actual PASS/BLOCKED_EXTERNAL results and no secrets/personal paths; one implementation commit exists.
