# Decision Moment `01KX2TCZ3FK28EKFKTBJH61W73`

- **Mission:** `7-ca-recover-guardian-governed-flow-01KX2T93`
- **Origin flow:** `plan`
- **Step id:** `plan.approach`
- **Input key:** `approach`
- **Status:** `resolved`
- **Created:** `2026-07-09T06:52:46.575930+00:00`
- **Resolved:** `2026-07-09T06:53:51.463371+00:00`
- **Resolved by:** `Codex`
- **Opened by:** `auto-rebase@spec-kitty`
- **Other answer:** `false`

## Question

What is the high-level implementation approach?

## Options

_(none)_

## Final answer

Extend the existing Gateway prepare/approval/send architecture for CA recover and guardian mutation: add default-off policy gates, repository-backed CA operation intents, sanitized Portkey CA provider seams, approval/audit/UI integration, and catalog contracts; do not expose raw Portkey CA tools or introduce a parallel signer channel.

## Rationale

This matches the original plan's high-risk CA boundary, reuses proven transfer/contract write safety patterns, and keeps all secret-bearing provider details outside NyxID and Gateway outputs.

## Change log

- `2026-07-09T06:52:46.575930+00:00` — opened
- `2026-07-09T06:53:51.463371+00:00` — resolved (final_answer="Extend the existing Gateway prepare/approval/send architecture for CA recover and guardian mutation: add default-off policy gates, repository-backed CA operation intents, sanitized Portkey CA provider seams, approval/audit/UI integration, and catalog contracts; do not expose raw Portkey CA tools or introduce a parallel signer channel.")
