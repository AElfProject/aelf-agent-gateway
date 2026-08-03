# Research: Local Approval and Audit Dashboard

## Source Baseline

- Source plan: `/Users/project-owner/Downloads/NyxID+本地aelfWalletGateway方案.md`
- Current completion gap: `docs/completion-audit.md` lists Audit UI and mobile approval dashboard as deferred Mission 6/operator-gated work.
- Current code state: approval and audit already exist as JSON/API services. `approvalUrl` points at `/approvals/{approvalId}`, but the Gateway does not yet provide a human browser page or audit dashboard.

## Options Considered

### UI delivery model

| Option | Verdict | Rationale |
| --- | --- | --- |
| Add React/Vite/Next frontend | Rejected | Too much surface for a local/private approval page; adds build/dependency/security complexity. |
| Use external CDN/assets | Rejected | Violates offline/local Gateway requirement and adds supply-chain/network dependency. |
| Server-rendered Fastify HTML | Selected | Fastify is already a maintained dependency; simple forms work without JS and can be tested with `app.inject()`. |

Decision: implement a small server-rendered local UI with centralized escaping and defensive headers.

### Approval route shape

| Option | Verdict | Rationale |
| --- | --- | --- |
| Replace `/approvals/{approvalId}` JSON route with HTML only | Rejected | Would break existing API/integration clients. |
| Add separate `/ui/approvals/{approvalId}` route only | Considered | Safe, but current `approvalUrl` already points to `/approvals/{approvalId}` in tests/docs. |
| Content-negotiate `/approvals/{approvalId}` and add form POST route | Selected | Preserves JSON behavior for API clients while making current approval URL useful in a browser. |

Decision: keep JSON when `Accept: application/json`; render HTML for browser/html accept. Add POST form route if current PATCH/PUT JSON route is not form-friendly.

### Audit dashboard

| Option | Verdict | Rationale |
| --- | --- | --- |
| Full admin SPA | Rejected | Over-scoped. |
| JSON-only audit list | Already exists / insufficient | Original plan explicitly calls for minimal Audit UI display. |
| Server-rendered admin audit table | Selected | Meets original plan with bounded query surface and no extra frontend stack. |

Decision: add an admin-only HTML audit dashboard using existing audit list service/repository.

### Security headers

Decision: every HTML response must set no-store cache, nosniff, no-referrer, frame denial and a restrictive CSP. Use no external scripts and no external images/styles.

## Architecture Decisions

1. **Central render helper**: all UI templates call `escapeHtml`; no dynamic strings are concatenated unescaped.
2. **No GET mutation**: approve/deny actions use POST/form or existing decision API; GET routes are read-only.
3. **Auth parity**: approval page requires the owner identity; audit dashboard requires admin identity.
4. **Catalog absence**: UI routes do not define OpenAPI operation IDs and are asserted absent from NyxID catalog.
5. **Docs precision**: Mission 6 may claim local web approval and local audit dashboard only. Mobile push/NyxID transaction approval remains future/operator-gated.

## Open Questions / Follow-Up

- Whether mobile push should use NyxID transaction approval later. Not in this mission.
- Whether operators want a mutable policy UI. Not in this mission.
- Whether a richer frontend is desirable after product validation. Not in this mission.
