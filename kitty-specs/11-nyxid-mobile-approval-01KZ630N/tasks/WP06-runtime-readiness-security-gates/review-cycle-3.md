---
affected_files: []
cycle_number: 3
mission_slug: 11-nyxid-mobile-approval-01KZ630N
reproduction_command:
reviewed_at: '2026-08-05T22:46:20Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP06
---

# WP06 production doctor review feedback

Verdict: REJECT. The doctor cannot authenticate a real Gateway in either supported identity mode.

1. In JWT mode it sends only the Gateway bearer and omits the required signed identity and delegation headers, so `/admin/operator-readiness` returns `NYXID_IDENTITY_REQUIRED`.
2. In trusted-header mode it also omits a user identity, so `requireAdmin` fails through `requireUser`.
3. The hosted Nyx proxy can inject verified identity/delegation, but the doctor rejects pathful proxy URLs and its leading-slash URL resolution would discard the proxy path.
4. Existing tests mock an unauthenticated 200 response and include a vacuous `JSON.stringify(Headers)` redaction assertion.

Required remediation:

- Add a strictly validated exact operator-readiness URL or one-placeholder proxy URL template. Allow HTTPS and loopback HTTP only; reject credentials, query, fragment, redirects, control characters, and extra placeholders.
- Substitute only the hard-coded `admin/operator-readiness` path without leading-slash base-path loss.
- Keep Gateway auth unchanged. The hosted proxy must inject signed identity/delegation; the doctor must not introduce a bearer-only admin bypass.
- Preserve root direct-URL compatibility for deployments with an authenticated reverse proxy.
- Add production-shaped tests for real auth rejection, proxy injection success, path preservation, malformed configuration, redirect rejection, and direct header/output secret non-disclosure.

Reference: FR-020 and WP06 DoD require an operable readiness doctor, not a permanently degraded synthetic-only probe.
