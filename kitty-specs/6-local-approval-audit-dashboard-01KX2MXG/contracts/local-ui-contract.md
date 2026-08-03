# Contract: Local Approval and Audit Dashboard

## UI Route Contract

HTML routes are local human/admin surfaces. They must not be advertised as NyxID MCP tools.

Allowed HTML routes:

```text
GET  /approvals/{approvalId}
POST /approvals/{approvalId}/decision
GET  /admin/audit-dashboard
```

The exact POST path may differ if the existing approval JSON route can accept browser forms safely; the behavior must remain POST-only.

## Approval Page

Request:

```http
GET /approvals/appr_123
Accept: text/html
Authorization: Bearer <gateway-token>
X-NyxID-User-Id: nyx_user_123
```

Response:

- Status 200 for owner-visible approval.
- Content-Type `text/html; charset=utf-8`.
- Shows public approval summary, status, expiry, risk, prepareId and approvalId.
- Shows approve/deny controls only when state is pending and unexpired.
- Does not sign, broadcast, mutate tx intent, or create approvals.

Form action:

```http
POST /approvals/appr_123/decision
Content-Type: application/x-www-form-urlencoded

decision=approve
```

or:

```text
decision=deny
```

Rules:

- Only `approve` and `deny` are accepted.
- Owner must match approval approver.
- Terminal/expired approvals fail closed.
- Result page or redirect must show escaped status.

## Audit Dashboard

Request:

```http
GET /admin/audit-dashboard?limit=25&offset=0&status=SUCCESS
Authorization: Bearer <gateway-token>
X-NyxID-User-Id: admin_user
X-NyxID-Scopes: admin
```

Response:

- Status 200 for admin.
- Status 401/403 for missing or non-admin identity.
- Renders bounded rows with time, user, agent/session, operation, wallet, chain, risk, approval, txId, status, traceId.
- Supports safe pagination/filter links.

## Security Headers

Every HTML response must include:

```text
Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'
Cache-Control: no-store
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
```

## Catalog Contract

Forbidden UI/admin operation IDs:

```text
getAelfApprovalPage
decideAelfApprovalFromPage
getAelfAuditDashboard
renderAelfApprovalUi
renderAelfAuditUi
```

If any appear in generated OpenAPI/NyxID catalog, `scripts/verify-nyxid-catalog.ts` must fail.
