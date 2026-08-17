---
affected_files: []
cycle_number: 9
mission_slug: 18-test-assets-dao-nft-closure-01KZXA8T
reproduction_command:
reviewed_at: '2026-08-16T19:45:04Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP05
---

# WP05 LOCAL approval HTTP rejection

The production LOCAL approval response schema does not include the operations introduced by this mission.

1. `src/domain/approval-projection.ts` supports all persisted operations, but `src/schemas/approval.ts` omits `DAO_CREATE`, `NFT_SEED_PAYMENT_APPROVE`, and all Token lifecycle operations from `approvalProjectionResponseSchema.properties.operation.enum`.
2. A Fastify black-box response using `approvalSummarySchema` with a valid LOCAL `DAO_CREATE` projection returns HTTP 500: `The value of '#/properties/summary' does not match schema definition.` The durable decision endpoint would therefore mutate state and then fail its HTTP contract, which is unsafe before a live send.
3. Add a RED black-box schema/route test covering every governed persisted operation, then synchronize the response schema and generated OpenAPI/docs. The LOCAL decision response must be HTTP 200 for these operations and remain closed to unknown operations.
4. Preserve LOCAL-only approval, Mobile count zero, immutable prepare binding, and the exact operation inventory. No live prepare/sign/send/broadcast is allowed in this correction.
