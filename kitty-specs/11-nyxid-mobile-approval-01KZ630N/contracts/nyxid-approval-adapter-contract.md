# Contract: NyxID Approval Adapter

**Status**: Frozen for Mission 11 planning  
**External baseline**: `ChronoAIProject/NyxID@bf484f3`; relevant files revalidated unchanged through `31f7fc2` on 2026-08-05

## Provider Port

```ts
type ApprovalProviderKind = "LOCAL" | "NYXID";

type ApprovalSubject =
  | { kind: "TX_INTENT"; subjectId: string; authorizationHash: string }
  | { kind: "WORKFLOW_MANIFEST"; subjectId: string; authorizationHash: string };

interface ApprovalProvider {
  readonly kind: ApprovalProviderKind;
  prepareDelivery(input: PersistedApprovalContext): Promise<DeliveryProjection>;
  refreshDecision(input: PersistedApprovalContext): Promise<ApprovalDecisionSnapshot>;
  readReadiness(): Promise<ApprovalProviderReadiness>;
}
```

The port receives owner-scoped persisted context with one typed `ApprovalSubject` only. Mission 11 executes `TX_INTENT`; `WORKFLOW_MANIFEST` is reserved for the separately governed bounded-workflow mission and fails closed until that mission installs its persistence and projector. The port cannot receive a private key, keystore, guardian proof, verification code, raw provider request, signed bytes, or agent-supplied decision fields.

## Nyx Create Request

```json
{
  "tool_name": "aelf.transfer",
  "tool_call_id": "prep_<uuid>",
  "arguments": "{canonical ApprovalProjectionV1 JSON}",
  "is_destructive": true,
  "approval_mode": "per_request"
}
```

Rules:

- `tool_name` comes from a closed operation map.
- `tool_call_id` equals the persisted `ApprovalSubject.subjectId` exactly. For Mission 11 `TX_INTENT`, this remains the stored `prepareId`.
- The persisted `authorizationHash` must match the canonical approval binding over subject type/id, operation, immutable payload hash, projection version, and projection hash before create, recovery, decision mapping, or send authorization. Changing any projected common/detail field without a new binding is rejected.
- `arguments` is canonical JSON produced by a versioned allowlist projector and is size-bounded.
- The adapter does not forward an `Idempotency-Key`; current Nyx tool create generates its own key.
- Only `201` with bounded `id`, known `status`, and valid `expires_at` is accepted.

## Status Mapping

The dedicated human session reads a decision from
`GET /api/v1/approvals/requests/{id}`. The adapter requires the returned `id`
to equal the requested ID, accepts only a known status plus valid
`expires_at`, and returns only that sanitized decision projection. It must not
call `GET /api/v1/approvals/requests/{id}/status`; NyxID reserves that smaller
route for delegated/service-account requester binding and rejects human
sessions.

| Nyx status | Delivery decision | Local approval | Intent |
| --- | --- | --- | --- |
| `pending` | `PENDING` | unchanged | unchanged |
| `approved` before effective expiry | `APPROVED` | `APPROVED` | `APPROVED` |
| `rejected` | `REJECTED` | `DENIED` | `DENIED` |
| `expired` or effective deadline elapsed | `EXPIRED` | `EXPIRED` | `EXPIRED` |
| unknown/missing/malformed | no transition | unchanged | unchanged |

Terminal transitions are monotonic. Unknown is never mapped to approved.

## Public Approval Response Delta

All fields are optional additions to the existing response:

```json
{
  "provider": "NYXID",
  "deliveryStatus": "PENDING",
  "externalExpiresAt": "2026-08-04T12:00:00.000Z",
  "approvalUrl": "https://nyx.chrono-ai.fun/approvals/history"
}
```

`nyxRequestId`, session/user identifiers, token expiry/claims, device metadata, raw Nyx responses, and tool arguments are not public fields.

## Stable Gateway Errors

| Code | HTTP | Retriable | Meaning |
| --- | --- | --- | --- |
| `APPROVAL_PROVIDER_UNAVAILABLE` | 503 | true | Nyx timeout, open circuit, or temporary 5xx |
| `APPROVAL_SESSION_REQUIRED` | 503 | false | Dedicated profile missing, expired, revoked, or unsafe |
| `APPROVAL_PUSH_NOT_READY` | 503 | false | Push required but disabled/no device |
| `APPROVAL_OWNER_MISMATCH` | 403 | false | Profile/current user differs from verified caller owner |
| `APPROVAL_SUBJECT_UNSUPPORTED` | 409 | false | Subject kind has no installed persistence/projector/execution contract |
| `APPROVAL_DELIVERY_PENDING` | 409 | true | External request not yet durably correlated or still pending |
| `APPROVAL_DELIVERY_AMBIGUOUS` | 409 | false | More than one external correlation candidate |
| `APPROVAL_EXTERNALLY_MANAGED` | 409 | false | Local decision attempted for Nyx-bound approval |
| `APPROVAL_REJECTED` | 409 | false | Nyx rejected the request |
| `APPROVAL_EXPIRED` | 409 | false | Local or external deadline elapsed |
| `APPROVAL_PROVIDER_PROTOCOL_ERROR` | 502 | true/false by class | Nyx response violates pinned schema |

Every error uses the existing Gateway error envelope and Trace ID. Raw upstream body, URL query, auth header, owner ID, and request ID are absent from messages.

## Recovery Contract

1. Claim the local delivery with a lease.
2. If no create was attempted, create once.
3. If prior create outcome is uncertain, list bounded pending/recent request pages first.
4. Match exact verified owner/session, `tool_call_id`, `tool_name`, and compatible time/expiry.
5. One match is adopted; zero matches may retry create after backoff; multiple matches set `AMBIGUOUS`.
6. A Nyx terminal decision is valid only after the request ID is durably correlated.

## Local Provider Contract

- Existing local JSON/HTML decisions work only for `provider=LOCAL`.
- The current environment variable affects new approvals only.
- Nyx-bound approvals always reject local decisions, even while global mode is `local`.
- Local mode does not create an external delivery row.

## Secret Contract

Forbidden in outbound Nyx payload, DB, response, log, audit, metric, docs, and fixtures:

- access/refresh/device tokens and Authorization headers;
- private key, mnemonic, keystore/password, manager key;
- verification code/document, guardian proof/signature;
- raw signed transaction, signer input, worker journal content;
- memo/content, raw request body, provider payload/snapshot, arbitrary contract params.

The outbound adapter rejects a projection when `findSecretMaterial` reports any finding or when the operation projector is absent.
