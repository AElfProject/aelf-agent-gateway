---
work_package_id: WP01
title: Local HTML Rendering Security Foundation
dependencies: []
requirement_refs:
- FR-007
- FR-008
tracker_refs: []
planning_base_branch: feat/5-production-persistence-operator-readiness
merge_target_branch: feat/5-production-persistence-operator-readiness
branch_strategy: Planning artifacts for this mission were generated on feat/5-production-persistence-operator-readiness. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into feat/5-production-persistence-operator-readiness unless the human explicitly redirects the landing branch.
subtasks:
- T001
- T002
history: []
authoritative_surface: src/ui/
create_intent:
- src/ui/html.ts
- tests/unit/html-rendering.test.ts
execution_mode: code_change
owned_files:
- src/ui/html.ts
- tests/unit/html-rendering.test.ts
tags: []
agent: "codex:gpt-5:reviewer-renata:reviewer"
shell_pid: "84410"
---

## Objective

Create the shared safe HTML rendering foundation for local Gateway UI pages.

## Subtasks

### T001 - HTML helper and headers

- Add an escaping helper for dynamic text.
- Add a helper to set HTML response headers:
  - `Content-Security-Policy`
  - `Cache-Control: no-store`
  - `X-Content-Type-Options: nosniff`
  - `Referrer-Policy: no-referrer`
- Keep helpers framework-light and independent from business services.

### T002 - Tests

- Cover escaping for `<script>`, quotes, ampersands and secret-looking strings.
- Cover required security headers.
- Cover no external `http(s)://` assets in generated layout.

## Validation

```bash
pnpm test -- tests/unit/html-rendering.test.ts
pnpm lint
pnpm build
```

## Definition of Done

- Dynamic text escaping is centralized.
- HTML headers are reusable by route handlers.
- No UI helper returns unescaped dynamic content.

## Activity Log

- 2026-07-09T05:30:03Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Assigned agent via action command
- 2026-07-09T05:38:08Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Ready for review: local HTML escaping helpers, defensive response headers, offline document shell, and unit validation are implemented
- 2026-07-09T05:39:02Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=84410 – Started review via action command
- 2026-07-09T05:44:27Z – user – shell_pid=84410 – Review passed: HTML escaping, local security headers, offline document shell, and WP01 validation are satisfied; dependent UI WPs must consume the helpers
