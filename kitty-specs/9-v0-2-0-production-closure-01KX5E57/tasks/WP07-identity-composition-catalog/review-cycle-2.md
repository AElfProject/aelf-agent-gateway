---
affected_files: []
cycle_number: 2
mission_slug: 9-v0-2-0-production-closure-01KX5E57
reproduction_command:
reviewed_at: '2026-07-11T22:37:18Z'
reviewer_agent: codex
verdict: rejected
wp_id: WP07
---

# WP07 Review Cycle 1

## Verdict

Rejected. One production authentication bypass blocks FR-020 and FR-021.

## Blocking Finding

### [P0] Production composition can replace the JWT verifier with trusted headers

`BuildAppOptions.identityService` is accepted without any production guard or binding to `identityConfig` ([src/app.ts](../../../../../../src/app.ts), lines 145-149 and 200-206). The auth plugin then delegates owner/admin derivation entirely to that injected service ([src/plugins/auth.ts](../../../../../../src/plugins/auth.ts), line 46).

This allows an embedded production startup to declare `identityConfig.mode = "jwt"` while injecting `new NyxIdentityService({ mode: "trusted_headers", ... })`. A request containing only the Gateway bearer and a forged `x-nyxid-user-id` then reaches protected routes. Reviewer reproduction against commit `410536b` returned:

```text
GET /chains
authorization: Bearer token
x-nyxid-user-id: attacker

HTTP 200 { "ok": true, ... }
```

This violates the locked rule that production owner/admin identity must come only from cryptographically verified NyxID identity/delegation JWTs.

**Required remediation**

1. Fail startup when a caller injects a custom identity service in production, or otherwise prove that the injected verifier is cryptographically and immutably bound to the exact production identity configuration. A mode-only assertion is insufficient if issuer, audience, scope, or verification key can differ.
2. Add a production-composition test proving a trusted-header service cannot be injected behind JWT configuration.
3. Add a production-composition test proving incomplete JWT configuration cannot be hidden by an injected service.
4. Re-run build, lint, full, contract, security, secret scan, and exact-catalog gates.

## Review Evidence

- Existing focused/full gates before adversarial composition: build and worker build pass; 479 tests pass with 3 skipped; contract 21/21; security 34/34; secret scan zero; exact catalog 38/38.
- Error-path reachability: the initial red run failed all JWT and write-mode boundary assertions before the implementation existed.
- Public-path traversal probes (`/health/../chains`, `/docs/../chains`, encoded variant) remained unauthorized.
- No roles/scopes-based admin authorization remains in production code.

## Anti-pattern Checklist

| Check | Result | Notes |
| --- | --- | --- |
| Dead code | PASS | New identity, write-mode, readiness, and catalog code all have production callers. |
| Synthetic-fixture tests | PASS | Security and composition tests invoke real Fastify hooks/services. |
| Silent empty return | PASS | No new silent empty failure branch found. |
| FR coverage | FAIL | FR-020/FR-021 are bypassable through production composition injection. |
| Frozen surface | PASS | No frozen contract was modified. |
| Locked decision | FAIL | Injected trusted headers contradict the production verified-JWT MUST rule. |
| Shared-file ownership | PASS | The handoff note records intentional dependency carry-forward in `src/app.ts`. |
| Production fragility | PASS | New fail-loud branches are bounded configuration/authentication guards. |

## Process Note

The review prompt retained `implementer-ivan` instead of a reviewer profile. Reviewer Renata was loaded explicitly for this cycle; this metadata oversight is non-blocking.

WP08 depends on WP07 and must not start until this finding is closed and WP07 is approved.
